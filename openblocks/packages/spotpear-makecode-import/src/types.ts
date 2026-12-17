import type { BlockPack, BoardBlocks } from '@spotpear/boards'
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
}

/** Where an imported extension came from, recorded in the report. */
export interface ExtensionSource {
  url: string
  owner?: string
  repo?: string
  ref?: string
}

export interface ImportOptions {
  /** The TypeScript compiler; loaded with `import('typescript')` when not given. */
  typescript?: TypeScriptModule
  /** Where the files came from (shown in the report and the driver's header). */
  source?: ExtensionSource
}

/** A dependency named in `pxt.json`. Dependencies are reported, never fetched or translated. */
export interface ExtensionDependency {
  name: string
  spec: string
  /** `core`: part of MakeCode itself; `github`: another extension on GitHub; `other`: a file or workspace path. */
  kind: 'core' | 'github' | 'other'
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
}

export interface EventFunction {
  name: string
  block: string
}

export interface CheckResult {
  ok: boolean
  errors: string[]
}

export interface ImportReport {
  extension: { name: string; version: string; description: string; license: string }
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
  /** Functions that take a handler: MakeCode shows them as event blocks; no hat is generated for them yet. */
  events: EventFunction[]
  dependencies: ExtensionDependency[]
  /** Blocks left out of the pack, with the validator's reason. */
  droppedBlocks: { opcode: string; reason: string }[]
  warnings: string[]
  blockCount: number
  menuCount: number
  languages: string[]
  checks: { pack: CheckResult; blocks: CheckResult }
}

export interface ImportResult {
  pack: BlockPack
  blocks: BoardBlocks
  /** The MicroPython driver (`pack.driver` names its file). */
  driver: string
  /** Block texts by language (lower case), keyed by opcode, and menu items by `Enum.Member`. */
  locales: Record<string, Record<string, string>>
  report: ImportReport
}
