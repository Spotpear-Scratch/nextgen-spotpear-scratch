// MakeCode extension C++ → MicroPython native module (.mpy), the C++ route of
// README.MakeCode.md section 5.3: find the //% functions, generate the bridge and the glue,
// compile them with clang against the firmware's headers, link with mpy_ld against the
// firmware's own symbols. For the micro:bit (armv7em, .mpy v5, mpy-ld.ts) and for our ESP32
// firmwares with the CODAL-shaped runtime (xtensawin and rv32imc, .mpy v6, mpy-ld-v6.ts).
//
// Each .cpp file is its own translation unit, as MakeCode compiles it: a bridge unit includes the
// file and then gives the //% functions it defines their C names (glue.ts genBridge). The glue
// (module.c) is one more unit, and so is each C file. The linker keeps one copy of the inline
// functions and templates that several units emit (COMDAT groups).
import type { Clang } from './clang.ts'
import { findEnums, findFunctions, genBridge, genGlue, type CppFunction, type SkippedFunction } from './glue.ts'
import { linkMpyV6, V6_ARCHS, type V6Arch } from './mpy-ld-v6.ts'
import { linkMpy, type ArmArch, type FunctionTable } from './mpy-ld.ts'
import { configHeader, configHeaderV6, qstrsFromConfigHeader } from './qstr.ts'

/**
 * What a native module is built against (see scripts/make-firmware.ts): a SpotPear firmware's
 * function table (abi and table), which every later firmware of that ABI keeps, or the fixed
 * addresses of one firmware build (externs, the proof of concept's way).
 */
export interface FirmwareInfo {
  name: string
  /** The native architecture the firmware's .mpy loader accepts. */
  arch: ArmArch | V6Arch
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
    /** .mpy v6 firmwares: whether the config header declares mp_int_t (see NatmodFirmwareInfo). */
    intTypes?: boolean
    /** .mpy v6 firmwares: static libraries in the header bundle that modules link (see NatmodFirmwareInfo). */
    libraries?: string[]
  }
}

export interface BuildOptions {
  /**
   * The extension's C++ files (.cpp and .h) and C files (.c, compiled on their own with the glue's flags), by
   * path relative to the extension.
   */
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
  /** The //% functions left out, and why (see SkippedFunction). */
  skipped: SkippedFunction[]
  /** Functions left out, as messages, and compiler warnings. */
  warnings: string[]
  /** The generated sources, for reports and debugging: the bridge unit of each .cpp file, by its path. */
  sources: { units: Record<string, string>; glue: string; config: string }
  /** The compiled objects, for debugging, by the source they come from (module.c for the glue). */
  objects: Record<string, Uint8Array>
  /** The firmware symbols (or function table entries) the module uses. */
  externsUsed: string[]
  textSize: number
  bssSize: number
  /** .mpy v6: the rodata block's size (Xtensa keeps it apart from the text). */
  rodataSize?: number
  /** .mpy v6: the library members linked in. */
  libraryObjects?: string[]
  /**
   * .mpy v6: how many function table entries the module needs (its highest entry + 1). A firmware whose table is
   * shorter refuses it at import (`spotpear_abi.COUNT` says how long the board's is).
   */
  tableEntries?: number
}

export class BuildError extends Error {
  readonly log: string
  constructor(message: string, log = '') {
    super(log ? `${message}\n${log}` : message)
    this.log = log
  }
}

const SRC = '/work/src'
const UNITS = '/work/units'
const OUT = '/work/out'

export async function buildNativeModule(options: BuildOptions): Promise<BuildResult> {
  const { cpp, module, firmware, clang } = options
  if (!/^[A-Za-z_]\w*$/.test(module)) throw new BuildError(`not a Python module name: ${module}`)

  const functions: CppFunction[] = []
  /** The exposed functions each .cpp file defines. */
  const byFile = new Map<string, CppFunction[]>()
  const skipped: SkippedFunction[] = []
  const cppFiles = Object.keys(cpp)
    .filter((f) => f.endsWith('.cpp'))
    .sort()
  const enums = findEnums(Object.values(cpp))
  // MakeCode's arrays as Python lists, where the firmware converts them.
  const arrays = firmware.table?.includes('spotpear_pxt_array_from_mp') ?? false
  const qualified = (ns: string | null, name: string) => (ns ? `${ns}::${name}` : name)
  const warnings: string[] = []
  for (const file of cppFiles) {
    const r = findFunctions(file, cpp[file], enums, { arrays })
    const own: CppFunction[] = []
    byFile.set(file, own)
    for (const fn of r.found) {
      // The Python module is flat: a second function with the same Python name is left out.
      const first = functions.find((f) => f.python === fn.python)
      if (first) {
        skipped.push({ file, namespace: fn.namespace, name: fn.name, types: [], reason: 'name' })
        warnings.push(
          `${file}: skipped ${qualified(fn.namespace, fn.name)} (same Python name as ${qualified(first.namespace, first.name)})`,
        )
      } else {
        functions.push(fn)
        own.push(fn)
      }
    }
    skipped.push(...r.skipped)
  }
  warnings.unshift(
    ...skipped.flatMap((s) => {
      const name = qualified(s.namespace, s.name)
      if (s.reason === 'types') return [`${s.file}: skipped ${name} (types ${s.types.join(', ')}: not supported)`]
      if (s.reason === 'internal') {
        return [
          `${s.file}: left out ${name} (a void * parameter: an internal helper MakeCode's TypeScript cannot call)`,
        ]
      }
      return []
    }),
  )
  if (!functions.length) throw new BuildError('no //% functions with supported types found', warnings.join('\n'))

  const units: Record<string, string> = {}
  for (const file of cppFiles) units[file] = genBridge([`${SRC}/${file}`], module, byFile.get(file) ?? [], enums)
  const glue = genGlue(module, functions, enums)
  const v6 = isV6Arch(firmware.arch)
  const config =
    v6 && isV6Arch(firmware.arch)
      ? configHeaderV6([glue], firmware.qstrs, firmware.config.intTypes ?? true)
      : configHeader([glue], firmware.qstrs, firmware.arch)
  const inputs: Record<string, string> = {
    '/work/module.c': glue,
    [`/work/${module}.config.h`]: config,
  }
  for (const [file, text] of Object.entries(cpp)) inputs[`${SRC}/${file}`] = text
  for (const [file, text] of Object.entries(units)) inputs[`${UNITS}/${file}`] = text

  /**
   * Compiles one unit.
   * @param driver clang or clang++
   * @param flags the firmware's flags
   * @param src the unit's path
   * @param name the source it stands for, in messages and as the object's name
   * @param out the object's path
   * @returns the object
   */
  const compile = async (driver: string, flags: string[], src: string, name: string, out: string) => {
    const r = await clang.run([driver, ...flags, '-c', src, '-o', out], inputs, [out])
    if (r.stderr.trim()) warnings.push(r.stderr.trim())
    const obj = r.outputs[out] as Uint8Array | undefined
    if (r.exitCode !== 0 || !obj) throw new BuildError(`clang failed on ${name} (exit ${r.exitCode})`, r.stderr)
    return obj
  }
  // The glue first: on RISC-V the linker needs mpy_init at the start of the first object's text.
  const objects = [
    {
      name: 'module.c',
      data: await compile(
        'clang',
        [...firmware.config.cflags, '-I/work', `-DMP_CONFIGFILE=<${module}.config.h>`],
        '/work/module.c',
        'module.c',
        `${OUT}/module.o`,
      ),
    },
  ]
  for (const [i, file] of cppFiles.entries()) {
    const data = await compile('clang++', firmware.config.cxxflags, `${UNITS}/${file}`, file, `${OUT}/u${i}.o`)
    objects.push({ name: file, data })
  }
  // The extension's C files (e.g. a vendor's driver library the C++ calls).
  const cFiles = Object.keys(cpp)
    .filter((f) => f.endsWith('.c'))
    .sort()
  for (const [i, file] of cFiles.entries()) {
    const dir = `${SRC}/${file}`.slice(0, `${SRC}/${file}`.lastIndexOf('/'))
    const data = await compile(
      'clang',
      [...firmware.config.cflags, `-I${dir}`, `-I${SRC}`],
      `${SRC}/${file}`,
      file,
      `${OUT}/c${i}.o`,
    )
    objects.push({ name: file, data })
  }
  const result = {
    functions,
    skipped,
    warnings,
    sources: { units, glue, config },
    objects: Object.fromEntries(objects.map((o) => [o.name, o.data])),
  }
  if (v6) {
    const target = linkTarget(firmware)
    if (!('table' in target)) throw new BuildError(`${firmware.name}: C++ for the ESP32 needs a function table`)
    const libraries: { name: string; data: Uint8Array }[] = []
    for (const path of firmware.config.libraries ?? []) {
      const data = await clang.bundleFile?.(path)
      if (!data) throw new BuildError(`the header bundle has no ${path}`)
      libraries.push({ name: path.slice(path.lastIndexOf('/') + 1), data })
    }
    const linked = linkMpyV6(objects, {
      arch: firmware.arch as V6Arch,
      staticQstrs: firmware.qstrs,
      qstrVals: qstrsFromConfigHeader(config).vals,
      sourceName: `${module}.mpy`,
      libraries,
      table: target.table,
    })
    return {
      ...result,
      mpy: linked.mpy,
      externsUsed: linked.tableUsed,
      tableEntries: tableEntries(linked.tableUsed, target.table),
      textSize: linked.textSize,
      rodataSize: linked.rodataSize,
      bssSize: linked.bssSize,
      libraryObjects: linked.libraryObjects,
    }
  }
  const linked = linkMpy(objects, {
    arch: firmware.arch as ArmArch,
    staticQstrs: firmware.qstrs,
    qstrs: qstrsFromConfigHeader(config),
    ...linkTarget(firmware),
  })
  return {
    ...result,
    mpy: linked.mpy,
    externsUsed: linked.externsUsed,
    textSize: linked.textSize,
    bssSize: linked.bssSize,
  }
}

/**
 * How many function table entries a module needs: its highest entry + 1 (0 when it uses none).
 * @param used the table entries the module uses, by name
 * @param table the firmware's function table
 * @returns the table length the firmware must have at least
 */
export function tableEntries(used: string[], table: FunctionTable): number {
  return used.reduce((most, name) => Math.max(most, (table.symbols[name] ?? -1) + 1), 0)
}

/**
 * Whether an architecture is one of our ESP32 firmwares' (.mpy v6).
 * @param arch a FirmwareInfo's arch
 * @returns true for xtensawin and rv32imc
 */
export function isV6Arch(arch: string): arch is V6Arch {
  return Object.hasOwn(V6_ARCHS, arch)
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
