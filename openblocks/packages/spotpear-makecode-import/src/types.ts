import type { BlockPack, BoardBlocks, TextPack } from '@spotpear/boards'
import type * as TS from 'typescript'

/** The TypeScript compiler module (`import * as ts from 'typescript'`). */
export type TypeScriptModule = typeof TS

/** An extension's files by path relative to its root (`pxt.json`, `main.ts`, `_locales/zh-cn/x-strings.json`). */
export type ExtensionFiles = Record<string, string>

/** The parts of an extension's `pxt.json` the importer reads. */
export interface PxtJson {
  name: string
  version?: string
  description?: string
  license?: string
  files: string[]
  testFiles?: string[]
  dependencies?: Record<string, string>
  /** The C++ build's settings: `config` sets CODAL's (`microbit-dal.bluetooth.open`), read for the board settings. */
  yotta?: { config?: unknown }
}

/** Where an imported extension came from, recorded in the report. */
export interface ExtensionSource {
  url: string
  owner?: string
  repo?: string
  ref?: string
}

/**
 * How far an import from GitHub has got. `fetch`: the files of one repository, `done` of `total` (`total` is 0
 * until pxt.json is read and the files it lists are known; `name` and `version` are pxt.json's). `translate`: the
 * fetched TypeScript of one repository is being translated. `dependency` marks a repository the extension depends on.
 */
export type ImportProgress =
  | {
      stage: 'fetch'
      /** `owner/repo` */
      repo: string
      /** Branch, tag or commit; null for the default branch. */
      ref: string | null
      done: number
      total: number
      /** The file just fetched. */
      path?: string
      name?: string
      version?: string
      dependency?: boolean
    }
  | { stage: 'translate'; repo: string; ref: string | null; dependency?: boolean }

export interface ImportOptions {
  /** The TypeScript compiler; loaded with `import('typescript')` when not given. */
  typescript?: TypeScriptModule
  /** Where the files came from (shown in the report and the driver's header). */
  source?: ExtensionSource
  /** Dependencies imported as draft packs of their own (fetchWithDependencies), whose functions the driver calls. */
  dependencies?: DependencyPack[]
  /** Why a GitHub dependency was not imported (it failed, or a limit was reached), by its name in pxt.json. */
  dependencyNotes?: Record<string, string>
}

/** A dependency imported as a draft pack of its own. */
export interface DependencyPack {
  /** Its name in pxt.json. */
  name: string
  /** The namespace its blocks are in (`kitronik_RTC`): the calls into it go to its driver. */
  namespace: string
  /** Its driver's module (`mc_kitronik_rtc`). */
  module: string
  /** Its pack's id. */
  pack: string
}

/** A dependency named in `pxt.json`. */
export interface ExtensionDependency {
  name: string
  spec: string
  /**
   * `core`: part of MakeCode itself; `mapped`: an extension the importer translates to MicroPython's own module
   * (neopixel); `github`: another extension on GitHub; `other`: a file or workspace path.
   */
  kind: 'core' | 'mapped' | 'github' | 'other'
  /**
   * What became of it: `core` and `mapped` need nothing; `imported` is a draft pack of its own (`pack`); `not
   * imported` says why in `note`.
   */
  status?: 'core' | 'mapped' | 'imported' | 'not imported'
  /** What it maps to, or why it was not imported. */
  note?: string
  /** The draft pack it became. */
  pack?: string
}

/** Something a person has to translate by hand; the driver raises NotImplementedError there. */
export interface FlaggedItem {
  /** The function (`pybit.irCallBack`) or `<namespace> (module level)`. */
  name: string
  reason: string
  /** `main.ts:694` */
  where: string
  /** The first line of the code that was not translated. */
  code: string
}

/** A function MakeCode binds to C++ (`//% shim=ns::fn`); here it calls a native module that is not built yet. */
export interface NativeFunction {
  name: string
  shim: string
  /** The native module function the driver calls (`pybit_infrared.ir_code`). */
  module: string
  /** The Python module (`pybit_infrared`). */
  pyModule: string
  /** The function's name in it (`ir_code`), as `@spotpear/native-build` names the C++ function. */
  pyFunction: string
  /** The C++ function (`irCode`). */
  cpp: string
}

/** One native module the driver imports: what `@spotpear/native-build` builds from the extension's C++. */
export interface NativeModule {
  module: string
  /** The functions the driver calls in it. */
  functions: string[]
  /** The opcodes of the blocks that reach it: they do not work without it. */
  blocks: string[]
}

/** A function that takes a handler: MakeCode shows it as an event block, here a hat when it can be one. */
export interface EventFunction {
  name: string
  block: string
  /** The hat's opcode, or null when the function did not become a hat. */
  hat: string | null
  /** Why it is not a hat. */
  reason: string | null
  /** What MakeCode hands the handler (`receivedNumber`): the hat does not pass these on. */
  values: string[]
}

export interface CheckResult {
  ok: boolean
  errors: string[]
}

export interface ImportReport {
  extension: { name: string; version: string; description: string; license: string }
  /** The namespace whose blocks became the pack, and the driver's module. */
  namespace: string
  module: string
  source: ExtensionSource | null
  /** Functions translated with nothing left to do by hand. */
  translated: string[]
  flagged: FlaggedItem[]
  native: NativeFunction[]
  /** The native modules the driver imports, one per C++ namespace it calls. */
  nativeModules: NativeModule[]
  /** The blocks that reach C++ (opcodes): they need the native modules on the board. */
  nativeBlocks: string[]
  /** C++ files of the extension (.cpp, .c, .h), built into the native modules by `@spotpear/native-build`. */
  cppFiles: string[]
  /** Functions that take a handler: MakeCode shows them as event blocks; most become hats. */
  events: EventFunction[]
  dependencies: ExtensionDependency[]
  /** Blocks left out of the pack, with the validator's reason. */
  droppedBlocks: { opcode: string; reason: string }[]
  warnings: string[]
  blockCount: number
  menuCount: number
  languages: string[]
  /** The other boards the pack works on, with their own driver: the SpotPear ESP32 boards. */
  targets: TargetReport[]
  /** The board settings the pack asks for (`pack.targets.<board>.settings`), from pxt.json's `yotta.config`. */
  settings: { board: string; values: Record<string, string> }[]
  checks: { pack: CheckResult; blocks: CheckResult }
}

/** One target of the pack (`pack.targets`): its boards, its driver and what does not work there. */
export interface TargetReport {
  /** `esp32` */
  name: string
  boards: string[]
  /** The driver's file, relative to pack.json. */
  driver: string
  /** Blocks that do not work on these boards, with why. */
  unavailable: { opcode: string; reason: string }[]
  /** Driver functions that do not work on these boards, with why. */
  flagged: FlaggedItem[]
}

export interface ImportResult {
  pack: BlockPack
  blocks: BoardBlocks
  /** The MicroPython driver (`pack.driver` names its file). */
  driver: string
  /**
   * The blocks in other languages (lower case, `zh-cn`): their texts, categories and menu items by the English
   * text, the files `pack.translations` names.
   */
  translations: Record<string, TextPack>
  /** The targets' drivers by file (`esp32/mc_x.py`, as `pack.targets` names them). */
  targetDrivers: Record<string, string>
  report: ImportReport
}
