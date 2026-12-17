// MakeCode extension C++ → MicroPython native module (.mpy), the C++ route of
// README.MakeCode.md section 5.3: find the //% functions, generate the bridge and the glue,
// compile both with clang against the firmware's headers, link with mpy_ld against the
// firmware's own symbols.
import type { Clang } from './clang.ts'
import { findEnums, findFunctions, genBridge, genGlue, type CppFunction, type SkippedFunction } from './glue.ts'
import { linkMpy, type ArmArch, type FunctionTable } from './mpy-ld.ts'
import { configHeader, qstrsFromConfigHeader } from './qstr.ts'

/**
 * What a native module is built against (see scripts/make-firmware.ts): a SpotPear firmware's
 * function table (abi and table), which every later firmware of that ABI keeps, or the fixed
 * addresses of one firmware build (externs, the proof of concept's way).
 */
export interface FirmwareInfo {
  name: string
  /** The native architecture the firmware's .mpy loader accepts. */
  arch: ArmArch
  /** The SpotPear ABI of the function table. */
  abi?: number
  /** The function table: the names of its entries, in entry order. */
  table?: string[]
  /** Its MicroPython's static qstrs. */
  qstrs: string[]
  /** Or its global symbols, with their addresses (functions with the Thumb bit set). */
  externs?: Record<string, number>
  config: {
    /** clang flags for the extension's C++, with the header bundle's paths. */
    cxxflags: string[]
    /** clang flags for the MicroPython glue (C). */
    cflags: string[]
  }
}

export interface BuildOptions {
  /** The extension's C++ files (.cpp and .h), by path relative to the extension. */
  cpp: Record<string, string>
  /** The Python module name, e.g. `pybit_infrared`. */
  module: string
  firmware: FirmwareInfo
  clang: Clang
}

export interface BuildResult {
  mpy: Uint8Array
  /** The exposed functions, with their Python names. */
  functions: CppFunction[]
  /** Functions left out (types not supported yet, or a Python name already taken) and compiler warnings. */
  warnings: string[]
  /** The generated sources, for reports and debugging. */
  sources: { bridge: string; glue: string; config: string }
  /** The compiled objects, for debugging. */
  objects: { bridge: Uint8Array; module: Uint8Array }
  /** The firmware symbols the module uses. */
  externsUsed: string[]
  textSize: number
  bssSize: number
}

export class BuildError extends Error {
  readonly log: string
  constructor(message: string, log = '') {
    super(log ? `${message}\n${log}` : message)
    this.log = log
  }
}

const SRC = '/work/src'
const OUT = '/work/out'

export async function buildNativeModule(options: BuildOptions): Promise<BuildResult> {
  const { cpp, module, firmware, clang } = options
  if (!/^[A-Za-z_]\w*$/.test(module)) throw new BuildError(`not a Python module name: ${module}`)

  const functions: CppFunction[] = []
  const skipped: SkippedFunction[] = []
  const cppFiles = Object.keys(cpp)
    .filter((f) => f.endsWith('.cpp'))
    .sort()
  const enums = findEnums(Object.values(cpp))
  const qualified = (ns: string | null, name: string) => (ns ? `${ns}::${name}` : name)
  const warnings: string[] = []
  for (const file of cppFiles) {
    const r = findFunctions(file, cpp[file], enums)
    for (const fn of r.found) {
      // The Python module is flat: a second function with the same Python name is left out.
      const first = functions.find((f) => f.python === fn.python)
      if (first) {
        warnings.push(
          `${file}: skipped ${qualified(fn.namespace, fn.name)} (same Python name as ${qualified(first.namespace, first.name)})`,
        )
      } else {
        functions.push(fn)
      }
    }
    skipped.push(...r.skipped)
  }
  warnings.unshift(
    ...skipped.map(
      (s) => `${s.file}: skipped ${qualified(s.namespace, s.name)} (types ${s.types.join(', ')}: not supported)`,
    ),
  )
  if (!functions.length) throw new BuildError('no //% functions with supported types found')

  const bridge = genBridge(
    cppFiles.map((f) => `${SRC}/${f}`),
    module,
    functions,
    enums,
  )
  const glue = genGlue(module, functions, enums)
  const config = configHeader([glue], firmware.qstrs, firmware.arch)
  const inputs: Record<string, string> = {
    '/work/bridge.cpp': bridge,
    '/work/module.c': glue,
    [`/work/${module}.config.h`]: config,
  }
  for (const [file, text] of Object.entries(cpp)) inputs[`${SRC}/${file}`] = text

  const compile = async (driver: string, flags: string[], src: string, out: string) => {
    const r = await clang.run([driver, ...flags, '-c', src, '-o', out], inputs, [out])
    if (r.stderr.trim()) warnings.push(r.stderr.trim())
    const obj = r.outputs[out] as Uint8Array | undefined
    if (r.exitCode !== 0 || !obj)
      throw new BuildError(`clang failed on ${src.split('/').pop()} (exit ${r.exitCode})`, r.stderr)
    return obj
  }
  const bridgeObj = await compile('clang++', firmware.config.cxxflags, '/work/bridge.cpp', `${OUT}/bridge.o`)
  const moduleObj = await compile(
    'clang',
    [...firmware.config.cflags, '-I/work', `-DMP_CONFIGFILE=<${module}.config.h>`],
    '/work/module.c',
    `${OUT}/module.o`,
  )

  const linked = linkMpy(
    [
      { name: 'module.o', data: moduleObj },
      { name: 'bridge.o', data: bridgeObj },
    ],
    {
      arch: firmware.arch,
      staticQstrs: firmware.qstrs,
      qstrs: qstrsFromConfigHeader(config),
      ...linkTarget(firmware),
    },
  )
  return {
    mpy: linked.mpy,
    functions,
    warnings,
    sources: { bridge, glue, config },
    objects: { bridge: bridgeObj, module: moduleObj },
    externsUsed: linked.externsUsed,
    textSize: linked.textSize,
    bssSize: linked.bssSize,
  }
}

/**
 * How a module is bound to the firmware: through its function table, or to fixed addresses.
 * @param firmware the firmware description
 * @returns the linker's table or externs option
 */
export function linkTarget(firmware: FirmwareInfo): { table: FunctionTable } | { externs: Record<string, number> } {
  if (firmware.table) {
    if (firmware.abi === undefined) throw new BuildError(`${firmware.name}: a function table without an ABI`)
    return { table: { abi: firmware.abi, symbols: Object.fromEntries(firmware.table.map((name, i) => [name, i])) } }
  }
  if (firmware.externs) return { externs: firmware.externs }
  throw new BuildError(`${firmware.name}: neither a function table nor externs`)
}
