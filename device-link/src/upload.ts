/*
 * Program upload: the whole file goes to the board through flow-controlled raw-paste transfers (not one
 * REPL line per round trip), lands under a temporary name, is renamed into place and the board is soft-reset
 * from the friendly REPL so the new program starts.
 *
 * A board with a flat filesystem (the BBC micro:bit: no `os.rename`, no folders, about 30 KB) has no temporary
 * name to use: the file is written in place, in small pieces, and a file that is not the whole program is
 * removed so that it never starts.
 */
import { type Clock, realClock } from './clock'
import { Files } from './files'
import { type Repl, ReplError } from './repl'

/** The stages of an upload after the board's program stopped (docs/design-connect-flow.md decision 28). */
export type UploadStage = 'send' | 'check' | 'restart'

/** The file on the board is not the size that was sent (decision 30); the previous program stays. */
export class UploadCheckError extends Error {
  readonly path: string
  readonly sent: number
  readonly found: number
  constructor(path: string, sent: number, found: number) {
    super(`${path} on the board has ${found} bytes, ${sent} were sent`)
    this.name = 'UploadCheckError'
    this.path = path
    this.sent = sent
    this.found = found
  }
}

/** The program does not fit on the board's filesystem (a micro:bit holds about 30 KB); the board has no program now. */
export class ProgramTooLargeError extends Error {
  readonly path: string
  readonly bytes: number
  constructor(path: string, bytes: number) {
    super(`${path} (${bytes} bytes) does not fit on the board`)
    this.name = 'ProgramTooLargeError'
    this.path = path
    this.bytes = bytes
  }
}

/** Bytes per transfer on a flat filesystem: each piece is compiled on the board, and a micro:bit V1 has a few KB of heap. */
const FLAT_CHUNK = 256

export interface UploadOptions {
  /** Destination file. Default `main.py`. */
  name?: string
  /**
   * `flat`: the board's filesystem has no rename and no folders (the micro:bit). The program is written in
   * place; when the upload fails or is aborted the previous program is gone and the board is left with none.
   */
  filesystem?: 'flat'
  /** Called after every chunk with bytes written so far. */
  onProgress?: (written: number, total: number) => void
  abortSignal?: AbortSignal
  /** Called as each stage starts: `send` once the board's program stopped, `check`, `restart`. */
  onStage?: (stage: UploadStage) => void
  /** Bytes per raw-paste transfer. Default 4096 (256 on a flat filesystem). */
  chunkSize?: number
  /** Deadline for each wait on the board. Default: the REPL's. */
  timeoutMs?: number
  /** How long to wait for the `soft reboot` banner after the restart. Default 5000 ms. */
  restartTimeoutMs?: number
  /**
   * Called once the whole program is on the board and checked, before the restart, with the raw REPL entered:
   * for what the new program must find in place when it starts (a board setting stored on the board). Not called
   * when the upload was aborted or failed.
   */
  beforeRestart?: () => Promise<void>
  clock?: Clock
}

export interface UploadResult {
  /** Bytes that reached the board (the full size unless aborted). */
  bytes: number
  /** Round trips spent, from entering the raw REPL to the restart. */
  roundTrips: number
  /** Elapsed time on the clock. */
  durationMs: number
  aborted: boolean
}

/**
 * Upload a program and restart the board with it.
 * @param repl The REPL of the board.
 * @param source The program text or bytes.
 * @param options Destination, progress, abort.
 * @returns What happened; resolves once the board has restarted.
 */
export async function uploadProgram(
  repl: Repl,
  source: string | Uint8Array,
  options: UploadOptions = {},
): Promise<UploadResult> {
  const clock = options.clock ?? realClock
  const name = options.name ?? 'main.py'
  const temp = `${name}.tmp`
  const started = clock.now()
  const startRoundTrips = repl.roundTrips
  const bytes = typeof source === 'string' ? new TextEncoder().encode(source) : source
  if (options.filesystem === 'flat') return uploadInPlace(repl, name, bytes, options, clock)

  // Raw REPL with a soft reset: a clean heap for the transfer and no main.py started underneath us.
  await repl.enterRaw({ softReset: true, timeoutMs: options.timeoutMs })
  options.onStage?.('send')
  const files = new Files(repl)
  const written = await files.write(temp, bytes, {
    onProgress: options.onProgress,
    abortSignal: options.abortSignal,
    chunkSize: options.chunkSize,
    timeoutMs: options.timeoutMs,
  })
  const aborted = written < bytes.length
  if (aborted) {
    await files.remove(temp)
  } else {
    // One stat: the file on the board must be what was sent before it replaces the program.
    options.onStage?.('check')
    const found = (await files.stat(temp)).size
    if (found !== bytes.length) {
      await files.remove(temp)
      await repl.exitRaw()
      await repl.softReset(options.restartTimeoutMs ?? 5000)
      throw new UploadCheckError(name, bytes.length, found)
    }
    options.onStage?.('restart')
    await files.rename(temp, name)
    await options.beforeRestart?.()
  }

  // Back to the friendly REPL and restart so the (new) main.py runs.
  await repl.exitRaw()
  await repl.softReset(options.restartTimeoutMs ?? 5000)

  return {
    bytes: written,
    roundTrips: repl.roundTrips - startRoundTrips,
    durationMs: clock.now() - started,
    aborted,
  }
}

/** What `writeInPlace` takes: the write's progress, abort, piece size and deadline, and the check's start. */
export interface WriteInPlaceOptions {
  onProgress?: (written: number, total: number) => void
  abortSignal?: AbortSignal
  /** Bytes per transfer. Default 256: each piece is compiled on the board. */
  chunkSize?: number
  timeoutMs?: number
  /** Called once every byte was sent, before the file's size is checked. */
  onCheck?: () => void
}

/**
 * Write one file of a flat filesystem in place, in small pieces, and check its size. A file that is not whole
 * (aborted, no room left, short) is removed, so nothing imports or runs half of it. The raw REPL must be entered.
 * @param files The board's files, made with `flat: true`.
 * @param name The file, at the top level (`main.py`, `pybit.py`).
 * @param bytes Its contents.
 * @param options Progress, abort, piece size.
 * @returns The bytes written (fewer than all when aborted, the file then removed).
 * @throws {ProgramTooLargeError} The file does not fit; it was removed.
 * @throws {UploadCheckError} The board holds another size than was sent; it was removed.
 * @throws {ReplError} The board raised another exception while writing; the file was removed.
 */
export async function writeInPlace(
  files: Files,
  name: string,
  bytes: Uint8Array,
  options: WriteInPlaceOptions = {},
): Promise<number> {
  let written = 0
  let failure: Error | null = null
  try {
    written = await files.write(name, bytes, {
      onProgress: options.onProgress,
      abortSignal: options.abortSignal,
      chunkSize: options.chunkSize ?? FLAT_CHUNK,
      timeoutMs: options.timeoutMs,
    })
  } catch (error) {
    // The board answered with an exception (no room left): it can still be tidied up. Anything else is a board
    // that stopped answering, which the caller's recovery deals with.
    if (!(error instanceof ReplError)) throw error
    failure = /ENOSPC|Errno 28/.test(error.traceback) ? new ProgramTooLargeError(name, bytes.length) : error
  }
  const aborted = failure === null && written < bytes.length
  if (failure === null && !aborted) {
    options.onCheck?.()
    const found = (await files.stat(name)).size
    if (found !== bytes.length) failure = new UploadCheckError(name, bytes.length, found)
  }
  if (failure !== null || aborted) await files.remove(name).catch(() => undefined)
  if (failure !== null) throw failure
  return written
}

/**
 * The upload for a flat filesystem: written straight into `name`.
 * @param repl The REPL of the board.
 * @param name Destination file.
 * @param bytes The program.
 * @param options Progress, abort.
 * @param clock The clock the duration is measured on.
 * @returns What happened; resolves once the board has restarted.
 */
async function uploadInPlace(
  repl: Repl,
  name: string,
  bytes: Uint8Array,
  options: UploadOptions,
  clock: Clock,
): Promise<UploadResult> {
  const started = clock.now()
  const startRoundTrips = repl.roundTrips
  await repl.enterRaw({ softReset: true, timeoutMs: options.timeoutMs })
  options.onStage?.('send')
  const files = new Files(repl, { flat: true })
  let written = 0
  let failure: Error | null = null
  try {
    written = await writeInPlace(files, name, bytes, {
      onProgress: options.onProgress,
      abortSignal: options.abortSignal,
      chunkSize: options.chunkSize,
      timeoutMs: options.timeoutMs,
      onCheck: () => options.onStage?.('check'),
    })
  } catch (error) {
    // The file was removed: there is no previous program to fall back to, and half a program must not start.
    if (!(error instanceof ReplError || error instanceof ProgramTooLargeError || error instanceof UploadCheckError)) {
      throw error
    }
    failure = error
  }
  const aborted = failure === null && written < bytes.length
  if (failure === null && !aborted) {
    options.onStage?.('restart')
    await options.beforeRestart?.()
  }
  await repl.exitRaw()
  await repl.softReset(options.restartTimeoutMs ?? 5000)
  if (failure !== null) throw failure
  return {
    bytes: written,
    roundTrips: repl.roundTrips - startRoundTrips,
    durationMs: clock.now() - started,
    aborted,
  }
}
