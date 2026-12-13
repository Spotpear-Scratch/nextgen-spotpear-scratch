/*
 * SerialSession: owns an opened Web Serial `SerialPort`.
 *
 * One reader loop pulls chunks from the port and (a) appends them to a byte queue that `readUntil()` /
 * `readExact()` / `readAvailable()` consume and (b) hands every raw chunk to the `data` listeners. Nothing
 * here decodes text or splits lines, so a prompt without a newline (`>>> `) reaches a console listener
 * exactly as the board sent it.
 */
import { type Clock, realClock } from './clock'

/** Web Serial `SerialOptions` plus the session's own knobs. */
export interface SerialSessionOptions {
  baudRate?: number
  dataBits?: 7 | 8
  stopBits?: 1 | 2
  parity?: ParityType
  flowControl?: FlowControlType
  bufferSize?: number
  /** Time source for read timeouts. Default: the platform clock. */
  clock?: Clock
  /** Oldest queued bytes are dropped past this size while nobody is waiting on them. Default 1 MiB. */
  maxQueued?: number
}

export const DEFAULT_SERIAL_OPTIONS: Required<Omit<SerialSessionOptions, 'clock' | 'maxQueued'>> = {
  baudRate: 115200,
  dataBits: 8,
  stopBits: 1,
  parity: 'none',
  flowControl: 'none',
  bufferSize: 255,
}

const DEFAULT_MAX_QUEUED = 1024 * 1024
/** How many of the latest received bytes `recentText()` keeps: enough for a ROM boot banner. */
export const RECENT_BYTES = 2048

/** Thrown by `readUntil()` / `readExact()` when the deadline passes; `partial` is what had arrived (still queued). */
export class TimeoutError extends Error {
  readonly partial: Uint8Array

  constructor(message: string, partial: Uint8Array) {
    super(message)
    this.name = 'TimeoutError'
    this.partial = partial
  }
}

export type SessionEvent = 'data' | 'output' | 'protocol' | 'close' | 'error'

/**
 * What a read is for: `protocol` (the raw REPL handshake, `OK`, a helper's answer) or `output` (something the
 * user should see: the friendly prompt, the `soft reboot` banner). Unclaimed bytes follow the session's `mode`.
 */
export type ReadPurpose = 'protocol' | 'output'

/** Web Serial read errors after which the port stays usable (the spec calls them non-fatal). */
const NON_FATAL_READ_ERRORS = new Set(['BreakError', 'FramingError', 'ParityError', 'BufferOverrunError'])

type Listener<T> = (payload: T) => void

interface Waiter {
  check: () => Uint8Array | undefined
  resolve: (value: Uint8Array) => void
  reject: (reason: Error) => void
  timer: unknown
}

const encoder = new TextEncoder()

/**
 * Convert a string or bytes to bytes.
 * @param data Text (UTF-8 encoded) or bytes.
 * @returns The same bytes, or the encoded text.
 */
export function toBytes(data: Uint8Array | string): Uint8Array {
  return typeof data === 'string' ? encoder.encode(data) : data
}

/**
 * Find `needle` in `haystack[0, length)`.
 * @param haystack Buffer to search.
 * @param length How many bytes of `haystack` are valid.
 * @param needle Bytes to look for.
 * @param from First index to consider.
 * @returns The index of the first match, or -1.
 */
export function indexOfBytes(haystack: Uint8Array, length: number, needle: Uint8Array, from = 0): number {
  if (needle.length === 0) return Math.min(from, length)
  const last = length - needle.length
  const first = needle[0]
  for (let i = Math.max(0, from); i <= last; i++) {
    if (haystack[i] !== first) continue
    let j = 1
    while (j < needle.length && haystack[i + j] === needle[j]) j++
    if (j === needle.length) return i
  }
  return -1
}

/**
 * Web Serial's refusal to open a port the page already holds open (an `InvalidStateError`).
 * @param error What `port.open()` rejected with.
 * @returns Whether it is that refusal.
 */
const isAlreadyOpen = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'InvalidStateError' || /already open/i.test(error.message))

export class SerialSession {
  readonly port: SerialPort
  readonly options: Required<Omit<SerialSessionOptions, 'clock' | 'maxQueued'>>
  private readonly clock: Clock
  private readonly maxQueued: number

  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null
  private readLoop: Promise<void> = Promise.resolve()
  private open_ = false
  private reading = false

  /** How many `readUntil()` / `readExact()` calls had to wait for the device (one round trip each). */
  waitCount = 0

  private queue = new Uint8Array(4096)
  private queued = 0
  /** Bytes received since the session was created; evidence of life for recovery.ts. */
  bytesReceived = 0
  /** The last `RECENT_BYTES` received, for diagnoses that read the board's text (the ROM's download banner). */
  private recent = new Uint8Array(0)
  /**
   * What bytes nobody reads are (TODO 45): in the friendly REPL (`output`) they are the program's output and go
   * to the `output` listeners as they arrive; in the raw REPL (`protocol`) they wait for the next read, which
   * says what they were. `Repl` switches it; the console listens to `output`, the "show protocol" checkbox to
   * `protocol`, and `data` still carries everything.
   */
  private mode_: ReadPurpose = 'output'
  /** How many queued bytes were already handed to the `output` listeners (unclaimed bytes in output mode). */
  private shown = 0
  /** The fatal read error that closed the session, if one did: recovery reads the diagnosis off it. */
  lastError: Error | null = null
  private waiters: Waiter[] = []
  private readonly listeners: Record<SessionEvent, Set<Listener<never>>> = {
    data: new Set(),
    output: new Set(),
    protocol: new Set(),
    close: new Set(),
    error: new Set(),
  }

  constructor(port: SerialPort, options: SerialSessionOptions = {}) {
    this.port = port
    const { clock, maxQueued, ...serialOptions } = options
    this.options = { ...DEFAULT_SERIAL_OPTIONS, ...serialOptions }
    this.clock = clock ?? realClock
    this.maxQueued = maxQueued ?? DEFAULT_MAX_QUEUED
  }

  /**
   * Open a port and start reading from it.
   * @param port The port to own.
   * @param options Serial parameters, clock and queue limit.
   * @returns A session with the port open and the reader loop running.
   */
  static async open(port: SerialPort, options: SerialSessionOptions = {}): Promise<SerialSession> {
    const session = new SerialSession(port, options)
    await session.open()
    return session
  }

  /**
   * Whether the port is open and the reader loop is running.
   * @returns True while open.
   */
  get isOpen(): boolean {
    return this.open_
  }

  /**
   * Bytes queued for `readUntil()` / `readExact()` / `readAvailable()`.
   * @returns The queue length.
   */
  get available(): number {
    return this.queued
  }

  /**
   * What unclaimed bytes are (see `mode_`).
   * @returns `output` in the friendly REPL, `protocol` in the raw REPL.
   */
  get mode(): ReadPurpose {
    return this.mode_
  }

  set mode(value: ReadPurpose) {
    this.mode_ = value
    this.flushUnclaimed()
  }

  /** Open the port with the session's serial options and start the reader loop. */
  async open(): Promise<void> {
    if (this.open_) return
    const serialOptions = {
      baudRate: this.options.baudRate,
      dataBits: this.options.dataBits,
      stopBits: this.options.stopBits,
      parity: this.options.parity,
      flowControl: this.options.flowControl,
      bufferSize: this.options.bufferSize,
    }
    try {
      await this.port.open(serialOptions)
    } catch (error) {
      if (!isAlreadyOpen(error)) throw error
      // The browser still holds the port open for a session that is gone (a flash or a reset that ended
      // half-way): close it and take it over, instead of refusing every connection until the page reloads.
      this.emit('error', new Error('The port was still open from an earlier session; closed and reopened'))
      try {
        await this.port.close()
      } catch {
        // Another session still reads or writes it: nothing this one can do.
        throw error
      }
      await this.port.open(serialOptions)
    }
    if (!this.port.writable || !this.port.readable) {
      throw new Error('The serial port opened without streams')
    }
    this.open_ = true
    this.lastError = null
    this.writer = this.port.writable.getWriter()
    this.startReading()
  }

  /**
   * Reopen the port this session holds (after `release()` or a firmware flash).
   * @returns Resolves once open.
   */
  reopen(): Promise<void> {
    return this.open()
  }

  /**
   * Change the baud rate: Web Serial needs the port closed and reopened for that.
   * @param baudRate The new rate.
   */
  async setBaudRate(baudRate: number): Promise<void> {
    await this.release()
    this.options.baudRate = baudRate
    await this.open()
  }

  /**
   * Write bytes (or UTF-8 text) to the port.
   * @param data What to send.
   */
  async write(data: Uint8Array | string): Promise<void> {
    if (!this.writer || !this.open_) throw new Error('Serial port is not open')
    await this.writer.write(toBytes(data))
  }

  /**
   * Wait until `marker` shows up in the queue and consume everything up to and including it.
   * @param marker Byte sequence (or text) to wait for.
   * @param timeoutMs Give up after this long.
   * @param purpose What the bytes are (default: protocol).
   * @returns The consumed bytes, ending with the marker.
   */
  readUntil(marker: Uint8Array | string, timeoutMs: number, purpose: ReadPurpose = 'protocol'): Promise<Uint8Array> {
    const needle = toBytes(marker)
    let scanFrom = 0
    return this.wait(() => {
      const at = indexOfBytes(this.queue, this.queued, needle, scanFrom)
      if (at < 0) {
        scanFrom = Math.max(0, this.queued - needle.length + 1)
        return undefined
      }
      return this.takeAs(at + needle.length, purpose)
    }, timeoutMs)
  }

  /**
   * Wait for exactly `n` bytes and consume them.
   * @param n How many bytes.
   * @param timeoutMs Give up after this long.
   * @param purpose What the bytes are (default: protocol).
   * @returns The bytes.
   */
  readExact(n: number, timeoutMs: number, purpose: ReadPurpose = 'protocol'): Promise<Uint8Array> {
    return this.wait(() => (this.queued >= n ? this.takeAs(n, purpose) : undefined), timeoutMs)
  }

  /**
   * Consume everything queued so far.
   * @param purpose What the bytes are (default: protocol).
   * @returns The queued bytes.
   */
  readAvailable(purpose: ReadPurpose = 'protocol'): Uint8Array {
    return this.takeAs(this.queued, purpose)
  }

  /** Drop everything queued so far (protocol traffic nobody needs). */
  discard(): void {
    this.takeAs(this.queued, 'protocol')
  }

  on(event: 'data', fn: Listener<Uint8Array>): void
  on(event: 'output', fn: Listener<Uint8Array>): void
  on(event: 'protocol', fn: Listener<Uint8Array>): void
  on(event: 'close', fn: Listener<void>): void
  on(event: 'error', fn: Listener<Error>): void
  on(event: SessionEvent, fn: Listener<never>): void {
    this.listeners[event].add(fn)
  }

  off(event: SessionEvent, fn: Listener<never>): void {
    this.listeners[event].delete(fn)
  }

  /**
   * Stop reading, release the stream locks and close the port, keeping the `port` reference so it can be
   * reopened or handed to another user such as esptool. No `close` event is emitted.
   */
  async release(): Promise<void> {
    const wasOpen = this.open_
    this.open_ = false
    this.reading = false
    if (this.reader) {
      await this.reader.cancel().catch(() => undefined)
      await this.readLoop
    }
    if (this.writer) {
      this.writer.releaseLock()
      this.writer = null
    }
    if (wasOpen) await this.port.close()
    this.failWaiters(new Error('Serial port closed'))
    this.queued = 0
    this.shown = 0
  }

  /** Release the port and tell the `close` listeners. */
  async close(): Promise<void> {
    const wasOpen = this.open_
    try {
      await this.release()
    } finally {
      if (wasOpen) this.emit('close', undefined)
    }
  }

  private startReading(): void {
    if (!this.port.readable || this.reading) return
    this.reading = true
    this.reader = this.port.readable.getReader()
    this.readLoop = this.runReadLoop(this.reader)
  }

  private async runReadLoop(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
    let fatal: Error | null = null
    let lost = false
    let recoverable = false
    try {
      while (this.reading) {
        const { value, done } = await reader.read()
        if (done) {
          lost = this.reading
          break
        }
        if (value.length > 0) this.push(value)
      }
    } catch (error) {
      if (this.reading) {
        const err = error instanceof Error ? error : new Error(String(error))
        fatal = err
        // Chrome errors the readable stream on a break / framing / parity / overrun condition but keeps
        // the port open and exposes a fresh `readable`; only a fatal error means the device is gone.
        recoverable = NON_FATAL_READ_ERRORS.has(err.name) && !!this.port.readable
        lost = !recoverable
        this.emit('error', recoverable ? new Error(`Serial ${err.name} (recovered)`) : err)
      }
    } finally {
      reader.releaseLock()
      if (this.reader === reader) this.reader = null
      this.reading = false
    }
    if (recoverable && this.open_) {
      this.startReading()
      return
    }
    if (lost && this.open_) {
      // The device went away: tidy up without touching the (already gone) port and tell the listeners.
      this.open_ = false
      if (this.writer) {
        this.writer.releaseLock()
        this.writer = null
      }
      await this.port.close().catch(() => undefined)
      // Keep the real error: recovery tells a lost device from an unreadable port by it, and the operation
      // that fails next (a write on the closed session, say) would otherwise hide it.
      this.lastError = fatal
      this.failWaiters(fatal ?? new Error('Serial port disconnected'))
      this.emit('close', undefined)
    }
  }

  /**
   * The most recent bytes received, decoded leniently: what a diagnosis reads to recognise the ROM's
   * download-mode banner (`docs/design-board-recovery.md`, decision 17).
   * @param maxBytes At most this many of the latest bytes (capped at `RECENT_BYTES`).
   * @returns The bytes decoded as UTF-8, invalid sequences replaced.
   */
  recentText(maxBytes: number = RECENT_BYTES): string {
    const n = Math.max(0, Math.min(maxBytes, this.recent.length))
    return new TextDecoder().decode(this.recent.subarray(this.recent.length - n))
  }

  private remember(chunk: Uint8Array): void {
    if (chunk.length >= RECENT_BYTES) {
      this.recent = chunk.slice(chunk.length - RECENT_BYTES)
      return
    }
    const keep = Math.min(this.recent.length, RECENT_BYTES - chunk.length)
    const next = new Uint8Array(keep + chunk.length)
    next.set(this.recent.subarray(this.recent.length - keep), 0)
    next.set(chunk, keep)
    this.recent = next
  }

  private push(chunk: Uint8Array): void {
    this.bytesReceived += chunk.length
    this.remember(chunk)
    this.enqueue(chunk)
    this.emit('data', chunk)
    for (const waiter of this.waiters.slice()) {
      const result = waiter.check()
      if (result !== undefined) {
        this.removeWaiter(waiter)
        waiter.resolve(result)
      }
    }
    this.flushUnclaimed()
  }

  /**
   * Bytes no read claims: in `output` mode they go to the `output` listeners at once (and stay queued for a
   * read that may still want them); in `protocol` mode they wait for the next read, which says what they
   * were. The queue is bounded by `maxQueued`; the excess counts as protocol.
   */
  private flushUnclaimed(): void {
    if (this.waiters.length > 0) return
    if (this.mode_ === 'output' && this.queued > this.shown) {
      this.emit('output', this.queue.slice(this.shown, this.queued))
      this.shown = this.queued
    }
    if (this.queued > this.maxQueued) this.takeAs(this.queued - this.maxQueued, 'protocol')
  }

  /**
   * Consume `n` bytes and tell the `output` / `protocol` listeners what they were, except the ones the
   * `output` listeners already have.
   * @param n How many bytes.
   * @param purpose What they are.
   * @returns The bytes.
   */
  private takeAs(n: number, purpose: ReadPurpose): Uint8Array {
    const out = this.take(n)
    const fresh = Math.min(n, out.length) - Math.min(this.shown, out.length)
    this.shown = Math.max(0, this.shown - out.length)
    if (fresh > 0) this.emit(purpose, out.subarray(out.length - fresh))
    return out
  }

  private enqueue(chunk: Uint8Array): void {
    const needed = this.queued + chunk.length
    if (needed > this.queue.length) {
      let size = this.queue.length * 2
      while (size < needed) size *= 2
      const bigger = new Uint8Array(size)
      bigger.set(this.queue.subarray(0, this.queued))
      this.queue = bigger
    }
    this.queue.set(chunk, this.queued)
    this.queued = needed
  }

  private take(n: number): Uint8Array {
    const out = this.queue.slice(0, n)
    this.queue.copyWithin(0, n, this.queued)
    this.queued -= n
    return out
  }

  private wait(check: () => Uint8Array | undefined, timeoutMs: number): Promise<Uint8Array> {
    const immediate = check()
    if (immediate !== undefined) return Promise.resolve(immediate)
    if (!this.open_) return Promise.reject(new Error('Serial port is not open'))
    this.waitCount++
    return new Promise<Uint8Array>((resolve, reject) => {
      const waiter: Waiter = { check, resolve, reject, timer: null }
      waiter.timer = this.clock.setTimeout(() => {
        this.removeWaiter(waiter)
        reject(
          new TimeoutError(
            `Timed out after ${timeoutMs} ms waiting for the device`,
            this.queue.slice(0, this.queued),
          ),
        )
      }, timeoutMs)
      this.waiters.push(waiter)
    })
  }

  private removeWaiter(waiter: Waiter): void {
    const index = this.waiters.indexOf(waiter)
    if (index >= 0) this.waiters.splice(index, 1)
    this.clock.clearTimeout(waiter.timer)
  }

  /**
   * Fail every pending `readUntil()` / `readExact()` with `error`, leaving the port open. Recovery uses it to
   * cut short an attempt on a board that has said nothing, instead of waiting out the operation's deadline.
   * @param error What the pending reads reject with.
   */
  cancelReads(error: Error): void {
    this.failWaiters(error)
  }

  private failWaiters(error: Error): void {
    for (const waiter of this.waiters.slice()) {
      this.removeWaiter(waiter)
      waiter.reject(error)
    }
  }

  private emit(event: SessionEvent, payload: unknown): void {
    for (const listener of this.listeners[event]) {
      try {
        ;(listener as (payload: unknown) => void)(payload)
      } catch {
        // A listener must not break the reader loop.
      }
    }
  }
}
