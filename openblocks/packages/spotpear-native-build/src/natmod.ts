// Plain C → MicroPython native module (.mpy version 6) for our ESP32 firmwares, in the browser or in
// Node: mpy_ld's config header, clang (WebAssembly, the back end for the firmware's arch) against the
// firmware's headers, and mpy_ld in TypeScript: C written for MicroPython's dynruntime.h. MakeCode
// extension C++ for the ESP32 (the firmware's CODAL-shaped runtime) goes through buildNativeModule.
import { BuildError } from './build.ts'
import type { Clang } from './clang.ts'
import { readElf, SHN_UNDEF } from './elf.ts'
import { linkMpyV6, type V6Arch } from './mpy-ld-v6.ts'
import { configHeaderV6, qstrsFromConfigHeader } from './qstr.ts'

/** An ESP32 firmware, as scripts/make-esp.ts describes it. */
export interface NatmodFirmwareInfo {
  name: string
  /** The native architecture the firmware's .mpy loader accepts. */
  arch: V6Arch
  /** Its MicroPython's static qstrs. */
  qstrs: string[]
  config: {
    /** clang flags for the module's C, with the header bundle's paths. */
    cflags: string[]
    /**
     * Whether the config header declares mp_int_t and mp_uint_t: MicroPython 1.24 needs it, 1.29
     * declares them in py/mpconfig.h. Default true.
     */
    intTypes?: boolean
    /**
     * Static libraries in the header bundle that modules link, e.g. `/lib/libclang_rt.builtins-rv32imc.a`
     * (scripts/make-builtins.ts): 64-bit division, software floating point.
     */
    libraries?: string[]
  }
}

export interface NatmodOptions {
  /** The module's C sources and headers, by path relative to the module. */
  sources: Record<string, string>
  /** The Python module name: the .mpy is `<module>.mpy`. */
  module: string
  firmware: NatmodFirmwareInfo
  /** A clang with the firmware's back end and header bundle (see clangBackend). */
  clang: Clang
  /**
   * Static libraries to take missing functions from, searched before the firmware's (those in the
   * header bundle, NatmodFirmwareInfo.config.libraries).
   */
  libraries?: { name: string; data: Uint8Array }[]
}

export interface NatmodResult {
  mpy: Uint8Array
  /** Compiler warnings. */
  warnings: string[]
  /** The config header the C was compiled with. */
  config: string
  /** The compiled objects, by source path. */
  objects: Record<string, Uint8Array>
  textSize: number
  rodataSize: number
  bssSize: number
  /** Library members that were linked in. */
  libraryObjects: string[]
}

const SRC = '/work/src'

const definesMpyInit = (obj: Uint8Array): boolean =>
  readElf(obj).symbols.some((s) => s.name === 'mpy_init' && s.shndx !== SHN_UNDEF)
const OUT = '/work/out'

/**
 * Build a native module from C, as MicroPython's natmod Makefiles do with the firmware's GCC.
 * @param options the sources, the module name, the firmware and the compiler
 * @returns the .mpy and what went into it
 */
export async function buildCModule(options: NatmodOptions): Promise<NatmodResult> {
  const { sources, module, firmware, clang } = options
  if (!/^[A-Za-z_]\w*$/.test(module)) throw new BuildError(`not a Python module name: ${module}`)
  const cFiles = Object.keys(sources)
    .filter((f) => f.endsWith('.c'))
    .sort()
  if (!cFiles.length) throw new BuildError('no .c files')

  const config = configHeaderV6(
    cFiles.map((f) => sources[f]),
    firmware.qstrs,
    firmware.config.intTypes ?? true,
  )
  const inputs: Record<string, string> = { [`/work/${module}.config.h`]: config }
  for (const [file, text] of Object.entries(sources)) inputs[`${SRC}/${file}`] = text

  const warnings: string[] = []
  const objects: Record<string, Uint8Array> = {}
  for (const [i, file] of cFiles.entries()) {
    const out = `${OUT}/${i}.o`
    const args = [
      'clang',
      ...firmware.config.cflags,
      '-I/work',
      `-I${SRC}`,
      `-DMP_CONFIGFILE=<${module}.config.h>`,
      '-c',
      `${SRC}/${file}`,
      '-o',
      out,
    ]
    const r = await clang.run(args, inputs, [out])
    if (r.stderr.trim()) warnings.push(r.stderr.trim())
    const obj = r.outputs[out] as Uint8Array | undefined
    if (r.exitCode !== 0 || !obj) throw new BuildError(`clang failed on ${file} (exit ${r.exitCode})`, r.stderr)
    objects[file] = obj
  }

  const libraries = [...(options.libraries ?? [])]
  for (const path of firmware.config.libraries ?? []) {
    const data = await clang.bundleFile?.(path)
    if (!data) throw new BuildError(`the header bundle has no ${path}`)
    libraries.push({ name: path.slice(path.lastIndexOf('/') + 1), data })
  }
  // mpy_ld jumps to mpy_init as if its object came first (for RISC-V before the layout).
  const order = cFiles
    .filter((f) => definesMpyInit(objects[f]))
    .concat(cFiles.filter((f) => !definesMpyInit(objects[f])))
  const linked = linkMpyV6(
    order.map((f) => ({ name: f.replace(/\.c$/, '.o'), data: objects[f] })),
    {
      arch: firmware.arch,
      staticQstrs: firmware.qstrs,
      qstrVals: qstrsFromConfigHeader(config).vals,
      sourceName: `${module}.mpy`,
      libraries,
      floatAbi: riscvFloatAbi(firmware.config.cflags),
    },
  )
  return {
    mpy: linked.mpy,
    warnings,
    config,
    objects,
    textSize: linked.textSize,
    rodataSize: linked.rodataSize,
    bssSize: linked.bssSize,
    libraryObjects: linked.libraryObjects,
  }
}

/**
 * The RISC-V float ABI a firmware's modules are compiled for, from its -mabi flag: the linker then
 * refuses an object or builtin built for the other one.
 * @param cflags the firmware's clang flags
 * @returns soft for -mabi=ilp32, single for ilp32f (the ESP32-P4), or nothing for other CPUs
 */
export function riscvFloatAbi(cflags: string[]): 'soft' | 'single' | undefined {
  const abi = cflags.find((f) => f.startsWith('-mabi='))?.slice('-mabi='.length)
  if (abi === 'ilp32') return 'soft'
  if (abi === 'ilp32f') return 'single'
  return undefined
}
