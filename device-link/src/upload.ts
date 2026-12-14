/*
 * Program upload: the whole file goes to the board through flow-controlled raw-paste transfers (not one
 * REPL line per round trip), lands under a temporary name, is renamed into place and the board is soft-reset
 * from the friendly REPL so the new program starts.
 */
import { type Clock, realClock } from './clock'
import { Files } from './files'
import type { Repl } from './repl'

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

export interface UploadOptions {
  /** Destination file. Default `main.py`. */
  name?: string
  /** Called after every chunk with bytes written so far. */
  onProgress?: (written: number, total: number) => void
  abortSignal?: AbortSignal
  /** Called as each stage starts: `send` once the board's program stopped, `check`, `restart`. */
  onStage?: (stage: UploadStage) => void
  /** Bytes per raw-paste transfer. Default 4096. */
  chunkSize?: number
  /** Deadline for each wait on the board. Default: the REPL's. */
  timeoutMs?: number
  /** How long to wait for the `soft reboot` banner after the restart. Default 5000 ms. */
  restartTimeoutMs?: number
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
