/*
 * FakeSerialPort: the Web Serial `SerialPort` surface in memory, wired to a `FakeBoard`, with a configurable
 * simulated round-trip time on a `Clock` so tests can assert timing against a `VirtualClock`.
 */
import { type Clock, realClock } from './clock'
import { FakeBoard, type FakeBoardOptions } from './fake-board'
import type { BridgeInfoLike } from './flasher'

export interface FakeSerialPortOptions extends FakeBoardOptions {
  /** Time source for the latency. Default: the platform clock. */
  clock?: Clock
  /** Simulated round-trip time; each direction takes half. Default 0. */
  rttMs?: number
  /** What `getBridgeInfo()` returns. Default null (a USB port). */
  bridgeInfo?: BridgeInfoLike | null
  /** Split board output into chunks of at most this many bytes. Default 0 (one chunk per board write). */
  maxChunk?: number
  /**
   * Deliver everything the board writes while handling one host chunk as a single chunk, the way a USB-CDC
   * or BLE link batches bytes. Default false: every board write is its own chunk.
   */
  coalesce?: boolean
  /** `getInfo()` result. */
  info?: SerialPortInfo
  /** Use an existing board instead of creating one from the options. */
  board?: FakeBoard
  /** `false`: `setSignals()` rejects with NotSupportedError, so the board cannot be reset through the cable. */
  canSignal?: boolean
  /**
   * Play the port Chromium cannot read (the tty's VMIN left at 0, TODO 47): every open succeeds and the first
   * read fails at once with `NetworkError: The device has been lost`, though the device is still listed.
   */
  unreadable?: boolean
}

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const invalidState = (message: string): Error =>
  typeof DOMException === 'function' ? new DOMException(message, 'InvalidStateError') : new Error(message)

const deviceLost = (): Error =>
  typeof DOMException === 'function'
    ? new DOMException('The device has been lost.', 'NetworkError')
    : Object.assign(new Error('The device has been lost.'), { name: 'NetworkError' })

const notSupported = (message: string): Error =>
  typeof DOMException === 'function' ? new DOMException(message, 'NotSupportedError') : new Error(message)

export class FakeSerialPort extends EventTarget implements SerialPort {
  onconnect: ((this: this, ev: Event) => void) | null = null
  ondisconnect: ((this: this, ev: Event) => void) | null = null
  readable: ReadableStream<Uint8Array> | null = null
  writable: WritableStream<Uint8Array> | null = null

  readonly board: FakeBoard
  readonly clock: Clock
  readonly rttMs: number
  state: 'closed' | 'open' = 'closed'
  openOptions: SerialOptions | null = null
  openCount = 0
  /** Every chunk the host wrote, in order. */
  readonly writes: Uint8Array[] = []
  /** Every `setSignals()` call, in order. */
  readonly signals: SerialOutputSignals[] = []
  /** `false` plays a port that cannot drive control lines (some USB-UART adapters, a bridge without them). */
  readonly canSignal: boolean
  /** See FakeSerialPortOptions.unreadable; can be flipped while the port is closed. */
  unreadable: boolean
  private enLow = false
  readonly stats = { writes: 0, bytesWritten: 0, bytesRead: 0, chunksRead: 0 }

  private readonly bridgeInfo: BridgeInfoLike | null
  private readonly maxChunk: number
  private readonly coalesce: boolean
  private batch: Uint8Array[] | null = null
  private readonly info: SerialPortInfo
  private controller: ReadableStreamDefaultController<Uint8Array> | null = null
  private forgotten = false

  constructor(options: FakeSerialPortOptions = {}) {
    super()
    const { clock, rttMs, bridgeInfo, maxChunk, coalesce, info, board, canSignal, unreadable, ...boardOptions } =
      options
    this.board = board ?? new FakeBoard(boardOptions)
    this.canSignal = canSignal ?? true
    this.unreadable = unreadable ?? false
    this.clock = clock ?? realClock
    this.rttMs = rttMs ?? 0
    this.bridgeInfo = bridgeInfo ?? null
    this.maxChunk = maxChunk ?? 0
    this.coalesce = coalesce ?? false
    this.info = info ?? { usbVendorId: 0x303a, usbProductId: 0x1001 }
    this.board.output = (bytes) => this.fromBoard(bytes)
  }

  /**
   * Web Serial's `connected`: true until the port is forgotten.
   * @returns Whether the port is still attached.
   */
  get connected(): boolean {
    return !this.forgotten
  }

  /**
   * Everything the host wrote, as text.
   * @returns The decoded writes.
   */
  writtenText(): string {
    return new TextDecoder().decode(this.writtenBytes())
  }

  /**
   * Everything the host wrote, as one byte array.
   * @returns The concatenated writes.
   */
  writtenBytes(): Uint8Array {
    const out = new Uint8Array(this.stats.bytesWritten)
    let at = 0
    for (const chunk of this.writes) {
      out.set(chunk, at)
      at += chunk.length
    }
    return out
  }

  /**
   * What `@spotpear/web-serial-ble` ports report.
   * @returns The bridge info, or null for a USB port.
   */
  getBridgeInfo(): BridgeInfoLike | null {
    return this.bridgeInfo
  }

  open(options: SerialOptions): Promise<void> {
    if (this.state === 'open') return Promise.reject(invalidState('The port is already open.'))
    if (this.forgotten) return Promise.reject(invalidState('The port has been forgotten.'))
    this.state = 'open'
    this.openOptions = options
    this.openCount++
    this.readable = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.controller = controller
        if (this.unreadable) {
          // Chromium's opportunistic read returned zero bytes: the stream errors before any data.
          this.controller = null
          controller.error(deviceLost())
        }
      },
      cancel: () => {
        this.controller = null
      },
    })
    this.writable = new WritableStream<Uint8Array>({
      write: (chunk) => {
        if (this.state !== 'open') throw invalidState('The port is closed.')
        this.toBoard(chunk)
      },
    })
    this.startChatter()
    this.board.portOpened()
    return Promise.resolve()
  }

  /** A board without MicroPython that keeps printing (see FakeBoardOptions.chatter) does so while the port is open. */
  private startChatter(): void {
    const text = this.board.chatter
    if (text === null) return
    const bytes = new TextEncoder().encode(text)
    const tick = (): void => {
      if (this.state !== 'open' || this.board.chatter === null) return
      this.fromBoard(bytes)
      this.clock.setTimeout(tick, this.board.chatterMs)
    }
    this.clock.setTimeout(tick, this.board.chatterMs)
  }

  close(): Promise<void> {
    if (this.state !== 'open') return Promise.reject(invalidState('The port is already closed.'))
    if (this.readable?.locked || this.writable?.locked) {
      return Promise.reject(invalidState('Cannot close a port while its streams are locked.'))
    }
    this.endStreams()
    return Promise.resolve()
  }

  forget(): Promise<void> {
    if (this.state === 'open') this.endStreams()
    this.forgotten = true
    return Promise.resolve()
  }

  getInfo(): SerialPortInfo {
    return this.info
  }

  getSignals(): Promise<SerialInputSignals> {
    return Promise.resolve({ dataCarrierDetect: false, clearToSend: true, ringIndicator: false, dataSetReady: true })
  }

  setSignals(signals: SerialOutputSignals): Promise<void> {
    if (this.state !== 'open') return Promise.reject(invalidState('The port is closed.'))
    if (!this.canSignal) return Promise.reject(notSupported('The port cannot drive control signals.'))
    this.signals.push({ ...signals })
    // RTS asserted with DTR released pulls EN low; releasing it lets the board boot again. The sequence
    // esptool, the editor and device-link's pulseReset() all use.
    if (signals.requestToSend === true && signals.dataTerminalReady !== true) {
      this.enLow = true
    } else if (this.enLow && signals.requestToSend === false) {
      this.enLow = false
      this.board.reset()
    }
    return Promise.resolve()
  }

  /**
   * Pretend a non-fatal serial error happened (Chrome: `BreakError`, `FramingError`, `ParityError`,
   * `BufferOverrunError`): the current readable stream errors and, as the Web Serial spec says, the port
   * exposes a fresh `readable` afterwards. The port stays open.
   * @param name The DOMException name.
   */
  simulateReadError(name = 'BreakError'): void {
    if (this.state !== 'open') return
    const controller = this.controller
    this.controller = null
    const error = new Error(name)
    error.name = name
    try {
      controller?.error(error)
    } catch {
      // already closed
    }
    this.readable = new ReadableStream<Uint8Array>({
      start: (c) => {
        this.controller = c
      },
      cancel: () => {
        this.controller = null
      },
    })
  }

  /** Pretend the cable was pulled: the readable stream ends and a `disconnect` event fires. */
  simulateDisconnect(): void {
    if (this.state !== 'open') return
    const controller = this.controller
    this.controller = null
    try {
      controller?.close()
    } catch {
      // already closed
    }
    this.dispatchEvent(new Event('disconnect'))
  }

  private endStreams(): void {
    this.state = 'closed'
    const controller = this.controller
    this.controller = null
    try {
      controller?.close()
    } catch {
      // already closed or cancelled
    }
    this.readable = null
    this.writable = null
  }

  private toBoard(chunk: Uint8Array): void {
    const copy = new Uint8Array(chunk)
    this.writes.push(copy)
    this.stats.writes++
    this.stats.bytesWritten += copy.length
    this.after(() => {
      if (!this.coalesce) {
        this.board.receive(copy)
        return
      }
      this.batch = []
      try {
        this.board.receive(copy)
      } finally {
        const parts = this.batch
        this.batch = null
        if (parts.length > 0) this.deliver(concat(parts))
      }
    })
  }

  private fromBoard(bytes: Uint8Array): void {
    if (this.batch) {
      this.batch.push(new Uint8Array(bytes))
      return
    }
    this.deliver(bytes)
  }

  private deliver(bytes: Uint8Array): void {
    const pieces: Uint8Array[] = []
    if (this.maxChunk > 0) {
      for (let i = 0; i < bytes.length; i += this.maxChunk) pieces.push(bytes.slice(i, i + this.maxChunk))
    } else {
      pieces.push(new Uint8Array(bytes))
    }
    for (const piece of pieces) {
      this.after(() => {
        if (!this.controller || this.state !== 'open') return
        this.stats.bytesRead += piece.length
        this.stats.chunksRead++
        this.controller.enqueue(piece)
      })
    }
  }

  private after(fn: () => void): void {
    this.clock.setTimeout(fn, this.rttMs / 2)
  }
}
