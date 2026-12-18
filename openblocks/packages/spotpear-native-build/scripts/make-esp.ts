// Describes one of our ESP32 firmwares for native C modules: the header bundle the browser downloads
// (MicroPython's py/ headers of the firmware's tree, newlib's C headers from the ESP-IDF toolchain and
// clang's freestanding headers, as a .tar.gz, and with --lib static libraries such as make-builtins.ts's
// compiler-rt builtins, under /lib) and the firmware JSON (arch, static qstrs, clang flags, libraries).
//
// node --experimental-strip-types scripts/make-esp.ts --arch xtensawin --tree ../../../.tools/lv_micropython \
//   --gcc ~/.espressif/tools/xtensa-esp-elf/esp-13.2.0_20230928/xtensa-esp-elf \
//   --clang-headers ~/.cache/spotpear/clang-wasm-xtensa/out/clang-resource-headers \
//   --lib libclang_rt.builtins-xtensawin.a \
//   --name "SpotPear ESP32-S3 firmware (MicroPython 1.24.1)" \
//   --headers spotpear-esp32s3-mp1.24.headers.tar.gz --firmware firmware/spotpear-esp32s3-mp1.24.json
//
// For the ESP32-C3: --arch rv32imc, the riscv32-esp-elf toolchain and clang-wasm-riscv's headers.
// For any other chip of the lineup: --chip esp32p4 and so on (scripts/esp-targets.ts), which gives the
// arch, the clang flags and the toolchain; --lib then takes the chip's builtins.
//
// For MakeCode extension C++ against a firmware with the CODAL-shaped runtime (SpotPear ESP ABI,
// board-firmware/cmodules/spotpear_codal), add --table that runtime's function-table.txt, --codal its
// folder, --pxt the folder of MakeCode's pxt.h, pxtcore.h, pxtbase.h and configkeys.h
// (board-firmware's `make pxt-headers`), --spotpear tools/makecode-import/cpp (clang-compat.h) and
// --compat board-firmware/compat (the compatibility layer shared with the micro:bit: its include/ and
// backends/esp32/include/). The bundle then also has the runtime's CODAL-shaped headers (/codal, with
// spotpear_soc.h naming the chip), the shared layer's (/compat), MakeCode's (/pxt) and the toolchain's
// libstdc++ headers (/sys/c++), and the JSON is a FirmwareInfo (build.ts) with the ABI, the table's entries
// and the C++ flags.
//
// The headers are those the ESP-IDF's GCC (the firmware's compiler) reaches from py/dynruntime.h and
// the usual C headers, and every header of py/.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, posix, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import type { FirmwareInfo } from '../src/build.ts'
import type { NatmodFirmwareInfo } from '../src/natmod.ts'
import { configHeaderV6 } from '../src/qstr.ts'
import { deps, pool, tar } from './bundle.ts'
import { espChip, espTarget } from './esp-targets.ts'

const { values } = parseArgs({
  options: {
    arch: { type: 'string' },
    chip: { type: 'string' },
    tree: { type: 'string' },
    lib: { type: 'string', multiple: true },
    gcc: { type: 'string' },
    'clang-headers': { type: 'string' },
    name: { type: 'string' },
    headers: { type: 'string' },
    firmware: { type: 'string' },
    table: { type: 'string' },
    codal: { type: 'string' },
    pxt: { type: 'string' },
    spotpear: { type: 'string' },
    compat: { type: 'string' },
  },
})
if (!values.tree || !values.gcc || !values['clang-headers'] || !values.name || !values.headers || !values.firmware) {
  throw new Error(
    'usage: make-esp.ts [--arch xtensawin|rv32imc | --chip esp32p4] --tree DIR --gcc DIR --clang-headers DIR [--lib F.a]... --name NAME --headers FILE.tar.gz --firmware FILE.json',
  )
}
const tree = resolve(values.tree)
const gcc = resolve(values.gcc)
const clangHeaders = resolve(values['clang-headers'])
if (values.arch && values.chip) throw new Error('--arch or --chip, not both')
const target = values.chip ? espChip(values.chip) : espTarget(values.arch ?? 'xtensawin')
const arch = target.arch
const newlib = [`${gcc}/${target.toolchain}/sys-include`, `${gcc}/${target.toolchain}/include`]
const tablePath = values.table ?? ''
const cxx = tablePath !== ''
if (cxx && (!values.codal || !values.pxt || !values.spotpear || !values.compat)) {
  throw new Error('--table needs --codal DIR, --pxt DIR, --spotpear DIR and --compat DIR')
}
const codalInclude = cxx ? resolve(`${values.codal}/include`) : ''
// The shared compatibility layer: its ESP32 back end's headers, then the ones both families compile.
const compatDirs = cxx
  ? [
      { dir: resolve(`${values.compat}/backends/esp32/include`), to: '/compat/backends/esp32/include' },
      { dir: resolve(`${values.compat}/include`), to: '/compat/include' },
    ]
  : []
const pxtDir = cxx ? resolve(values.pxt ?? '') : ''
const spotpear = cxx ? resolve(values.spotpear ?? '') : ''
// libstdc++ of the ESP-IDF toolchain, and the multilib folder of its c++config.h for the firmware's
// flags (ESP-IDF builds C++ without RTTI).
const cxxCompiler = `${gcc}/bin/${target.gcc.replace(/gcc$/, 'g++')}`
const cxxArchFlags = arch === 'rv32imc' ? ['-march=rv32imc_zicsr_zifencei', '-mabi=ilp32'] : []
let cxxInclude = ''
let cxxTarget = ''
if (cxx) {
  const versions = readdirSync(`${gcc}/${target.toolchain}/include/c++`)
  if (versions.length !== 1) throw new Error(`expected one libstdc++ version, found ${versions.join(', ')}`)
  cxxInclude = `${gcc}/${target.toolchain}/include/c++/${versions[0]}`
  const multi = execFileSync(cxxCompiler, [...cxxArchFlags, '-fno-rtti', '-print-multi-directory'], {
    encoding: 'utf8',
  }).trim()
  cxxTarget = `${cxxInclude}/${target.toolchain}${multi === '.' ? '' : `/${multi}`}`
  if (!existsSync(`${cxxTarget}/bits/c++config.h`)) throw new Error(`no c++config.h in ${cxxTarget}`)
}

const STD_C = [
  'stdint.h',
  'inttypes.h',
  'stdbool.h',
  'stddef.h',
  'stdarg.h',
  'stdlib.h',
  'string.h',
  'math.h',
  'limits.h',
  'ctype.h',
  'assert.h',
  'errno.h',
  'float.h',
  'strings.h',
  'alloca.h',
]
// clang's headers a freestanding compile can reach (the rest are other CPUs' intrinsics).
const CLANG_HEADER = /^(std\w*|__std\w*|__float_\w+|float|limits|iso646|inttypes|varargs|tgmath)\.h$/
// The C++ standard headers an extension may include (those of make-headers.ts for the micro:bit).
const STD_CXX = [
  'cstdint',
  'cstddef',
  'cstdlib',
  'cstring',
  'cmath',
  'cstdio',
  'climits',
  'cstdarg',
  'cctype',
  'cassert',
  'cfloat',
  'new',
  'vector',
  'map',
  'set',
  'list',
  'deque',
  'queue',
  'stack',
  'array',
  'string',
  'algorithm',
  'utility',
  'functional',
  'memory',
  'iterator',
  'numeric',
  'bitset',
  'tuple',
  'type_traits',
  'initializer_list',
  'limits',
]
// MakeCode's runtime headers, which board-firmware's `make pxt-headers` downloads (platform.h is
// the runtime's own, in /codal).
const PXT_HEADERS = ['pxt.h', 'pxtcore.h', 'pxtbase.h', 'configkeys.h']
const PXTCONFIG = "// pxtconfig.h: MakeCode generates it from an extension's settings; none are used here.\n"
// The chip the bundle is for, for the runtime's headers that differ per chip (nrf.h: the GPIO registers).
const SOC_HEADER = `// spotpear_soc.h: written by make-esp.ts, the chip this header bundle is for.\n#define SPOTPEAR_SOC_${target.idf.toUpperCase()} 1\n`

/**
 * py/makeqstrdata.py's static_qstr_list, which fixes the numbers of the firmware's first qstrs.
 * @returns the static qstrs in order
 */
function staticQstrs(): string[] {
  const text = readFileSync(`${tree}/py/makeqstrdata.py`, 'utf8')
  const block = /^static_qstr_list = \[\n([\s\S]*?)^\]/m.exec(text)
  if (!block) throw new Error('static_qstr_list not found in makeqstrdata.py')
  return [...block[1].matchAll(/^\s*("(?:[^"\\]|\\.)*")/gm)].map((m) => JSON.parse(m[1]) as string)
}

/**
 * Where a host header goes in the bundle.
 * @param file a host path
 * @returns the bundle path, or null for GCC's own headers, which clang's replace
 */
function bundlePath(file: string): string | null {
  const f = posix.normalize(file)
  if (cxx) {
    if (f.startsWith(`${codalInclude}/`)) return `/codal/${f.slice(codalInclude.length + 1)}`
    for (const { dir, to } of compatDirs) if (f.startsWith(`${dir}/`)) return `${to}/${f.slice(dir.length + 1)}`
    if (f.startsWith(`${pxtDir}/`)) return `/pxt/${f.slice(pxtDir.length + 1)}`
    if (f.startsWith(`${spotpear}/`)) return `/spotpear/${f.slice(spotpear.length + 1)}`
    if (f.startsWith(`${cxxTarget}/`)) return `/sys/c++/target/${f.slice(cxxTarget.length + 1)}`
    if (f.startsWith(`${cxxInclude}/`)) return `/sys/c++/${f.slice(cxxInclude.length + 1)}`
  }
  if (f.startsWith(`${tree}/`)) return `/fw/${f.slice(tree.length + 1)}`
  for (const dir of newlib) if (f.startsWith(`${dir}/`)) return `/sys/newlib/${f.slice(dir.length + 1)}`
  if (f.startsWith(`${gcc}/lib/gcc/`)) return null
  throw new Error(`header outside the known trees: ${f}`)
}

const work = mkdtempSync(join(tmpdir(), 'esp-headers-'))
const qstrs = staticQstrs()
// MicroPython 1.29 declares mp_int_t in py/mpconfig.h; 1.24 leaves it to the config header.
const intTypes = !/^typedef intptr_t mp_int_t;/m.test(readFileSync(`${tree}/py/mpconfig.h`, 'utf8'))
writeFileSync(join(work, 'probe.config.h'), configHeaderV6([], qstrs, intTypes))
const flags = [
  `-I${tree}`,
  `-I${work}`,
  '-DMICROPY_ENABLE_DYNRUNTIME',
  '-DNO_QSTR',
  '-DMP_CONFIGFILE=<probe.config.h>',
  '-DMICROPY_FLOAT_IMPL=MICROPY_FLOAT_IMPL_FLOAT',
]
const compiler = `${gcc}/bin/${target.gcc}`
const found = new Set<string>()
for (const [name, text] of [
  ['dynruntime.c', '#include "py/dynruntime.h"\n'],
  ['std.c', STD_C.map((h) => `#include <${h}>\n`).join('')],
]) {
  writeFileSync(join(work, name), text)
  const reached = await deps(compiler, flags, join(work, name))
  if (!reached.length) throw new Error(`${compiler} could not preprocess ${name}`)
  for (const f of reached) if (!f.startsWith(work)) found.add(f)
}
for (const h of readdirSync(`${tree}/py`).filter((f) => f.endsWith('.h'))) found.add(`${tree}/py/${h}`)
if (cxx) {
  // Every header of the runtime, MakeCode's and the C++ standard ones, with what each reaches.
  for (const h of PXT_HEADERS) {
    if (!existsSync(`${pxtDir}/${h}`)) throw new Error(`--pxt: no ${h} in ${pxtDir}`)
  }
  writeFileSync(join(work, 'pxtconfig.h'), PXTCONFIG)
  writeFileSync(join(work, 'spotpear_soc.h'), SOC_HEADER)
  const cxxFlags = [
    ...cxxArchFlags,
    `-I${pxtDir}`,
    `-I${work}`,
    `-I${codalInclude}`,
    ...compatDirs.map(({ dir }) => `-I${dir}`),
    '-std=gnu++11',
    '-fno-rtti',
    '-fno-exceptions',
  ]
  const headers = [
    ...readdirSync(codalInclude).filter((f) => f.endsWith('.h')),
    ...compatDirs.flatMap(({ dir }) => readdirSync(dir).filter((f) => f.endsWith('.h'))),
    ...PXT_HEADERS,
    ...STD_CXX.map((h) => `<${h}>`),
  ]
  await pool(headers, 8, async (h) => {
    const name = `probe-${h.replace(/\W/g, '_')}.cpp`
    writeFileSync(join(work, name), h.startsWith('<') ? `#include ${h}\n` : `#include "${h}"\n`)
    const reached = await deps(cxxCompiler, cxxFlags, join(work, name))
    if (!reached.length) throw new Error(`${cxxCompiler} could not preprocess ${h}`)
    for (const f of reached) if (!f.startsWith(work)) found.add(f)
  })
  found.add(`${spotpear}/clang-compat.h`)
}

const files = new Map<string, Uint8Array>()
for (const f of found) {
  const to = bundlePath(f)
  if (to && existsSync(f) && statSync(f).isFile()) files.set(to, readFileSync(f))
}
for (const h of readdirSync(clangHeaders).filter((f) => CLANG_HEADER.test(f))) {
  files.set(`/clang/include/${h}`, readFileSync(`${clangHeaders}/${h}`))
}
if (cxx) {
  files.set('/pxt/pxtconfig.h', new TextEncoder().encode(PXTCONFIG))
  files.set('/codal/spotpear_soc.h', new TextEncoder().encode(SOC_HEADER))
}
const libraries = (values.lib ?? []).map((f) => {
  const to = `/lib/${basename(f)}`
  files.set(to, readFileSync(f))
  return to
})
const gz = gzipSync(tar(files), { level: 9 })
writeFileSync(values.headers, gz)
const total = [...files.values()].reduce((n, d) => n + d.length, 0)
console.log(`${values.headers}: ${files.size} files, ${total} bytes, ${gz.length} bytes compressed`)

const C_SYSTEM = ['-isystem', '/clang/include', '-isystem', '/sys/newlib']
const cflags = [
  ...target.clang,
  '-nostdinc',
  '-I/fw',
  '-std=c99',
  '-Os',
  '-Wall',
  '-DNDEBUG',
  '-DNO_QSTR',
  '-DMICROPY_ENABLE_DYNRUNTIME',
  '-fno-common',
  '-U_FORTIFY_SOURCE',
  '-DMICROPY_FLOAT_IMPL=MICROPY_FLOAT_IMPL_FLOAT',
  ...C_SYSTEM,
]
const extra = { ...(intTypes ? {} : { intTypes }), ...(libraries.length ? { libraries } : {}) }
let info: NatmodFirmwareInfo | FirmwareInfo
if (cxx) {
  const list = readTableList(tablePath)
  info = {
    name: values.name,
    arch,
    abi: list.abi,
    table: list.entries,
    qstrs,
    config: {
      cxxflags: [
        ...target.clang,
        '-nostdinc',
        // The toolchain GCC's integer types, so names mangle as in the firmware (int32_t is a long).
        '-include',
        '/spotpear/clang-compat.h',
        '-I/pxt',
        // The runtime's headers as system headers: their own warnings would bury the extension's.
        '-isystem',
        '/codal',
        ...compatDirs.flatMap(({ to }) => ['-isystem', to]),
        '-std=gnu++11',
        '-Os',
        '-DNDEBUG',
        '-fwrapv',
        '-fno-rtti',
        '-fno-exceptions',
        '-fno-unwind-tables',
        '-fno-threadsafe-statics',
        '-fno-use-cxa-atexit',
        '-fno-common',
        '-Wall',
        '-Wno-unused-variable',
        '-Wno-unused-parameter',
        // MakeCode's pxtbase.h turns off GCC-only warnings by name.
        '-Wno-unknown-warning-option',
        // GCC, which MakeCode builds extensions with, only warns about narrowing in an initializer list.
        '-Wno-c++11-narrowing',
        '-isystem',
        '/sys/c++',
        '-isystem',
        '/sys/c++/target',
        '-isystem',
        '/sys/c++/backward',
        ...C_SYSTEM,
      ],
      cflags,
      ...extra,
    },
  }
  console.log(
    `${values.firmware}: ${arch}, ABI ${list.abi}, ${list.entries.length} table entries, ${qstrs.length} static qstrs`,
  )
} else {
  info = { name: values.name, arch, qstrs, config: { cflags, ...extra } }
  console.log(`${values.firmware}: ${info.arch}, ${info.qstrs.length} static qstrs`)
}
writeFileSync(values.firmware, JSON.stringify(info))

/**
 * function-table.txt: the ABI and the names of the entries, in order (see function-table.py).
 * @param path where function-table.txt is
 * @returns the ABI and the entry names
 */
function readTableList(path: string): { abi: number; entries: string[] } {
  let abi: number | undefined
  const entries: string[] = []
  for (const raw of readFileSync(path, 'utf8').split('\n')) {
    const line = raw.split('#')[0].trim()
    if (!line) continue
    if (line.startsWith('@abi')) abi = Number(line.split(/\s+/)[1])
    else entries.push(line.split('=')[0].trim())
  }
  if (abi === undefined || !Number.isInteger(abi)) throw new Error(`${path}: no @abi line`)
  return { abi, entries }
}
