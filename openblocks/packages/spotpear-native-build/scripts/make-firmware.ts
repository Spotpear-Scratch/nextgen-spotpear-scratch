// Writes the firmware description a native module is built against: the firmware's function
// table (its ABI and the names of its entries, in order), its MicroPython's static qstrs, and the
// compiler flags, with include paths as they are in the header bundle (see make-headers.ts).
//
// node --experimental-strip-types scripts/make-firmware.ts --name "SpotPear micro:bit firmware" \
//   --elf MICROBIT-spotpear.elf --table ../../../tools/makecode-import/firmware/function-table.txt \
//   --tree mpmb --out firmware/spotpear-microbit-abi1.json
//
// --tree is the built micropython-microbit-v2 tree (CODAL's flags.make and lib/micropython). The
// table in the ELF must be function-table.txt's: same ABI, same entries, each the address of its
// symbol. Without --table the description lists every symbol of the ELF with its address
// (externs), as for the proof-of-concept firmware.
// --compat board-firmware/compat puts the shared compatibility layer's folders, as make-headers.ts --compat bundles
// them, before CODAL's in the search order (its MicroBit.h and mbed.h wrap CODAL's).
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { posix, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import type { FirmwareInfo } from '../src/build.ts'
import { readElf, SHN_UNDEF, STB_GLOBAL, STB_WEAK, STT_FUNC, STT_OBJECT } from '../src/elf.ts'

const { values } = parseArgs({
  options: {
    name: { type: 'string' },
    elf: { type: 'string' },
    table: { type: 'string' },
    tree: { type: 'string' },
    compat: { type: 'string' },
    out: { type: 'string' },
  },
})
if (!values.name || !values.elf || !values.tree || !values.out) {
  throw new Error(
    'usage: make-firmware.ts --name NAME --elf FIRMWARE.elf [--table function-table.txt] --tree MICROBIT_TREE [--compat DIR] --out FILE.json',
  )
}
const tree = resolve(values.tree)
if (values.compat && !existsSync(`${values.compat}/backends/microbit/include/MicroBit.h`)) {
  throw new Error(`--compat: ${values.compat} is not board-firmware/compat`)
}
// The shared compatibility layer's folders in the header bundle (make-headers.ts --compat).
const COMPAT = values.compat
  ? ['-isystem', '/compat/backends/microbit/include', '-isystem', '/compat/include']
  : []

/**
 * Every global function and object the firmware defines. Function addresses keep bit 0 set: a
 * call through the GOT to an even address would ask for ARM state and fault on a Cortex-M.
 * @param elfPath the firmware's ELF
 * @returns symbol names and addresses
 */
function externs(elfPath: string): Record<string, number> {
  const elf = readElf(readFileSync(elfPath), elfPath)
  const out: Record<string, number> = {}
  for (const s of elf.symbols) {
    if (
      s.name &&
      (s.type === STT_FUNC || s.type === STT_OBJECT) &&
      (s.bind === STB_GLOBAL || s.bind === STB_WEAK) &&
      s.shndx !== SHN_UNDEF
    ) {
      out[s.name] = s.value
    }
  }
  return out
}

/**
 * function-table.txt: the ABI and the entries, as [name, symbol] in order (see function-table.py).
 * @param path where function-table.txt is
 * @returns the ABI, and each entry as the name modules use and the firmware symbol it stands for
 */
function readTableList(path: string): { abi: number; entries: [string, string][] } {
  let abi: number | undefined
  const entries: [string, string][] = []
  for (const raw of readFileSync(path, 'utf8').split('\n')) {
    const line = raw.split('#')[0].trim()
    if (!line) continue
    if (line.startsWith('@abi')) abi = Number(line.split(/\s+/)[1])
    else {
      const [name, target = name] = line.split('=').map((p) => p.trim())
      entries.push([name, target])
    }
  }
  if (abi === undefined || !Number.isInteger(abi)) throw new Error(`${path}: no @abi line`)
  return { abi, entries }
}

/**
 * Checks the function table built into the firmware against the list it was made from.
 * @param elfPath the firmware's ELF
 * @param list what function-table.txt says
 * @param list.abi the ABI the table must have
 * @param list.entries the names and symbols, in entry order
 */
function checkTable(elfPath: string, list: { abi: number; entries: [string, string][] }): void {
  const elf = readElf(readFileSync(elfPath), elfPath)
  const addr = new Map(elf.symbols.filter((s) => s.name && s.shndx !== SHN_UNDEF).map((s) => [s.name, s.value]))
  const read = (a: number, n: number): DataView => {
    const sec = elf.sections.find((s) => s.addr <= a && a + n <= s.addr + s.data.length && s.addr !== 0)
    if (!sec) throw new Error(`${elfPath}: no section holds 0x${a.toString(16)}`)
    return new DataView(sec.data.buffer, sec.data.byteOffset + a - sec.addr, n)
  }
  const at = addr.get('spotpear_table')
  if (at === undefined) throw new Error(`${elfPath}: no spotpear_table: not a SpotPear firmware`)
  const head = read(at, 12)
  const [magic, abi, count, entries] = [
    head.getUint32(0, true),
    head.getUint16(4, true),
    head.getUint16(6, true),
    head.getUint32(8, true),
  ]
  if (magic !== 0x54465053) throw new Error(`${elfPath}: spotpear_table has magic 0x${magic.toString(16)}`)
  if (abi !== list.abi || count !== list.entries.length) {
    throw new Error(
      `${elfPath}: table ABI ${abi} with ${count} entries, the list has ABI ${list.abi} with ${list.entries.length}`,
    )
  }
  const words = read(entries, 4 * count)
  list.entries.forEach(([name, target], i) => {
    // The linker may have wrapped the symbol (--wrap): then the entry is __wrap_<symbol>.
    const want = [addr.get(target), addr.get(`__wrap_${target}`)]
    if (!want.includes(words.getUint32(4 * i, true)))
      throw new Error(`${elfPath}: entry ${i} (${name}) is not ${target}`)
  })
}

/**
 * py/makeqstrdata.py's static_qstr_list, which fixes the numbers of the firmware's first qstrs.
 * @param micropython the firmware's MicroPython tree
 * @returns the static qstrs in order
 */
function staticQstrs(micropython: string): string[] {
  const text = readFileSync(`${micropython}/py/makeqstrdata.py`, 'utf8')
  const block = /^static_qstr_list = \[\n([\s\S]*?)^\]/m.exec(text)
  if (!block) throw new Error('static_qstr_list not found in makeqstrdata.py')
  return [...block[1].matchAll(/^\s*("(?:[^"\\]|\\.)*")/gm)].map((m) => JSON.parse(m[1]) as string)
}

/**
 * The flags CMake compiled CODAL with, as in build_module.py.
 * @returns the flags, with host paths
 */
function codalFlags(): string[] {
  const path = `${tree}/src/build/libraries/codal-microbit-v2/CMakeFiles/codal-microbit-v2.dir/flags.make`
  const vals: Record<string, string> = {}
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const i = line.indexOf(' = ')
    if (i > 0 && !line.startsWith('#')) vals[line.slice(0, i).trim()] = line.slice(i + 3).trim()
  }
  const split = (s = '') => s.split(/\s+/).filter(Boolean)
  return [...split(vals.CXX_DEFINES), ...split(vals.CXX_INCLUDES), ...split(vals.CXX_FLAGS)].filter(
    (f) => !f.startsWith('-Wl,') && f !== '-ffunction-sections' && f !== '-fdata-sections',
  )
}

/**
 * A path of the firmware tree as it is in the header bundle.
 * @param path a host path in the firmware tree
 * @returns where the file is in the bundle
 */
function bundlePath(path: string): string {
  const p = posix.normalize(path)
  if (!p.startsWith(`${tree}/`)) throw new Error(`${path} is outside the firmware tree`)
  return `/fw/${p.slice(tree.length + 1)}`
}

function mapPaths(flags: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < flags.length; i++) {
    const f = flags[i]
    // CODAL's headers as system headers: their own warnings would bury the extension's.
    if (f.startsWith('-I')) out.push('-isystem', bundlePath(f.slice(2)))
    else if (f === '-include') out.push(f, bundlePath(flags[++i]))
    else out.push(f)
  }
  return out
}

// Both compilers: the firmware's CPU and float ABI (softfp: float arguments in core registers).
const TARGET = [
  '--target=thumbv7em-none-eabi',
  '-mcpu=cortex-m4',
  '-mthumb',
  '-mfpu=fpv4-sp-d16',
  '-mfloat-abi=softfp',
  // GCC for arm-none-eabi makes enums as small as their values allow; clang does not by default.
  '-fshort-enums',
  // Position independent, every call to the firmware through the module's GOT.
  '-fpic',
  '-fno-common',
  '-mlong-calls',
  '-nostdinc',
  // GCC's integer types, so names mangle as in the firmware (tools/makecode-import/cpp/clang-compat.h).
  '-include',
  '/spotpear/clang-compat.h',
]
// Newlib and libstdc++ of ARM GCC 10.3-2021.10, the compiler the firmware is built with.
const C_SYSTEM = ['-isystem', '/clang/include', '-isystem', '/sys/newlib']
const CXX_SYSTEM = [
  '-isystem',
  '/sys/c++',
  '-isystem',
  '/sys/c++/arm-none-eabi/thumb/v7e-m+fp/softfp',
  '-isystem',
  '/sys/c++/backward',
  ...C_SYSTEM,
]

const micropython = `${tree}/lib/micropython`
const list = values.table ? readTableList(values.table) : undefined
if (list) checkTable(values.elf, list)
const info: FirmwareInfo = {
  name: values.name,
  arch: 'armv7em',
  ...(list ? { abi: list.abi, table: list.entries.map(([name]) => name) } : {}),
  qstrs: staticQstrs(micropython),
  config: {
    cxxflags: [
      ...TARGET,
      // MakeCode's runtime headers (pxt.h), as MakeCode compiles an extension for the V2.
      '-I/pxt',
      '-DMICROBIT_CODAL=1',
      '-DMICROBIT_DAL_FIBER_USER_DATA=1',
      ...COMPAT,
      ...mapPaths(codalFlags()),
      '-fno-use-cxa-atexit',
      '-Wno-unused-variable',
      // MakeCode's pxtbase.h turns off GCC-only warnings by name.
      '-Wno-unknown-warning-option',
      // GCC, which MakeCode builds extensions with, only warns about narrowing in an initializer list.
      '-Wno-c++11-narrowing',
      ...CXX_SYSTEM,
    ],
    cflags: [
      ...TARGET,
      '-I/fw/lib/micropython',
      '-std=c99',
      '-Os',
      '-Wall',
      '-DNDEBUG',
      '-DNO_QSTR',
      '-DMICROPY_ENABLE_DYNRUNTIME',
      '-U_FORTIFY_SOURCE',
      '-DMICROPY_FLOAT_IMPL=MICROPY_FLOAT_IMPL_FLOAT',
      ...C_SYSTEM,
    ],
  },
  ...(list ? {} : { externs: externs(values.elf) }),
}
writeFileSync(values.out, JSON.stringify(info))
console.log(
  `${values.out}: ${list ? `ABI ${list.abi}, ${list.entries.length} table entries` : `${Object.keys(info.externs ?? {}).length} externs`}, ${info.qstrs.length} static qstrs`,
)
