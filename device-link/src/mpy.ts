/*
 * Which compiled modules (`.mpy` files) a board's MicroPython loads. A firmware built to load them says so in
 * `sys.implementation`: `_mpy` from MicroPython 1.19, `mpy` in 1.18 (the micro:bit's). A firmware that cannot
 * load them (the official micro:bit firmware) has neither.
 *
 * The value packs the header of the `.mpy` files the board takes: the version in bits 0-7, then the third header
 * byte: in version 5 the feature flags (bits 8-9), in version 6 the sub-version (bits 8-9, checked for native code
 * only), and in both the native code architecture (bits 10-15, `MP_NATIVE_ARCH_*`).
 *
 * The `.mpy` format does not tell the MicroPython version: MicroPython 1.24 and 1.29 both load version 6.3, say,
 * so the same exchange also asks for `sys.implementation.version`, for an editor that compiles with the `mpy-cross`
 * of the board's own MicroPython.
 */
import type { Repl } from './repl'

/** `MP_NATIVE_ARCH_*` by number, as mpy-cross's `-march` names them; index 0 is no native code. */
export const MPY_ARCHS: readonly (string | null)[] = [
  null,
  'x86',
  'x64',
  'armv6',
  'armv6m',
  'armv7m',
  'armv7em',
  'armv7emsp',
  'armv7emdp',
  'xtensa',
  'xtensawin',
  'rv32imc',
]

export interface MpyFormat {
  /** The `.mpy` version the board loads: 5 (MicroPython 1.12 to 1.18) or 6 (1.19 and later). */
  version: number
  /** Bits 0-1 of the third header byte: the feature flags in version 5, the sub-version in version 6. */
  feature: number
  /** The native code architecture (`MP_NATIVE_ARCH_*`), 0 when the firmware runs no native code. */
  arch: number
  /** The architecture's `-march` name; null for none, or a number this list does not know. */
  archName: string | null
  /** The value as the board reported it. */
  value: number
  /**
   * The board's MicroPython version (`sys.implementation.version`: major, minor, micro), e.g. `[1, 29, 0]`; null
   * when it is not known.
   */
  micropython: readonly [number, number, number] | null
}

/**
 * Prints the value, or `None` when the firmware cannot load `.mpy` files, then `sys.implementation.version`: a
 * tuple such as `(1, 18, 0)`, or `(1, 29, 0, '')` from MicroPython 1.22 on.
 */
export const MPY_FORMAT_PROGRAM =
  "import sys\r\nprint(getattr(sys.implementation,'_mpy',getattr(sys.implementation,'mpy',None)))\r\n" +
  "print(getattr(sys.implementation,'version',None))\r\n"

/**
 * Unpack a `sys.implementation._mpy` value.
 * @param value The value, or null when the board has none.
 * @param micropython The board's MicroPython version (major, minor, micro), if known.
 * @returns The format, or null for none.
 */
export function parseMpyFormat(
  value: number | null,
  micropython: readonly [number, number, number] | null = null,
): MpyFormat | null {
  if (value === null || !Number.isInteger(value) || value <= 0) return null
  const arch = (value >> 10) & 0x3f
  return {
    version: value & 0xff,
    feature: (value >> 8) & 3,
    arch,
    archName: MPY_ARCHS[arch] ?? null,
    value,
    micropython,
  }
}

/**
 * Read a printed `sys.implementation.version`.
 * @param line What `print()` wrote, e.g. `(1, 29, 0, '')`.
 * @returns Major, minor and micro; null when the line is not such a tuple.
 */
export function parseMicroPythonVersion(line: string): [number, number, number] | null {
  const match = /^\((\d+), ?(\d+), ?(\d+)\b/.exec(line.trim())
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

/**
 * Ask the board which `.mpy` files it loads, and its MicroPython version, in one exchange.
 * @param repl The board's REPL.
 * @param options What to wait for.
 * @param options.timeoutMs The deadline of the exchange (default: the REPL's).
 * @returns The format, or null when the firmware cannot load `.mpy` files.
 */
export async function readMpyFormat(repl: Repl, options: { timeoutMs?: number } = {}): Promise<MpyFormat | null> {
  const { stdout } = await repl.exec(MPY_FORMAT_PROGRAM, { timeoutMs: options.timeoutMs })
  // The last two lines: the `.mpy` value, then the version.
  const lines = stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
  const value = lines[lines.length - 2] ?? ''
  const micropython = parseMicroPythonVersion(lines[lines.length - 1] ?? '')
  return parseMpyFormat(/^\d+$/.test(value) ? Number(value) : null, micropython)
}
