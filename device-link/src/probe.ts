/*
 * Board identification: `spotpear_board.info()` (JSON) when the firmware has it, else `os.uname()`.
 */
import { type Repl, ReplError } from './repl'

export interface BoardInfo {
  /** Board name without the version suffix, e.g. `Spotpear C3-1.44 MiniTV`. */
  board: string
  /** The full `os.uname().machine` string, the banner the GUI shows. */
  machine: string
  /** MicroPython release, e.g. `1.24.1`. */
  version: string
  /** SpotPear firmware version (the `(version X)` suffix of the machine string, or `info()`'s field). */
  firmwareVersion: string | null
  /** The image's MicroPython build date (YYYY-MM-DD, from `info()` or `os.uname().version`), for the connect policy. */
  built: string | null
  /** Feature names reported by `spotpear_board.info()`; empty for the uname fallback. */
  features: string[]
  /** Where the information came from. */
  source: 'spotpear_board' | 'uname'
  /** The decoded `info()` object or the parsed uname fields. */
  raw: Record<string, unknown>
}

// `spotpear_board.info()` returns one JSON line (a `str`), like `api()`; wrapping it in `json.dumps` would
// double-encode it. `_dl_r` keeps a dict-returning build working too.
const INFO_PROGRAM =
  'import json,spotpear_board\r\n_dl_r=spotpear_board.info()\r\nprint(_dl_r if isinstance(_dl_r,str) else json.dumps(_dl_r))\r\n'
const UNAME_PROGRAM = 'import os\r\nprint(os.uname())\r\n'

/**
 * Pull the `(version X)` suffix out of a machine string.
 * @param machine e.g. `Spotpear C3-1.44 MiniTV (version 51c793e3bd)`.
 * @returns The version, or null when there is none.
 */
export function parseMachineVersion(machine: string): string | null {
  const match = /\(version ([^)]+)\)/.exec(machine)
  return match ? match[1].trim() : null
}

/**
 * Parse the printed form of `os.uname()`:
 * `(sysname='esp32', nodename='esp32', release='1.24.1', version='v1.24.1 on 2024-11-29', machine='...')`.
 * @param text The printed tuple.
 * @returns The fields.
 */
/**
 * The build date of a MicroPython `os.uname().version` string (`v1.24.1 on 2024-11-29`).
 * @param version The version string.
 * @returns YYYY-MM-DD, or null when the string carries none.
 */
export function parseBuildDate(version: string | null | undefined): string | null {
  const match = /\bon (20\d\d-\d\d-\d\d)\b/.exec(version ?? '')
  return match ? match[1] : null
}

export function parseUname(text: string): Record<string, string> {
  const fields: Record<string, string> = {}
  const re = /(\w+)='((?:[^'\\]|\\.)*)'/g
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    fields[match[1]] = match[2].replace(/\\(.)/g, '$1')
  }
  return fields
}

const str = (value: unknown): string | null =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : null

/**
 * Build a `BoardInfo` from a decoded `spotpear_board.info()` object.
 * @param info The decoded JSON.
 * @returns Normalised board info.
 */
export function boardInfoFromInfo(info: Record<string, unknown>): BoardInfo {
  const machine = str(info.machine) ?? str(info.board) ?? 'SpotPear'
  const features = Array.isArray(info.features) ? info.features.map(String) : []
  return {
    board: str(info.board) ?? machine.replace(/\s*\(version [^)]+\)\s*$/, ''),
    machine,
    version: str(info.version) ?? str(info.micropython) ?? '',
    firmwareVersion:
      str(info.firmwareVersion) ?? str(info.firmware_version) ?? str(info.firmware) ?? parseMachineVersion(machine),
    built: str(info.built) ?? null,
    features,
    source: 'spotpear_board',
    raw: info,
  }
}

/**
 * Build a `BoardInfo` from `os.uname()` fields.
 * @param fields The parsed fields.
 * @returns Normalised board info.
 */
export function boardInfoFromUname(fields: Partial<Record<string, string>>): BoardInfo {
  const machine = fields.machine ?? ''
  return {
    board: machine.replace(/\s*\(version [^)]+\)\s*$/, ''),
    machine,
    version: fields.release ?? fields.version ?? '',
    firmwareVersion: parseMachineVersion(machine),
    built: parseBuildDate(fields.version),
    features: [],
    source: 'uname',
    raw: fields,
  }
}

/**
 * Identify the board behind a raw REPL.
 * @param repl A REPL (entered into raw mode on demand).
 * @param timeoutMs Deadline for the exchange (default: the REPL's).
 * @returns The board info.
 */
async function unameVersion(repl: Repl, timeoutMs?: number): Promise<string | null> {
  try {
    const { stdout } = await repl.exec(UNAME_PROGRAM, { timeoutMs })
    const fields = parseUname(stdout)
    return Object.hasOwn(fields, 'version') ? fields.version : null
  } catch {
    return null
  }
}

export interface ProbeOptions {
  /**
   * Deadline for each exchange with the board (default: the REPL's). At connect time the editor passes a short
   * one: a MicroPython REPL answers within a fraction of a second, so a board still printing something else
   * after a couple of seconds (a vendor firmware's log, a boot loop) is not one, and the user should be offered
   * a reflash instead of a long wait.
   */
  timeoutMs?: number
}

export async function probe(repl: Repl, options: ProbeOptions = {}): Promise<BoardInfo> {
  const timeoutMs = options.timeoutMs
  try {
    const { stdout } = await repl.exec(INFO_PROGRAM, { timeoutMs })
    const line = stdout.trim().split(/\r?\n/).pop() ?? ''
    let parsed: unknown = JSON.parse(line)
    // A doubly encoded answer (a JSON string holding JSON) still identifies the board.
    if (typeof parsed === 'string') parsed = JSON.parse(parsed)
    if (parsed && typeof parsed === 'object') {
      const info = boardInfoFromInfo(parsed as Record<string, unknown>)
      // Images before API 1.5.1 do not report their build date: os.uname().version carries it.
      info.built ??= parseBuildDate(await unameVersion(repl, timeoutMs))
      return info
    }
    throw new Error('spotpear_board.info() did not return an object')
  } catch (error) {
    if (!(error instanceof ReplError) && !(error instanceof SyntaxError)) throw error
  }
  const { stdout } = await repl.exec(UNAME_PROGRAM, { timeoutMs })
  const fields = parseUname(stdout)
  if (!fields.machine) throw new Error(`Could not identify the board from ${JSON.stringify(stdout.trim())}`)
  return boardInfoFromUname(fields)
}
