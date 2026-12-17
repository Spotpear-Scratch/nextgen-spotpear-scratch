/**
 * The MicroPython versions with an mpy-cross build in this package.
 *   - `1.18`: micro:bit V2 (MicroPython for micro:bit v2.1.2), `.mpy` version 5
 *   - `1.24`: SpotPear ESP32 boards on older firmware (lv_micropython, MicroPython 1.24.1), `.mpy` version 6.3
 *   - `1.29`: SpotPear ESP32 boards (MicroPython 1.29.0), `.mpy` version 6.3
 *
 * 1.24 and 1.29 write the same `.mpy` version, so the version a board loads does not tell them apart; pick the
 * build by the board's MicroPython version (`sys.implementation.version`).
 */
export type MicroPythonVersion = '1.18' | '1.24' | '1.29'

/** Native code architectures (mpy-cross `-march`). `rv32imc` and `armv6m` need MicroPython 1.24 or later. */
export type NativeArch =
  | 'x86'
  | 'x64'
  | 'armv6'
  | 'armv6m'
  | 'armv7m'
  | 'armv7em'
  | 'armv7emsp'
  | 'armv7emdp'
  | 'xtensa'
  | 'xtensawin'
  | 'rv32imc'

/** The code emitter used for functions without a `@micropython.native`/`@micropython.viper` decorator. */
export type Emitter = 'bytecode' | 'native' | 'viper'

export interface CompileOptions {
  /** Which mpy-cross to run: the MicroPython version of the board the `.mpy` file is for. */
  micropython: MicroPythonVersion
  /** Source file name stored in the `.mpy` file and shown in error messages; default `main.py`. */
  file?: string
  /** Architecture for native code; needed for `native`/`viper` emitters and decorators. */
  march?: NativeArch
  /** Default emitter (mpy-cross `-X emit=`); default `bytecode`. */
  emit?: Emitter
  /** Optimisation level 0–3 (mpy-cross `-O`); default 0. */
  optimize?: 0 | 1 | 2 | 3
}

export interface CompileResult {
  /** The `.mpy` file. */
  mpy: Uint8Array
  /** What mpy-cross printed (normally nothing). */
  stderr: string
}
