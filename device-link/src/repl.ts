/*
 * MicroPython raw REPL over a SerialSession, following mpremote's `transport_serial.py`.
 *
 *   \x01 enter raw REPL   \x02 back to the friendly REPL   \x03 interrupt   \x04 execute / soft reset
 *
 * `exec()` prefers raw-paste mode (`\x05A\x01`; the board answers `R\x01`, a 16-bit little-endian window
 * size and one `\x01` credit, then acknowledges each consumed window with another `\x01`) and falls back to
 * the plain raw REPL (256-byte chunks 10 ms apart) when the board does not support it. The output of a
 * command is `stdout \x04 stderr \x04`, followed by the next `>` prompt.
 */
import { type Clock, realClock, sleep } from './clock'
import { type SerialSession, toBytes } from './session'

const RAW_BANNER = 'raw REPL; CTRL-B to exit\r\n'
const SOFT_REBOOT = 'soft reboot\r\n'
const FRIENDLY_PROMPT = '>>> '
const PLAIN_CHUNK = 256
/** Extra Ctrl-Cs after the first one, and the gap between them (longer than one LVGL timer pass). */
const INTERRUPT_REPEATS = 3
const INTERRUPT_SPACING_MS = 40
const PLAIN_CHUNK_GAP_MS = 10

const decoder = new TextDecoder()

/** A command raised an exception on the board; `traceback` is what MicroPython printed to stderr. */
export class ReplError extends Error {
  readonly stdout: string
  readonly traceback: string

  constructor(traceback: string, stdout = '') {
    const lines = traceback.trim().split(/\r?\n/)
    super(lines[lines.length - 1] || 'MicroPython raised an exception')
    this.name = 'ReplError'
    this.stdout = stdout
    this.traceback = traceback
  }
}

export interface ReplOptions {
  clock?: Clock
  /** Try raw-paste mode first (default). `false` always uses the plain raw REPL. */
  useRawPaste?: boolean
  /** Default deadline for every wait on the board. Default 10 000 ms. */
  timeoutMs?: number
}

export interface ExecOptions {
  /** Deadline for the command's output. Default: the REPL's `timeoutMs`. */
  timeoutMs?: number
}

export interface ExecResult {
  stdout: string
  stderr: string
}

export interface EnterRawOptions {
  /** Soft-reset once in raw mode, mpremote style: a clean heap and no `main.py` run. */
  softReset?: boolean
  timeoutMs?: number
}

export class Repl {
  readonly session: SerialSession
  private readonly clock: Clock
  private readonly timeoutMs: number
  /** `undefined` until the first `exec()` tells us; then whether the board answered `R\x01`. */
  rawPasteSupported: boolean | undefined
  inRaw = false
  /** Bumped every time the board's namespace is wiped (soft reset), so callers can re-install helpers. */
  namespaceEpoch = 0

  /**
   * Reads that had to wait for the board so far (credits already queued do not count).
   * @returns One per round trip.
   */
  get roundTrips(): number {
    return this.session.waitCount
  }

  constructor(session: SerialSession, options: ReplOptions = {}) {
    this.session = session
    this.clock = options.clock ?? realClock
    this.timeoutMs = options.timeoutMs ?? 10000
    this.rawPasteSupported = options.useRawPaste === false ? false : undefined
  }

  /**
   * Forget what the REPL believes about the board's state. Call it after the board was reset behind the
   * REPL's back (a reset pulse, a power cycle): the next command enters the raw REPL again.
   */
  reset(): void {
    this.inRaw = false
    this.rawPasteSupported = undefined
    this.session.mode = 'output'
  }

  /** Interrupt whatever is running (`\r\x03\x03`, profile §8). */
  async interrupt(): Promise<void> {
    // Four Ctrl-Cs spread over ~120 ms: the boards hold interrupts off while an LVGL timer pass runs (up to
    // ~40 ms of flush or file reads, see spotpear_draw.guard_event_loop), so at least one lands in between,
    // where the program's own code is interruptible.
    await this.session.write('\r\x03')
    for (let i = 0; i < INTERRUPT_REPEATS; i++) {
      await sleep(this.clock, INTERRUPT_SPACING_MS)
      await this.session.write('\x03')
    }
  }

  /**
   * Interrupt the board and switch it to the raw REPL.
   * @param options Whether to soft-reset once there, and the deadline.
   */
  async enterRaw(options: EnterRawOptions = {}): Promise<void> {
    const timeoutMs = options.timeoutMs ?? this.timeoutMs
    // From here on, what the board sends is protocol (the interrupt's traceback, the banner, prompts) until
    // exitRaw(): the console shows none of it unless asked (SerialSession.mode, TODO 45).
    this.session.mode = 'protocol'
    await this.interrupt()
    this.session.discard()
    await this.session.write('\r\x01')
    await this.readUntil(RAW_BANNER, timeoutMs)
    this.inRaw = true
    if (options.softReset) await this.softReset(timeoutMs)
  }

  /**
   * Back to the friendly REPL (`\r\x02`), waiting briefly for its prompt.
   * @param timeoutMs How long to wait for `>>> ` before giving up quietly.
   */
  async exitRaw(timeoutMs = 2000): Promise<void> {
    await this.session.write('\r\x02')
    this.inRaw = false
    // The friendly banner and prompt are for the user; everything after them is the program's output.
    await this.session.readUntil(FRIENDLY_PROMPT, timeoutMs, 'output').catch(() => undefined)
    this.session.mode = 'output'
  }

  /**
   * Soft reset the board (`\x04`). In raw mode the board comes back in raw mode without running `main.py`;
   * in the friendly REPL it restarts normally and `main.py` runs.
   * @param timeoutMs Deadline for the `soft reboot` banner.
   */
  async softReset(timeoutMs = this.timeoutMs): Promise<void> {
    if (this.inRaw) {
      await this.readUntil('>', timeoutMs)
      await this.session.write('\x04')
      await this.readUntil(SOFT_REBOOT, timeoutMs)
      await this.readUntil(RAW_BANNER, timeoutMs)
    } else {
      await this.session.write('\r\x04')
      // The user sees the board restart; what follows is main.py's output.
      await this.session.readUntil(SOFT_REBOOT, timeoutMs, 'output')
    }
    this.namespaceEpoch++
  }

  /**
   * Run Python source on the board and collect its output.
   * @param code The source (any size; sent with flow control in raw-paste mode).
   * @param options Deadline.
   * @returns stdout and stderr; throws `ReplError` when the board printed a traceback.
   */
  async exec(code: string | Uint8Array, options: ExecOptions = {}): Promise<ExecResult> {
    const timeoutMs = options.timeoutMs ?? this.timeoutMs
    await this.execRawNoFollow(code, timeoutMs)
    const result = await this.follow(timeoutMs)
    if (result.stderr.length > 0) throw new ReplError(result.stderr, result.stdout)
    return result
  }

  /**
   * Send a command without waiting for its output.
   * @param code The source.
   * @param timeoutMs Deadline for the board's acknowledgements.
   */
  async execRawNoFollow(code: string | Uint8Array, timeoutMs = this.timeoutMs): Promise<void> {
    if (!this.inRaw) await this.enterRaw({ timeoutMs })
    const bytes = toBytes(code)
    // The prompt of the previous command (or of the banner) is still queued.
    await this.readUntil('>', timeoutMs)

    if (this.rawPasteSupported !== false) {
      await this.session.write('\x05A\x01')
      const reply = decoder.decode(await this.readExact(2, timeoutMs))
      if (reply === 'R\x01') {
        this.rawPasteSupported = true
        await this.rawPasteWrite(bytes, timeoutMs)
        return
      }
      this.rawPasteSupported = false
      if (reply === 'R\x00') {
        // The board understood the request but has no raw-paste; it prints the prompt again.
        await this.readUntil('>', timeoutMs)
      } else {
        // An older raw REPL: `\x01` reset it and it printed its banner again (its first two bytes were just read).
        await this.readUntil(`${RAW_BANNER.slice(2)}>`, timeoutMs)
      }
    }

    for (let i = 0; i < bytes.length; i += PLAIN_CHUNK) {
      await this.session.write(bytes.subarray(i, Math.min(i + PLAIN_CHUNK, bytes.length)))
      await sleep(this.clock, PLAIN_CHUNK_GAP_MS)
    }
    await this.session.write('\x04')
    const ok = decoder.decode(await this.readExact(2, timeoutMs))
    if (ok !== 'OK') throw new Error(`Could not execute the command (response: ${JSON.stringify(ok)})`)
  }

  /**
   * Collect the output of the command sent by `execRawNoFollow()`.
   * @param timeoutMs Deadline.
   * @returns stdout and stderr.
   */
  async follow(timeoutMs = this.timeoutMs): Promise<ExecResult> {
    const out = await this.readUntil('\x04', timeoutMs)
    const err = await this.readUntil('\x04', timeoutMs)
    return {
      stdout: decoder.decode(out.subarray(0, out.length - 1)),
      stderr: decoder.decode(err.subarray(0, err.length - 1)),
    }
  }

  private async rawPasteWrite(bytes: Uint8Array, timeoutMs: number): Promise<void> {
    const header = await this.readExact(2, timeoutMs)
    const window = header[0] | (header[1] << 8)
    let remain = window
    let i = 0
    while (i < bytes.length) {
      while (remain === 0 || this.session.available > 0) {
        const byte = (await this.readExact(1, timeoutMs))[0]
        if (byte === 0x01) {
          remain += window
        } else if (byte === 0x04) {
          // The board stopped reading early (a compile error): acknowledge and let follow() report it.
          await this.session.write('\x04')
          return
        } else {
          throw new Error(`Unexpected byte 0x${byte.toString(16)} from the board during raw paste`)
        }
      }
      const chunk = bytes.subarray(i, Math.min(i + remain, bytes.length))
      await this.session.write(chunk)
      remain -= chunk.length
      i += chunk.length
    }
    await this.session.write('\x04')
    await this.readUntil('\x04', timeoutMs)
  }

  private readUntil(marker: string, timeoutMs: number): Promise<Uint8Array> {
    return this.session.readUntil(marker, timeoutMs)
  }

  private readExact(n: number, timeoutMs: number): Promise<Uint8Array> {
    return this.session.readExact(n, timeoutMs)
  }
}
