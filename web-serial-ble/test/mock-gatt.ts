/*
 * A scripted Web Bluetooth stack (Bluetooth, BluetoothDevice, GATT server/service/characteristic) driven by a
 * `MockBridge` that implements the SpotPear BLE Serial profile v1 (and the NUS compatibility service).
 *
 * Timing model: every GATT operation and notification completes on a microtask; the bridge coalesces RXD per
 * microtask turn instead of the 5 ms of the real firmware. No timers are used, so the tests can run under
 * fake timers and only need to drain microtasks (`settle()` in helpers.ts).
 */
import { decodeLineCoding, encodeInfo, encodeLineCoding } from '../src/codec'
import { BAUD_RANGE, BUFFERS, CHAR_UUID, CTRL_LINES, FEATURE, LINK, NUS, SERVICE_UUID, STATUS } from '../src/profile'
import type { LineCoding } from '../src/types'

export const DEFAULT_FEATURES =
  FEATURE.HAS_EN | FEATURE.HAS_BOOT | FEATURE.HAS_BREAK | FEATURE.CREDITS | FEATURE.LINE_CODING | FEATURE.NUS_COMPAT

export interface PinState {
  dtr: boolean
  rts: boolean
  en: 'low' | 'released'
  boot: 'low' | 'released'
}

export function derivePins(ctrl: number): PinState {
  const dtr = (ctrl & CTRL_LINES.DTR) !== 0
  const rts = (ctrl & CTRL_LINES.RTS) !== 0
  return {
    dtr,
    rts,
    en: rts && !dtr ? 'low' : 'released',
    boot: dtr && !rts ? 'low' : 'released',
  }
}

/** What sits behind the bridge's UART. */
export interface MockTarget {
  /**
   * Take bytes from the host. Returns how many were accepted; the rest stays in the bridge's host->target
   * ring until `bridge.pump()` is called again (the loopback target uses this as back-pressure).
   */
  accept(bytes: Uint8Array, bridge: MockBridge): number
}

/** Echoes everything back, but only as fast as the bridge's target->host ring has room. */
export class LoopbackTarget implements MockTarget {
  accept(bytes: Uint8Array, bridge: MockBridge): number {
    const room = bridge.rxRingFree
    const n = Math.min(room, bytes.length)
    if (n > 0) bridge.fromTarget(bytes.subarray(0, n))
    return n
  }
}

const latin1 = {
  decode: (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join(''),
  encode: (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff),
}

/** A MicroPython REPL that answers the SpotPear ident banner and enters the bootloader on request. */
export class FakeMicroPythonTarget implements MockTarget {
  banner = 'SpotPear C3 MiniTV with ESP32-C3 (version 1.0.0)'
  line = ''
  rawRepl = false
  inBootloader = false
  executed: string[] = []

  accept(bytes: Uint8Array, bridge: MockBridge): number {
    if (this.inBootloader) return bytes.length
    const reply = (text: string) => bridge.fromTarget(latin1.encode(text))
    for (const ch of latin1.decode(bytes)) {
      if (ch === '\x03') {
        this.line = ''
        this.rawRepl = false
        reply('\r\nKeyboardInterrupt: \r\n>>> ')
      } else if (ch === '\x01') {
        this.rawRepl = true
        this.line = ''
        reply('\r\nraw REPL; CTRL-B to exit\r\n>')
      } else if (ch === '\x02') {
        this.rawRepl = false
        reply('\r\n>>> ')
      } else if (ch === '\x04') {
        if (this.rawRepl) {
          const code = this.line
          this.line = ''
          this.executed.push(code)
          if (code.includes('machine.bootloader()')) {
            reply('OK')
            this.inBootloader = true
            return bytes.length
          }
          reply('OK\x04\x04>')
        } else {
          reply('MPY: soft reboot\r\n>>> ')
        }
      } else if (ch === '\r' || ch === '\n') {
        if (this.rawRepl) {
          this.line += ch
          continue
        }
        const line = this.line
        this.line = ''
        if (line.length === 0) {
          reply('\r\n>>> ')
          continue
        }
        this.executed.push(line)
        reply(`${line}\r\n`)
        if (line.includes('os.uname().machine')) reply(`${this.banner}\r\n`)
        reply('>>> ')
      } else {
        this.line += ch
        if (!this.rawRepl) reply(ch)
      }
    }
    return bytes.length
  }
}

export interface MockBridgeOptions {
  /** Negotiated ATT MTU; max_payload = min(mtu - 3, 512). Default 517. */
  mtu?: number
  features?: number
  mode?: 'bridge' | 'direct'
  rxRing?: number
  txRing?: number
  firmware?: { major: number; minor: number; patch: number }
  boardId?: number
  /** First host->bridge credit grant after the host subscribes to CREDITS. Default: the free tx ring. */
  initialTxGrant?: number
  /** Grant more TXD credits as the UART drains (profile §5). Default true. */
  autoReplenish?: boolean
  /** Reject TXD writes longer than max_payload with an ATT length error. Default true. */
  rejectOverlongWrites?: boolean
  exposeV1?: boolean
  exposeNus?: boolean
  target?: MockTarget
  name?: string
  id?: string
}

export class MockBridge {
  readonly options: Required<Omit<MockBridgeOptions, 'initialTxGrant'>> & { initialTxGrant?: number }
  readonly device: MockDevice
  target: MockTarget
  maxPayload: number

  lineCoding: Uint8Array
  lineCodingWrites: LineCoding[] = []
  lineCodingRejections = 0

  ctrlLines = 0
  ctrlLinesWrites: number[] = []
  pinLog: PinState[] = []

  statusBits = 0
  lineStatusBits = 0

  connected = false
  connectCount = 0
  /** Number of upcoming `gatt.connect()` calls to refuse (`Infinity` for all). */
  connectFailures = 0

  // credits, both directions
  creditsSubscribed = false
  hostWriteAllowance = 0
  hostRxdAllowance = 0
  drainedSinceGrant = 0
  grants: number[] = []
  hostCreditWrites: number[] = []

  // data path logs
  txdWrites: number[] = []
  txdViolations: number[] = []
  rxdNotifications: number[] = []
  receivedFromHost: Uint8Array[] = []
  rxDropped = 0
  txDropped = 0

  #txRing: Uint8Array[] = []
  #txRingBytes = 0
  #rxQueue: Uint8Array[] = []
  #rxQueueBytes = 0
  #flushScheduled = false

  #chars: Partial<Record<string, MockCharacteristic>> = {}

  constructor(options: MockBridgeOptions = {}) {
    this.options = {
      mtu: options.mtu ?? LINK.preferredMtu,
      features: options.features ?? DEFAULT_FEATURES,
      mode: options.mode ?? 'bridge',
      rxRing: options.rxRing ?? BUFFERS.rxRingBytes,
      txRing: options.txRing ?? BUFFERS.txRingBytes,
      firmware: options.firmware ?? { major: 1, minor: 0, patch: 0 },
      boardId: options.boardId ?? 1,
      initialTxGrant: options.initialTxGrant,
      autoReplenish: options.autoReplenish ?? true,
      rejectOverlongWrites: options.rejectOverlongWrites ?? true,
      exposeV1: options.exposeV1 ?? true,
      exposeNus: options.exposeNus ?? true,
      target: options.target ?? new LoopbackTarget(),
      name: options.name ?? 'SpotPear-Bridge-1A2B',
      id: options.id ?? 'mock-device-1',
    }
    this.target = this.options.target
    this.maxPayload = Math.min(this.options.mtu - 3, LINK.maxPayload)
    this.lineCoding = encodeLineCoding({
      baudRate: 115200,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      flowControl: 'none',
    })
    this.device = new MockDevice(this)
    this.pinLog.push(derivePins(0))
  }

  get rxRingFree(): number {
    return Math.max(0, this.options.rxRing - this.#rxQueueBytes)
  }

  get txRingFree(): number {
    return Math.max(0, this.options.txRing - this.#txRingBytes)
  }

  get pendingToHost(): number {
    return this.#rxQueueBytes
  }

  get decodedLineCoding(): LineCoding {
    return decodeLineCoding(this.lineCoding)
  }

  get pins(): PinState {
    return derivePins(this.ctrlLines)
  }

  /**
   * Change the negotiated MTU (INFO reflects it on the next read).
   * @param mtu The new ATT MTU.
   */
  setMtu(mtu: number): void {
    this.options.mtu = mtu
    this.maxPayload = Math.min(mtu - 3, LINK.maxPayload)
  }

  setStatus(bits: number): void {
    this.statusBits |= bits
    this.#chars[CHAR_UUID.STATUS]?.notify(new Uint8Array([this.statusBits]))
  }

  setLineStatus(bits: number): void {
    this.lineStatusBits = bits & 0xff
    this.#chars[CHAR_UUID.LINE_STATUS]?.notify(new Uint8Array([this.lineStatusBits]))
  }

  /**
   * Grant the host `n` more TXD bytes (a CREDITS notification).
   * @param n Byte count.
   */
  grant(n: number): void {
    this.hostWriteAllowance += n
    this.grants.push(n)
    const out = new Uint8Array(2)
    new DataView(out.buffer).setUint16(0, n, true)
    this.#chars[CHAR_UUID.CREDITS]?.notify(out)
  }

  /**
   * Bytes arriving from the target's UART: queue them for RXD (dropped with RX_OVERFLOW when the ring is full).
   * @param bytes Bytes from the UART.
   */
  fromTarget(bytes: Uint8Array): void {
    if (bytes.length === 0) return
    const room = this.rxRingFree
    let chunk = bytes
    if (chunk.length > room) {
      this.rxDropped += chunk.length - room
      this.statusBits |= STATUS.RX_OVERFLOW
      chunk = chunk.subarray(0, room)
      if (chunk.length === 0) return
    }
    this.#rxQueue.push(chunk.slice())
    this.#rxQueueBytes += chunk.length
    this.#scheduleFlush()
  }

  /** Drop the link as if the radio went away. */
  forceDisconnect(): void {
    this.device.gatt.forceDisconnect()
  }

  // ---- GATT side --------------------------------------------------------------------------------------------

  buildServices(server: MockServer): MockService[] {
    const services: MockService[] = []
    if (this.options.exposeV1) {
      const svc = new MockService(server, SERVICE_UUID)
      const add = (uuid: string, props: Partial<Props>, handlers: CharHandlers) => {
        const char = new MockCharacteristic(svc, uuid, props, handlers)
        svc.characteristics.push(char)
        this.#chars[uuid] = char
      }
      add(CHAR_UUID.LINE_STATUS, { read: true, notify: true }, { read: () => new Uint8Array([this.lineStatusBits]) })
      add(
        CHAR_UUID.CTRL_LINES,
        { read: true, write: true },
        {
          read: () => new Uint8Array([this.ctrlLines]),
          write: (bytes) => this.#writeCtrlLines(bytes),
        },
      )
      add(
        CHAR_UUID.STATUS,
        { read: true, notify: true },
        {
          read: () => {
            const bits = this.statusBits
            this.statusBits &= ~(STATUS.ERROR | STATUS.RX_OVERFLOW | STATUS.TX_OVERFLOW | STATUS.UART_ERROR)
            return new Uint8Array([bits])
          },
        },
      )
      add(
        CHAR_UUID.LINE_CODING,
        { read: true, write: true },
        {
          read: () => this.lineCoding.slice(),
          write: (bytes) => this.#writeLineCoding(bytes),
        },
      )
      add(CHAR_UUID.TXD, { write: true, writeWithoutResponse: true }, { write: (bytes) => this.#writeTxd(bytes) })
      add(CHAR_UUID.RXD, { notify: true }, {})
      add(
        CHAR_UUID.INFO,
        { read: true },
        {
          read: () =>
            encodeInfo({
              mode: this.options.mode,
              maxPayload: this.maxPayload,
              features: this.options.features,
              rxBuffer: this.options.rxRing,
              txBuffer: this.options.txRing,
              firmware: this.options.firmware,
              boardId: this.options.boardId,
            }),
        },
      )
      add(
        CHAR_UUID.CREDITS,
        { write: true, writeWithoutResponse: true, notify: true },
        {
          write: (bytes) => this.#writeCredits(bytes),
          onSubscribe: () => this.#creditsSubscribed(),
          onUnsubscribe: () => {
            this.creditsSubscribed = false
          },
        },
      )
      services.push(svc)
    }
    if (this.options.exposeNus) {
      const svc = new MockService(server, NUS.SERVICE)
      const rx = new MockCharacteristic(
        svc,
        NUS.RX,
        { write: true, writeWithoutResponse: true },
        { write: (bytes) => this.#writeTxd(bytes) },
      )
      const tx = new MockCharacteristic(svc, NUS.TX, { notify: true }, {})
      svc.characteristics.push(rx, tx)
      this.#chars[NUS.RX] = rx
      this.#chars[NUS.TX] = tx
      services.push(svc)
    }
    return services
  }

  onConnect(): void {
    this.connected = true
    this.connectCount++
    this.creditsSubscribed = false
    this.hostWriteAllowance = 0
    this.hostRxdAllowance = 0
    this.drainedSinceGrant = 0
  }

  onDisconnect(): void {
    this.connected = false
    this.creditsSubscribed = false
    // Release DTR, RTS and BREAK; keep POWER (profile §2).
    this.#applyCtrlLines(this.ctrlLines & CTRL_LINES.POWER, false)
  }

  #creditsSubscribed(): void {
    this.creditsSubscribed = true
    this.hostWriteAllowance = 0
    this.hostRxdAllowance = 0
    this.drainedSinceGrant = 0
    queueMicrotask(() => {
      if (!this.connected || !this.creditsSubscribed) return
      this.grant(this.options.initialTxGrant ?? this.txRingFree)
    })
  }

  #writeCtrlLines(bytes: Uint8Array): void {
    if (bytes.length !== 1) throw attError('invalid attribute value length')
    this.ctrlLinesWrites.push(bytes[0])
    this.#applyCtrlLines(bytes[0], true)
  }

  #applyCtrlLines(value: number, fromHost: boolean): void {
    const before = derivePins(this.ctrlLines)
    this.ctrlLines = value & 0x0f
    const after = derivePins(this.ctrlLines)
    if (fromHost || before.en !== after.en || before.boot !== after.boot) this.pinLog.push(after)
    this.lineStatusBits = (this.lineStatusBits & ~(1 << 6)) | (this.ctrlLines & CTRL_LINES.POWER ? 1 << 6 : 0)
  }

  #writeLineCoding(bytes: Uint8Array): void {
    if (bytes.length !== 7 && bytes.length !== 8) throw attError('invalid attribute value length')
    let coding: LineCoding
    try {
      coding = decodeLineCoding(bytes)
    } catch {
      this.lineCodingRejections++
      throw attError('application error 0x80')
    }
    if (coding.baudRate < BAUD_RANGE[0] || coding.baudRate > BAUD_RANGE[1]) {
      this.lineCodingRejections++
      throw attError('application error 0x80')
    }
    this.lineCoding = bytes.slice()
    this.lineCodingWrites.push(coding)
  }

  #writeCredits(bytes: Uint8Array): void {
    if (bytes.length !== 2) throw attError('invalid attribute value length')
    const n = new DataView(bytes.buffer, bytes.byteOffset, 2).getUint16(0, true)
    this.hostCreditWrites.push(n)
    if (n === 0) this.hostRxdAllowance = 0
    else this.hostRxdAllowance += n
    this.#scheduleFlush()
  }

  #writeTxd(bytes: Uint8Array): void {
    if (bytes.length === 0) return
    if (this.options.rejectOverlongWrites && bytes.length > this.maxPayload) {
      throw attError('invalid attribute value length')
    }
    this.txdWrites.push(bytes.length)
    if (this.creditsSubscribed) {
      if (bytes.length > this.hostWriteAllowance) {
        this.txdViolations.push(bytes.length)
        this.statusBits |= STATUS.TX_OVERFLOW
        this.txDropped += bytes.length
        return
      }
      this.hostWriteAllowance -= bytes.length
    }
    if (bytes.length > this.txRingFree) {
      this.statusBits |= STATUS.TX_OVERFLOW
      this.txDropped += bytes.length
      return
    }
    const copy = bytes.slice()
    this.receivedFromHost.push(copy)
    this.#txRing.push(copy)
    this.#txRingBytes += copy.length
    this.pump()
  }

  /** Move host->target bytes into the target as far as it accepts them; replenish TXD credits as the ring drains. */
  pump(): void {
    while (this.#txRing.length > 0) {
      const head = this.#txRing[0]
      const n = this.target.accept(head, this)
      if (n <= 0) break
      this.#txRingBytes -= n
      this.drainedSinceGrant += n
      if (n >= head.length) this.#txRing.shift()
      else this.#txRing[0] = head.subarray(n)
    }
    if (
      this.options.autoReplenish &&
      this.creditsSubscribed &&
      this.connected &&
      this.drainedSinceGrant >= this.options.txRing * LINK.creditReplenishFraction
    ) {
      const n = this.drainedSinceGrant
      this.drainedSinceGrant = 0
      this.grant(n)
    }
  }

  #scheduleFlush(): void {
    if (this.#flushScheduled) return
    this.#flushScheduled = true
    queueMicrotask(() => {
      this.#flushScheduled = false
      this.#flushRxd()
    })
  }

  #flushRxd(): void {
    const rxd = this.#chars[CHAR_UUID.RXD]
    const nusTx = this.#chars[NUS.TX]
    const v1Listening = rxd?.notifying === true
    const nusListening = nusTx?.notifying === true
    if (!this.connected || (!v1Listening && !nusListening)) return
    const throttled = v1Listening && this.creditsSubscribed
    let sent = false
    while (this.#rxQueueBytes > 0) {
      let n = Math.min(this.maxPayload, this.#rxQueueBytes)
      if (throttled) n = Math.min(n, this.hostRxdAllowance)
      if (n <= 0) break
      const chunk = this.#takeRx(n)
      if (throttled) this.hostRxdAllowance -= n
      this.rxdNotifications.push(n)
      if (v1Listening) rxd.notify(chunk)
      if (nusListening) nusTx.notify(chunk)
      sent = true
    }
    // The target->host ring has room again: let a back-pressured target continue.
    if (sent) this.pump()
  }

  #takeRx(n: number): Uint8Array {
    const out = new Uint8Array(n)
    let filled = 0
    while (filled < n) {
      const head = this.#rxQueue[0]
      const take = Math.min(head.length, n - filled)
      out.set(head.subarray(0, take), filled)
      filled += take
      if (take >= head.length) this.#rxQueue.shift()
      else this.#rxQueue[0] = head.subarray(take)
    }
    this.#rxQueueBytes -= n
    return out
  }
}

function attError(message: string): DOMException {
  return new DOMException(`GATT operation failed: ${message}`, 'NetworkError')
}

function disconnectedError(): DOMException {
  return new DOMException('GATT Server is disconnected. Cannot perform GATT operations.', 'NetworkError')
}

const tick = () => Promise.resolve()

interface Props {
  broadcast: boolean
  read: boolean
  writeWithoutResponse: boolean
  write: boolean
  notify: boolean
  indicate: boolean
  authenticatedSignedWrites: boolean
  reliableWrite: boolean
  writableAuxiliaries: boolean
}

interface CharHandlers {
  read?: () => Uint8Array
  write?: (bytes: Uint8Array, withResponse: boolean) => void
  onSubscribe?: () => void
  onUnsubscribe?: () => void
}

export class MockCharacteristic extends EventTarget {
  readonly uuid: string
  readonly properties: Props
  readonly service: MockService
  value: DataView | undefined
  notifying = false
  #handlers: CharHandlers

  constructor(service: MockService, uuid: string, props: Partial<Props>, handlers: CharHandlers) {
    super()
    this.service = service
    this.uuid = uuid
    this.properties = {
      broadcast: false,
      read: false,
      writeWithoutResponse: false,
      write: false,
      notify: false,
      indicate: false,
      authenticatedSignedWrites: false,
      reliableWrite: false,
      writableAuxiliaries: false,
      ...props,
    }
    this.#handlers = handlers
  }

  get #server(): MockServer {
    return this.service.server
  }

  async readValue(): Promise<DataView> {
    await tick()
    if (!this.#server.connected) throw disconnectedError()
    if (!this.properties.read || !this.#handlers.read) throw new DOMException('Not readable', 'NotSupportedError')
    const bytes = this.#handlers.read()
    this.value = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    return this.value
  }

  async #write(value: BufferSource, withResponse: boolean): Promise<void> {
    await tick()
    if (!this.#server.connected) throw disconnectedError()
    if (withResponse && !this.properties.write) throw new DOMException('Not writable', 'NotSupportedError')
    if (!withResponse && !this.properties.writeWithoutResponse) {
      throw new DOMException('Write without response not supported', 'NotSupportedError')
    }
    const bytes =
      value instanceof ArrayBuffer
        ? new Uint8Array(value)
        : new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    if (bytes.byteLength > 512) throw new DOMException("Value can't exceed 512 bytes.", 'InvalidModificationError')
    this.#handlers.write?.(bytes.slice(), withResponse)
  }

  writeValue(value: BufferSource): Promise<void> {
    return this.#write(value, true)
  }

  writeValueWithResponse(value: BufferSource): Promise<void> {
    return this.#write(value, true)
  }

  writeValueWithoutResponse(value: BufferSource): Promise<void> {
    return this.#write(value, false)
  }

  async startNotifications(): Promise<this> {
    await tick()
    if (!this.#server.connected) throw disconnectedError()
    if (!this.properties.notify) throw new DOMException('Not notifiable', 'NotSupportedError')
    this.notifying = true
    this.#handlers.onSubscribe?.()
    return this
  }

  async stopNotifications(): Promise<this> {
    await tick()
    if (this.notifying) {
      this.notifying = false
      this.#handlers.onUnsubscribe?.()
    }
    return this
  }

  /**
   * Deliver a notification to the host (dropped when nobody subscribed or the link is down).
   * @param bytes The notification value.
   */
  notify(bytes: Uint8Array): void {
    if (!this.notifying || !this.#server.connected) return
    const copy = bytes.slice()
    this.value = new DataView(copy.buffer)
    this.dispatchEvent(new Event('characteristicvaluechanged'))
  }

  /** Called by the server when the link drops: subscriptions do not survive a disconnect. */
  reset(): void {
    this.notifying = false
  }
}

export class MockService {
  readonly uuid: string
  readonly server: MockServer
  readonly characteristics: MockCharacteristic[] = []

  constructor(server: MockServer, uuid: string) {
    this.server = server
    this.uuid = uuid
  }

  async getCharacteristic(uuid: string): Promise<MockCharacteristic> {
    await tick()
    if (!this.server.connected) throw disconnectedError()
    const char = this.characteristics.find((c) => c.uuid === uuid)
    if (!char) throw new DOMException(`No Characteristics matching UUID ${uuid} found.`, 'NotFoundError')
    return char
  }

  async getCharacteristics(): Promise<MockCharacteristic[]> {
    await tick()
    return [...this.characteristics]
  }
}

export class MockServer {
  readonly device: MockDevice
  readonly bridge: MockBridge
  readonly services: MockService[]
  connected = false

  constructor(device: MockDevice, bridge: MockBridge) {
    this.device = device
    this.bridge = bridge
    this.services = bridge.buildServices(this)
  }

  async connect(): Promise<this> {
    await tick()
    if (this.connected) return this
    if (this.bridge.connectFailures > 0) {
      this.bridge.connectFailures--
      throw new DOMException('Connection failed for unknown reason.', 'NetworkError')
    }
    this.connected = true
    this.bridge.onConnect()
    return this
  }

  disconnect(): void {
    this.#drop()
  }

  forceDisconnect(): void {
    this.#drop()
  }

  #drop(): void {
    if (!this.connected) return
    this.connected = false
    for (const svc of this.services) for (const c of svc.characteristics) c.reset()
    this.bridge.onDisconnect()
    queueMicrotask(() => this.device.dispatchEvent(new Event('gattserverdisconnected')))
  }

  async getPrimaryService(uuid: string): Promise<MockService> {
    await tick()
    if (!this.connected) throw disconnectedError()
    const svc = this.services.find((s) => s.uuid === uuid)
    if (!svc) throw new DOMException(`No Services matching UUID ${uuid} found in Device.`, 'NotFoundError')
    return svc
  }

  async getPrimaryServices(): Promise<MockService[]> {
    await tick()
    if (!this.connected) throw disconnectedError()
    return [...this.services]
  }
}

export class MockDevice extends EventTarget {
  readonly id: string
  readonly name: string
  readonly gatt: MockServer
  readonly bridge: MockBridge
  forgotten = false

  constructor(bridge: MockBridge) {
    super()
    this.bridge = bridge
    this.id = bridge.options.id
    this.name = bridge.options.name
    this.gatt = new MockServer(this, bridge)
  }

  async forget(): Promise<void> {
    await tick()
    this.forgotten = true
  }

  asBluetoothDevice(): BluetoothDevice {
    return this as unknown as BluetoothDevice
  }
}

export class MockBluetooth {
  readonly devices: MockDevice[]
  readonly requestLog: RequestDeviceOptions[] = []
  // Which device the "chooser" picks; `null` rejects like a cancelled chooser.
  chooser: (devices: MockDevice[], options: RequestDeviceOptions) => MockDevice | null = (devices) =>
    devices[0] ?? null
  supportsGetDevices = true

  constructor(devices: MockDevice[] = []) {
    this.devices = devices
  }

  async requestDevice(options: RequestDeviceOptions): Promise<BluetoothDevice> {
    await tick()
    this.requestLog.push(options)
    const device = this.chooser(this.devices, options)
    if (!device) throw new DOMException('User cancelled the requestDevice() chooser.', 'NotFoundError')
    return device.asBluetoothDevice()
  }

  async getDevices(): Promise<BluetoothDevice[]> {
    await tick()
    return this.devices.map((d) => d.asBluetoothDevice())
  }

  asBluetooth(): Bluetooth {
    if (!this.supportsGetDevices) {
      const requestDevice = (options: RequestDeviceOptions) => this.requestDevice(options)
      return { requestDevice } as unknown as Bluetooth
    }
    return this as unknown as Bluetooth
  }
}
