/*
 * The board API and the live peripheral probe (docs/design-packs-and-capabilities.md sections 3 and 5):
 * `spotpear_board.api()` returns the frozen `api.json` of the running firmware, `spotpear_board.probe(request)`
 * scans the buses a request names. Both are one `exec()` on the raw REPL and one JSON line back.
 */
import { pyStr } from './py'
import { type Repl, ReplError } from './repl'

/** What `boardApi()` found. */
export interface BoardApiResult {
  /** The parsed `api.json`, or null when the firmware has no `spotpear_board.api()`. */
  api: Record<string, unknown> | null
  /** `missing`: no `spotpear_board` module or no `api()` in it; `invalid`: it printed something that is not JSON. */
  reason: 'ok' | 'missing' | 'invalid'
  /** The error text when `reason` is not `ok`. */
  error: string | null
}

/** One I2C bus the probe should scan: `machine.I2C(bus, sda, scl, freq)` (default pins when sda/scl are absent). */
export interface ProbeI2cRequest {
  bus: number
  sda?: number
  scl?: number
  freq?: number
  soft?: boolean
  /** Id registers to read for the addresses the scan finds. */
  ids: { addr: number; reg: number; len: number }[]
}

/** The request `spotpear_board.probe()` takes. */
export interface ProbeRequest {
  i2c?: ProbeI2cRequest[]
  onewire?: { pin: number }[]
  sd?: boolean | Record<string, unknown>
}

/** What `spotpear_board.probe()` answers (see board-firmware/README.md). */
export interface ProbeResult {
  i2c?: {
    bus: number
    addrs: number[]
    ids: { addr: number; reg: number | null; value: number[] | null; error?: string }[]
    error: string | null
  }[]
  onewire?: { pin: number; roms: string[]; error: string | null }[]
  sd?: { present: boolean; size?: number; blockSize?: number; error?: string }
  error?: string
  ms: number
}

/** A pack peripheral as the request builder needs it (the `peripherals` entries of a pack.json). */
export interface ProbePeripheral {
  bus: 'i2c' | 'onewire' | 'gpio' | 'spi' | 'uart'
  addresses?: (number | string)[]
  idRegister?: { reg: number | string; len: number }
}

/** The bus map of a board manifest (`manifest.buses`). */
export interface ProbeBuses {
  i2c?: { bus: number; sda?: number; scl?: number; freq?: number; soft?: boolean }[]
  onewire?: { pins: number[] }
}

// `api_lines()` (API 1.1) hands the frozen JSON over as string pieces of at most 120 characters and
// allocates nothing, so it works while a program holds the heap; `api()` (API 1.0) builds the whole
// 6 KB text and fails with MemoryError on a busy board.
const API_LINES_PROGRAM = 'import spotpear_board\r\nfor _dl_l in spotpear_board.api_lines(): print(_dl_l)\r\n'
const API_PROGRAM = 'import spotpear_board\r\nprint(spotpear_board.api())\r\n'

/**
 * The pieces printed one per line, joined back; only line ends are dropped (a piece may end in a space).
 * @param stdout What the board printed.
 * @returns The joined text.
 */
const joinLines = (stdout: string): string => stdout.replace(/\r?\n/g, '')

const lastLine = (stdout: string): string => stdout.trim().split(/\r?\n/).pop() ?? ''

const toInt = (value: number | string): number => (typeof value === 'number' ? value : parseInt(value, 16))

/**
 * Fetch the frozen `api.json` of the running firmware.
 * @param repl A REPL (entered into raw mode on demand).
 * @returns The API, or why there is none. Transport errors are thrown.
 */
export async function boardApi(repl: Repl): Promise<BoardApiResult> {
  let text: string
  try {
    text = joinLines((await repl.exec(API_LINES_PROGRAM)).stdout)
  } catch (error) {
    if (!(error instanceof ReplError)) throw error
    if (!error.message.includes('api_lines')) return { api: null, reason: 'missing', error: error.message }
    // An API 1.0 board has api() but not api_lines(): read the one-line form.
    try {
      text = lastLine((await repl.exec(API_PROGRAM)).stdout)
    } catch (fallbackError) {
      if (fallbackError instanceof ReplError) return { api: null, reason: 'missing', error: fallbackError.message }
      throw fallbackError
    }
  }
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { api: parsed as Record<string, unknown>, reason: 'ok', error: null }
    }
    return { api: null, reason: 'invalid', error: 'spotpear_board.api() did not return an object' }
  } catch (error) {
    return { api: null, reason: 'invalid', error: (error as Error).message }
  }
}

/**
 * Build the probe request for a set of pack peripherals on a board: every I2C bus of the board is scanned with
 * the id registers of every I2C peripheral at each of its addresses; every OneWire pin of the board is searched
 * when a OneWire peripheral is present. GPIO / SPI / UART peripherals cannot be probed and add nothing.
 * @param peripherals The `peripherals` entries of the registered packs.
 * @param buses The board manifest's `buses`.
 * @returns The request, or null when nothing can be probed.
 */
export function buildProbeRequest(
  peripherals: ProbePeripheral[],
  buses: ProbeBuses | null | undefined,
): ProbeRequest | null {
  const request: ProbeRequest = {}
  const i2c = peripherals.filter((p) => p.bus === 'i2c')
  if (i2c.length > 0) {
    const ids = new Map<string, { addr: number; reg: number; len: number }>()
    for (const peripheral of i2c) {
      if (!peripheral.idRegister) continue
      const reg = toInt(peripheral.idRegister.reg)
      for (const address of peripheral.addresses ?? []) {
        const addr = toInt(address)
        ids.set(`${addr}:${reg}`, { addr, reg, len: peripheral.idRegister.len })
      }
    }
    const busList = buses?.i2c && buses.i2c.length > 0 ? buses.i2c : [{ bus: 0 }]
    request.i2c = busList.map((bus) => {
      const entry: ProbeI2cRequest = { bus: bus.bus, ids: [...ids.values()] }
      if (bus.sda !== undefined) entry.sda = bus.sda
      if (bus.scl !== undefined) entry.scl = bus.scl
      if (bus.freq !== undefined) entry.freq = bus.freq
      if (bus.soft) entry.soft = true
      return entry
    })
  }
  const onewirePins = buses?.onewire?.pins ?? []
  if (peripherals.some((p) => p.bus === 'onewire') && onewirePins.length > 0) {
    request.onewire = onewirePins.map((pin) => ({ pin }))
  }
  return request.i2c || request.onewire ? request : null
}

/**
 * Run `spotpear_board.probe(request)` on the board.
 * @param repl A REPL (entered into raw mode on demand).
 * @param request What to scan.
 * @param options Scan options.
 * @param options.timeoutMs Deadline for the scan (default: the REPL's).
 * @returns The parsed result. A firmware without `probe()` raises a `ReplError`.
 */
export async function probePeripherals(
  repl: Repl,
  request: ProbeRequest,
  options: { timeoutMs?: number } = {},
): Promise<ProbeResult> {
  const program = `import spotpear_board\r\nprint(spotpear_board.probe(${pyStr(JSON.stringify(request))}))\r\n`
  const { stdout } = await repl.exec(program, { timeoutMs: options.timeoutMs })
  const parsed: unknown = JSON.parse(lastLine(stdout))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('spotpear_board.probe() did not return an object')
  }
  return parsed as ProbeResult
}
