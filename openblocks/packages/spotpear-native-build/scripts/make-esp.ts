// Describes one of our ESP32 firmwares for native C modules: the header bundle the browser downloads
// (MicroPython's py/ headers of the firmware's tree, newlib's C headers from the ESP-IDF toolchain and
// clang's freestanding headers, as a .tar.gz, and with --lib static libraries such as make-builtins.ts's
// compiler-rt builtins, under /lib) and the firmware JSON (arch, static qstrs, clang flags, libraries).
// Plain C only: there is no CODAL-shaped runtime for the ESP32 yet.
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
// The headers are those the ESP-IDF's GCC (the firmware's compiler) reaches from py/dynruntime.h and
// the usual C headers, and every header of py/.
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, posix, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import type { NatmodFirmwareInfo } from '../src/natmod.ts'
import { configHeaderV6 } from '../src/qstr.ts'
import { deps, tar } from './bundle.ts'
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

const files = new Map<string, Uint8Array>()
for (const f of found) {
  const to = bundlePath(f)
  if (to && existsSync(f) && statSync(f).isFile()) files.set(to, readFileSync(f))
}
for (const h of readdirSync(clangHeaders).filter((f) => CLANG_HEADER.test(f))) {
  files.set(`/clang/include/${h}`, readFileSync(`${clangHeaders}/${h}`))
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

const info: NatmodFirmwareInfo = {
  name: values.name,
  arch,
  qstrs,
  config: {
    cflags: [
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
      '-isystem',
      '/clang/include',
      '-isystem',
      '/sys/newlib',
    ],
    ...(intTypes ? {} : { intTypes }),
    ...(libraries.length ? { libraries } : {}),
  },
}
writeFileSync(values.firmware, JSON.stringify(info))
console.log(`${values.firmware}: ${info.arch}, ${info.qstrs.length} static qstrs`)
