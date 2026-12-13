/*
 * `SerialPort` over a Web Bluetooth device speaking the SpotPear BLE Serial profile v1, or the Nordic UART
 * Service as a fallback (profile §7).
 */
import {
  decodeCredits,
  decodeInfo,
  decodeLineStatus,
  decodeStatus,
  encodeCredits,
  encodeCtrlLines,
  encodeLineCoding,
  inputSignalsFromLineStatus,
  lineCodingFromSerialOptions,
  mergeCtrlLines,
  toBytes,
} from './codec'
import { SerialEventTarget } from './events'
import { BUFFERS, CHAR_UUID, LINK, NUS, SERVICE_UUID } from './profile'
import type {
  BridgeInfo,
  BridgeMode,
  InfoRecord,
  LineCoding,
  LineStatusBits,
  SerialBleOptions,
  StatusBits,
  WebSerialPort,
} from './types'

export interface ResolvedSerialBleOptions {
  closeLingerMs: number
  reconnectAttempts: number
  reconnectBackoffMs: number
  reconnectBackoffMaxMs: number
  receiveWindow: number
  nusMaxPayload: number
}

export const DEFAULT_OPTIONS: ResolvedSerialBleOptions = {
  closeLingerMs: 3000,
  reconnectAttempts: 5,
  reconnectBackoffMs: 500,
  reconnectBackoffMaxMs: 4000,
  receiveWindow: BUFFERS.rxRingBytes,
  nusMaxPayload: LINK.minPayload,
}

export function resolveOptions(options: SerialBleOptions = {}): ResolvedSerialBleOptions {
  const resolved: ResolvedSerialBleOptions = { ...DEFAULT_OPTIONS }
  for (const key of Object.keys(DEFAULT_OPTIONS) as (keyof ResolvedSerialBleOptions)[]) {
    const value = options[key]
    if (value === undefined) continue
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new TypeError(`${key} must be a non-negative number`)
    }
    resolved[key] = value
  }
  resolved.receiveWindow = Math.min(0xffff, Math.max(LINK.minPayload, Math.floor(resolved.receiveWindow)))
  resolved.nusMaxPayload = Math.min(LINK.maxPayload, Math.max(1, Math.floor(resolved.nusMaxPayload)))
  return resolved
}

type PortState = 'closed' | 'opening' | 'open' | 'closing'

interface V1Characteristics {
  lineStatus: BluetoothRemoteGATTCharacteristic
  ctrlLines: BluetoothRemoteGATTCharacteristic
  status: BluetoothRemoteGATTCharacteristic
  lineCoding: BluetoothRemoteGATTCharacteristic
  txd: BluetoothRemoteGATTCharacteristic
  rxd: BluetoothRemoteGATTCharacteristic
  info: BluetoothRemoteGATTCharacteristic
  credits: BluetoothRemoteGATTCharacteristic
}

interface NusCharacteristics {
  rx: BluetoothRemoteGATTCharacteristic
  tx: BluetoothRemoteGATTCharacteristic
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  // A rejection nobody awaits (e.g. the link is lost while no write is pending) must not be "unhandled".
  promise.catch(() => {})
  return { promise, resolve, reject }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function invalidState(message: string): DOMException {
  return new DOMException(message, 'InvalidStateError')
}

function notificationBytes(event: Event): Uint8Array {
  const target = event.target as BluetoothRemoteGATTCharacteristic | null
  const view = target?.value
  if (!view) return new Uint8Array(0)
  // Copy: the browser may reuse the buffer behind `value` for the next notification.
  return toBytes(view).slice()
}

/**
 * `true` when a characteristic advertises a property (the mock and real browsers both fill `properties`).
 * @param char The characteristic.
 * @param name The property to test.
 * @returns `true` when the property is set.
 */
function hasProperty(
  char: BluetoothRemoteGATTCharacteristic,
  name: keyof BluetoothCharacteristicProperties,
): boolean {
  const props = char.properties as Partial<BluetoothCharacteristicProperties> | undefined
  return props?.[name] === true
}

/**
 * Our byte views may sit on any buffer kind; Web Bluetooth's typings only accept plain `ArrayBuffer` views.
 * @param bytes Any byte view.
 * @returns The same view, typed for Web Bluetooth.
 */
function asBufferSource(bytes: Uint8Array): BufferSource {
  return bytes as Uint8Array<ArrayBuffer>
}

function clampPayload(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return LINK.minPayload
  return Math.min(LINK.maxPayload, Math.max(LINK.minPayload, Math.floor(value)))
}

/**
 * A Web Serial `SerialPort` carried over GATT.
 *
 * Bytes flow through `readable` / `writable` exactly as they would over a USB-UART; DTR/RTS/BREAK map onto the
 * bridge's CTRL_LINES characteristic and the baud rate onto LINE_CODING. See the README for the details
 * that differ from a native port (no DTR on open, link lingering after `close()`, automatic reconnect).
 */
export class SerialPort extends SerialEventTarget implements WebSerialPort {
  readonly #device: BluetoothDevice
  readonly #options: ResolvedSerialBleOptions

  #state: PortState = 'closed'
  #server: BluetoothRemoteGATTServer | null = null
  #mode: BridgeMode | null = null
  #v1: V1Characteristics | null = null
  #nus: NusCharacteristics | null = null
  #subscribed: BluetoothRemoteGATTCharacteristic[] = []
  #info: InfoRecord | null = null
  #maxPayload: number = LINK.minPayload
  #lineCoding: LineCoding | null = null
  #ctrlBits = 0
  #lastStatus = 0
  #lastLineStatus = 0

  #readable: ReadableStream<Uint8Array> | null = null
  #writable: WritableStream<Uint8Array> | null = null
  #readableController: ReadableStreamDefaultController<Uint8Array> | null = null
  #writableController: WritableStreamDefaultController | null = null
  #rxQueue: Uint8Array[] = []
  #rxWaiting = false
  #rxConsumedSinceGrant = 0

  #txCredits = 0
  #txCreditWaiters: (() => void)[] = []

  #linkGate: Deferred<void> | null = null
  #lingerTimer: ReturnType<typeof setTimeout> | null = null
  #expectDisconnect = false

  readonly #onRxd = (event: Event) => this.#handleRxd(notificationBytes(event))
  readonly #onCredits = (event: Event) => this.#handleCredits(notificationBytes(event))
  readonly #onStatus = (event: Event) => {
    const bytes = notificationBytes(event)
    if (bytes.length) this.#lastStatus = bytes[0]
  }
  readonly #onLineStatus = (event: Event) => {
    const bytes = notificationBytes(event)
    if (bytes.length) this.#lastLineStatus = bytes[0]
  }
  readonly #onGattDisconnected = () => this.#handleGattDisconnected()

  constructor(device: BluetoothDevice, options: SerialBleOptions | ResolvedSerialBleOptions = {}) {
    super()
    this.#device = device
    this.#options = resolveOptions(options)
    device.addEventListener('gattserverdisconnected', this.#onGattDisconnected)
  }

  /**
   * The Web Bluetooth device behind this port.
   * @returns The device this port was created for.
   */
  get device(): BluetoothDevice {
    return this.#device
  }

  /**
   * Whether the GATT link is up (also true while the link lingers after `close()`).
   * @returns `true` while the GATT server is connected.
   */
  get connected(): boolean {
    return this.#server?.connected === true
  }

  get readable(): ReadableStream<Uint8Array> | null {
    return this.#readable
  }

  get writable(): WritableStream<Uint8Array> | null {
    return this.#writable
  }

  /**
   * `open` once `open()` has resolved and until `close()` resolves or the link is lost for good.
   * @returns One of `closed`, `opening`, `open` or `closing`.
   */
  get state(): PortState {
    return this.#state
  }

  getInfo(): SerialPortInfo {
    return { bluetoothServiceClassId: this.#mode === 'nus' ? NUS.SERVICE : SERVICE_UUID }
  }

  /**
   * Decoded INFO, the active mode and the device name; `null` before the first `open()`.
   * @returns The bridge description, or `null` before the first `open()`.
   */
  getBridgeInfo(): BridgeInfo | null {
    if (this.#mode === null) return null
    return {
      mode: this.#mode,
      deviceName: this.#device.name,
      maxPayload: this.#maxPayload,
      info: this.#info,
    }
  }

  /**
   * The last STATUS notification, without touching the bridge (sticky bits are not cleared).
   * @returns The decoded STATUS bits.
   */
  get lastStatus(): StatusBits {
    return decodeStatus(this.#lastStatus)
  }

  /**
   * The last LINE_STATUS notification.
   * @returns The decoded LINE_STATUS bits.
   */
  get lastLineStatus(): LineStatusBits {
    return decodeLineStatus(this.#lastLineStatus)
  }

  /**
   * The line coding written on the last `open()`.
   * @returns The line coding, or `null` before the first `open()`.
   */
  get lineCoding(): LineCoding | null {
    return this.#lineCoding
  }

  async open(options: SerialOptions): Promise<void> {
    if (this.#state !== 'closed') throw invalidState(`The port is already ${this.#state}.`)
    const coding = lineCodingFromSerialOptions(options)
    this.#state = 'opening'
    try {
      const reused = await this.#connectLink()
      if (!reused || (!this.#v1 && !this.#nus)) await this.#discover()
      await this.#configure(coding, !reused)
      this.#createStreams()
      this.#state = 'open'
    } catch (error) {
      this.#state = 'closed'
      await this.#dropLink()
      throw error
    }
  }

  async close(): Promise<void> {
    if (this.#state === 'closed') return
    if (this.#state !== 'open') throw invalidState(`The port is ${this.#state}.`)
    if (this.#readable?.locked || this.#writable?.locked) {
      throw invalidState('The port cannot be closed while a stream is locked.')
    }
    this.#state = 'closing'
    const gate = this.#linkGate
    this.#linkGate = null
    gate?.reject(new DOMException('The port was closed.', 'AbortError'))
    this.#wakeCreditWaiters()
    const readable = this.#readable
    const writable = this.#writable
    this.#readable = null
    this.#writable = null
    await Promise.all([readable?.cancel().catch(() => {}), writable?.abort().catch(() => {})])
    this.#readableController = null
    this.#writableController = null
    this.#rxQueue = []
    this.#rxWaiting = false
    if (this.#server?.connected) await this.#unsubscribe()
    this.#state = 'closed'
    this.#startLinger()
  }

  async forget(): Promise<void> {
    this.#clearLinger()
    if (this.#state === 'open') {
      this.#fatal(new DOMException('The port was forgotten.', 'AbortError'), false)
    }
    await this.#dropLink()
    if (typeof this.#device.forget === 'function') await this.#device.forget()
  }

  async setSignals(signals: SerialOutputSignals): Promise<void> {
    if (this.#state !== 'open') throw invalidState('The port is not open.')
    const raw: unknown = signals // plain JavaScript callers can pass anything
    if (
      typeof raw !== 'object' ||
      raw === null ||
      (signals.dataTerminalReady === undefined && signals.requestToSend === undefined && signals.break === undefined)
    ) {
      throw new TypeError('setSignals() needs at least one of dataTerminalReady, requestToSend or break.')
    }
    const bits = mergeCtrlLines(this.#ctrlBits, signals)
    if (this.#mode === 'nus' || !this.#v1) {
      this.#ctrlBits = bits
      return
    }
    await this.#waitForLink()
    await this.#writeWithResponse(this.#v1.ctrlLines, encodeCtrlLines(bits))
    this.#ctrlBits = bits
  }

  async getSignals(): Promise<SerialInputSignals> {
    if (this.#state !== 'open') throw invalidState('The port is not open.')
    if (this.#mode === 'nus' || !this.#v1) {
      return { clearToSend: false, dataCarrierDetect: false, dataSetReady: false, ringIndicator: false }
    }
    await this.#waitForLink()
    const value = await this.#v1.lineStatus.readValue()
    const status = decodeLineStatus(value)
    this.#lastLineStatus = status.raw
    return inputSignalsFromLineStatus(status)
  }

  /**
   * Read STATUS from the bridge (clears its sticky bits). All false in NUS mode.
   * @returns The decoded STATUS bits.
   */
  async readStatus(): Promise<StatusBits> {
    if (this.#state !== 'open') throw invalidState('The port is not open.')
    if (this.#mode === 'nus' || !this.#v1) return decodeStatus(0)
    await this.#waitForLink()
    const status = decodeStatus(await this.#v1.status.readValue())
    this.#lastStatus = status.raw
    return status
  }

  // ---- link ------------------------------------------------------------------------------------------------

  /**
   * Connect the GATT server, or reuse a link lingering from the last `close()`. Returns `true` when reused.
   * @returns `true` when a lingering link was reused.
   */
  async #connectLink(): Promise<boolean> {
    this.#clearLinger()
    if (this.#server?.connected) return true
    const gatt = this.#device.gatt
    if (!gatt) throw new DOMException('The device has no GATT server.', 'NotSupportedError')
    await this.#unsubscribe()
    this.#v1 = null
    this.#nus = null
    this.#server = gatt
    await gatt.connect()
    return false
  }

  async #discover(): Promise<void> {
    const server = this.#server
    if (!server) throw invalidState('No GATT link.')
    this.#v1 = null
    this.#nus = null
    let v1Service: BluetoothRemoteGATTService | null = null
    try {
      v1Service = await server.getPrimaryService(SERVICE_UUID)
    } catch {
      v1Service = null
    }
    if (v1Service) {
      const get = (uuid: string) => v1Service.getCharacteristic(uuid)
      const [lineStatus, ctrlLines, status, lineCoding, txd, rxd, info, credits] = await Promise.all([
        get(CHAR_UUID.LINE_STATUS),
        get(CHAR_UUID.CTRL_LINES),
        get(CHAR_UUID.STATUS),
        get(CHAR_UUID.LINE_CODING),
        get(CHAR_UUID.TXD),
        get(CHAR_UUID.RXD),
        get(CHAR_UUID.INFO),
        get(CHAR_UUID.CREDITS),
      ])
      this.#v1 = { lineStatus, ctrlLines, status, lineCoding, txd, rxd, info, credits }
      this.#mode = 'v1'
      return
    }
    let nusService: BluetoothRemoteGATTService | null = null
    try {
      nusService = await server.getPrimaryService(NUS.SERVICE)
    } catch {
      nusService = null
    }
    if (!nusService) {
      throw new DOMException(
        'The device offers neither the SpotPear BLE Serial service nor the Nordic UART Service.',
        'NotFoundError',
      )
    }
    const [rx, tx] = await Promise.all([nusService.getCharacteristic(NUS.RX), nusService.getCharacteristic(NUS.TX)])
    this.#nus = { rx, tx }
    this.#mode = 'nus'
    this.#info = null
  }

  /**
   * Bring a freshly connected (or reused) link into the requested state: subscriptions, INFO, LINE_CODING,
   * CTRL_LINES (fresh links only) and the initial RXD credit grant.
   * @param coding The line coding to write.
   * @param freshLink `true` when the link was just connected: CTRL_LINES is released too.
   */
  async #configure(coding: LineCoding, freshLink: boolean): Promise<void> {
    this.#txCredits = 0
    await this.#subscribe()
    if (this.#v1) {
      await this.#refreshInfo(true)
      await this.#writeWithResponse(this.#v1.lineCoding, encodeLineCoding(coding))
      if (freshLink) {
        this.#ctrlBits = 0
        await this.#writeWithResponse(this.#v1.ctrlLines, encodeCtrlLines(0))
      }
      this.#rxConsumedSinceGrant = 0
      await this.#writeCredits(this.#options.receiveWindow)
    } else {
      this.#maxPayload = this.#options.nusMaxPayload
      if (freshLink) this.#ctrlBits = 0
    }
    this.#lineCoding = coding
  }

  async #subscribe(): Promise<void> {
    await this.#unsubscribe()
    const plan: [BluetoothRemoteGATTCharacteristic, EventListener][] = this.#v1
      ? [
          [this.#v1.rxd, this.#onRxd],
          [this.#v1.status, this.#onStatus],
          [this.#v1.lineStatus, this.#onLineStatus],
          [this.#v1.credits, this.#onCredits],
        ]
      : this.#nus
        ? [[this.#nus.tx, this.#onRxd]]
        : []
    for (const [char, listener] of plan) {
      char.addEventListener('characteristicvaluechanged', listener)
      this.#subscribed.push(char)
      await char.startNotifications()
    }
  }

  async #unsubscribe(): Promise<void> {
    const chars = this.#subscribed
    this.#subscribed = []
    for (const char of chars) {
      char.removeEventListener('characteristicvaluechanged', this.#onRxd)
      char.removeEventListener('characteristicvaluechanged', this.#onStatus)
      char.removeEventListener('characteristicvaluechanged', this.#onLineStatus)
      char.removeEventListener('characteristicvaluechanged', this.#onCredits)
      if (this.#server?.connected) {
        try {
          await char.stopNotifications()
        } catch {
          // The link may have gone away underneath us; nothing to undo then.
        }
      }
    }
  }

  /**
   * Re-read INFO. `reset` takes the bridge's max_payload as is; otherwise it can only lower the current one.
   * @param reset Take the bridge's max_payload as is instead of only lowering the current one.
   */
  async #refreshInfo(reset: boolean): Promise<void> {
    if (!this.#v1) return
    const info = decodeInfo(await this.#v1.info.readValue())
    this.#info = info
    const reported = clampPayload(info.maxPayload)
    this.#maxPayload = reset ? reported : Math.min(this.#maxPayload, reported)
  }

  #writeCredits(grant: number): Promise<void> {
    if (!this.#v1) return Promise.resolve()
    return this.#writeMaybeWithoutResponse(this.#v1.credits, encodeCredits(grant))
  }

  #writeWithResponse(char: BluetoothRemoteGATTCharacteristic, bytes: Uint8Array): Promise<void> {
    if (typeof char.writeValueWithResponse === 'function') return char.writeValueWithResponse(asBufferSource(bytes))
    return char.writeValue(asBufferSource(bytes))
  }

  #writeMaybeWithoutResponse(char: BluetoothRemoteGATTCharacteristic, bytes: Uint8Array): Promise<void> {
    if (hasProperty(char, 'writeWithoutResponse') && typeof char.writeValueWithoutResponse === 'function') {
      return char.writeValueWithoutResponse(asBufferSource(bytes))
    }
    return char.writeValue(asBufferSource(bytes))
  }

  #startLinger(): void {
    this.#clearLinger()
    if (!this.#server?.connected) return
    if (this.#options.closeLingerMs <= 0) {
      void this.#dropLink()
      return
    }
    this.#lingerTimer = setTimeout(() => {
      this.#lingerTimer = null
      void this.#dropLink()
    }, this.#options.closeLingerMs)
  }

  #clearLinger(): void {
    if (this.#lingerTimer !== null) {
      clearTimeout(this.#lingerTimer)
      this.#lingerTimer = null
    }
  }

  /** Disconnect the GATT link on purpose (no reconnect, no `disconnect` event). */
  async #dropLink(): Promise<void> {
    this.#clearLinger()
    const server = this.#server
    if (!server) return
    await this.#unsubscribe()
    if (server.connected) {
      this.#expectDisconnect = true
      try {
        server.disconnect()
      } catch {
        this.#expectDisconnect = false
      }
    }
  }

  #handleGattDisconnected(): void {
    if (this.#expectDisconnect) {
      this.#expectDisconnect = false
      return
    }
    if (this.#lingerTimer !== null) {
      // Lost while lingering after close(): nothing to recover, the next open() connects afresh.
      this.#clearLinger()
      this.#emitDisconnect()
      return
    }
    if (this.#state === 'open' && !this.#linkGate) void this.#reconnect()
  }

  /**
   * Read through a call so TypeScript does not keep a stale narrowing of `#state` across an `await`.
   * @returns `true` while the port is open.
   */
  #isOpen(): boolean {
    return this.#state === 'open'
  }

  async #reconnect(): Promise<void> {
    const gate = deferred<void>()
    this.#linkGate = gate
    this.#txCredits = 0
    const server = this.#server
    let delay = this.#options.reconnectBackoffMs
    for (let attempt = 1; attempt <= this.#options.reconnectAttempts; attempt++) {
      await sleep(delay)
      if (!this.#isOpen() || this.#linkGate !== gate) return
      try {
        if (!server) throw invalidState('No GATT server.')
        await server.connect()
        this.#txCredits = 0
        await this.#subscribe()
        if (this.#v1) {
          await this.#refreshInfo(true)
          if (this.#lineCoding) {
            await this.#writeWithResponse(this.#v1.lineCoding, encodeLineCoding(this.#lineCoding))
          }
          await this.#writeWithResponse(this.#v1.ctrlLines, encodeCtrlLines(this.#ctrlBits))
          this.#rxConsumedSinceGrant = 0
          await this.#writeCredits(0)
          await this.#writeCredits(this.#options.receiveWindow)
        }
        if (!this.#isOpen() || this.#linkGate !== gate) return
        this.#linkGate = null
        gate.resolve()
        this.#wakeCreditWaiters()
        return
      } catch {
        delay = Math.min(delay * 2, this.#options.reconnectBackoffMaxMs)
      }
    }
    if (!this.#isOpen() || this.#linkGate !== gate) return
    this.#fatal(new DOMException('The device has been lost.', 'NetworkError'), true)
  }

  /**
   * Give up on the link: error the streams, drop the link and tell the listeners.
   * @param error What the streams are errored with.
   * @param emit Whether to dispatch `disconnect`.
   */
  #fatal(error: DOMException, emit: boolean): void {
    this.#state = 'closed'
    const gate = this.#linkGate
    this.#linkGate = null
    gate?.reject(error)
    this.#wakeCreditWaiters()
    const readableController = this.#readableController
    const writableController = this.#writableController
    this.#readableController = null
    this.#writableController = null
    this.#readable = null
    this.#writable = null
    this.#rxQueue = []
    this.#rxWaiting = false
    try {
      readableController?.error(error)
    } catch {
      // already closed or errored
    }
    try {
      writableController?.error(error)
    } catch {
      // already closed or errored
    }
    void this.#dropLink()
    if (emit) this.#emitDisconnect()
  }

  #emitDisconnect(): void {
    this.emit(new Event('disconnect'))
  }

  /** Resolves once the link is usable; rejects when the port is closed or the link is lost for good. */
  async #waitForLink(): Promise<void> {
    if (this.#linkGate) await this.#linkGate.promise
    if (this.#state !== 'open') throw invalidState('The port is not open.')
  }

  // ---- receive path ----------------------------------------------------------------------------------------

  #createStreams(): void {
    this.#rxQueue = []
    this.#rxWaiting = false
    this.#readable = new ReadableStream<Uint8Array>(
      {
        start: (controller) => {
          this.#readableController = controller
        },
        pull: () => {
          this.#pull()
        },
        cancel: () => {
          this.#rxQueue = []
          this.#rxWaiting = false
          this.#readableController = null
        },
      },
      { highWaterMark: 0 },
    )
    this.#writable = new WritableStream<Uint8Array>(
      {
        start: (controller) => {
          this.#writableController = controller
        },
        write: (chunk) => this.#writeChunk(chunk),
        abort: () => {
          this.#writableController = null
        },
        close: () => {
          this.#writableController = null
        },
      },
      { highWaterMark: 1 },
    )
  }

  #pull(): void {
    const chunk = this.#rxQueue.shift()
    if (!chunk) {
      this.#rxWaiting = true
      return
    }
    this.#deliver(chunk)
  }

  #handleRxd(bytes: Uint8Array): void {
    if (bytes.length === 0) return
    if (this.#rxWaiting && this.#readableController) {
      this.#rxWaiting = false
      this.#deliver(bytes)
    } else {
      this.#rxQueue.push(bytes)
    }
  }

  /**
   * Hand a chunk to the consumer and account for it against the credit window.
   * @param chunk The bytes to hand over.
   */
  #deliver(chunk: Uint8Array): void {
    const controller = this.#readableController
    if (!controller) return
    try {
      controller.enqueue(chunk)
    } catch {
      return
    }
    if (this.#mode !== 'v1') return
    this.#rxConsumedSinceGrant += chunk.length
    const threshold = Math.max(1, Math.floor(this.#options.receiveWindow * LINK.creditReplenishFraction))
    if (this.#rxConsumedSinceGrant >= threshold && !this.#linkGate && this.#server?.connected) {
      const grant = Math.min(this.#rxConsumedSinceGrant, 0xffff)
      this.#rxConsumedSinceGrant -= grant
      this.#writeCredits(grant).catch(() => {
        // The link is going away; the reconnect path re-grants the whole window.
      })
    }
  }

  // ---- transmit path ---------------------------------------------------------------------------------------

  #handleCredits(bytes: Uint8Array): void {
    if (bytes.length < 2) return
    this.#txCredits += decodeCredits(bytes)
    this.#wakeCreditWaiters()
  }

  #wakeCreditWaiters(): void {
    const waiters = this.#txCreditWaiters
    this.#txCreditWaiters = []
    for (const wake of waiters) wake()
  }

  #waitForCredits(): Promise<void> {
    return new Promise((resolve) => this.#txCreditWaiters.push(resolve))
  }

  async #writeChunk(chunk: Uint8Array): Promise<void> {
    const bytes = toBytes(chunk)
    let offset = 0
    while (offset < bytes.length) {
      await this.#waitForLink()
      let n = Math.min(this.#maxPayload, bytes.length - offset)
      if (this.#mode === 'v1') {
        if (this.#txCredits <= 0) {
          await this.#waitForCredits()
          continue
        }
        n = Math.min(n, this.#txCredits)
      }
      const fragment = bytes.subarray(offset, offset + n)
      try {
        await this.#writeData(fragment)
      } catch (error) {
        if (this.#state !== 'open') throw error
        if (!this.#server?.connected || this.#linkGate) {
          // The link dropped under the write; wait for the reconnect and send this fragment again.
          continue
        }
        if (n > LINK.minPayload && this.#mode === 'v1') {
          // Treated as "rejected for length" (profile §4): halve the fragment size, re-read INFO, retry.
          this.#maxPayload = Math.max(LINK.minPayload, Math.floor(this.#maxPayload / 2))
          await this.#refreshInfo(false)
          continue
        }
        throw error
      }
      if (this.#mode === 'v1') this.#txCredits -= n
      offset += n
    }
  }

  #writeData(fragment: Uint8Array): Promise<void> {
    const char = this.#v1 ? this.#v1.txd : this.#nus?.rx
    if (!char) return Promise.reject(invalidState('The port is not open.'))
    return this.#writeMaybeWithoutResponse(char, fragment)
  }
}
