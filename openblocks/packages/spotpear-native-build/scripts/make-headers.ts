// Writes the header bundle the browser downloads to compile extension C++: every header in
// the firmware's include directories (CODAL, nrfx, the nRF5 SDK) and what they reach,
// MicroPython's py/dynruntime.h, the C and C++ standard headers, MakeCode's own runtime
// headers (pxt.h and the headers it includes) and clang's freestanding headers, as a .tar.gz.
//
// node --experimental-strip-types scripts/make-headers.ts --tree mpmb \
//   --gcc ~/.local/arm-gnu/gcc-arm-none-eabi-10.3-2021.10 --clang-headers clang-wasm/out/clang-resource-headers \
//   --spotpear ../../../tools/makecode-import/cpp --pxt pxt-headers --out spotpear-microbit-abi1.headers.tar.gz
//
// The set of headers is found with ARM GCC's -M (the compiler the firmware is built with), one
// probe per header of each include directory, so an extension can include any of them.
// --pxt is a folder with MakeCode's pxt.h, pxtcore.h and platform.h (microsoft/pxt-microbit
// libs/core) and pxtbase.h and configkeys.h (microsoft/pxt-common-packages libs/base); they go
// to /pxt, with an empty pxtconfig.h (MakeCode generates it from an extension's settings).
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, resolve } from 'node:path'
import { parseArgs, promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import { configHeader } from '../src/qstr.ts'

const run = promisify(execFile)
const { values } = parseArgs({
  options: {
    tree: { type: 'string' },
    gcc: { type: 'string' },
    'clang-headers': { type: 'string' },
    spotpear: { type: 'string' },
    pxt: { type: 'string' },
    out: { type: 'string' },
  },
})
if (!values.tree || !values.gcc || !values['clang-headers'] || !values.spotpear || !values.pxt || !values.out) {
  throw new Error(
    'usage: make-headers.ts --tree DIR --gcc DIR --clang-headers DIR --spotpear DIR --pxt DIR --out FILE.tar.gz',
  )
}
const tree = resolve(values.tree)
const gcc = resolve(values.gcc)
const clangHeaders = resolve(values['clang-headers'])
// clang-compat.h (GCC's types for clang).
const spotpear = resolve(values.spotpear)
const SPOTPEAR_HEADERS = ['clang-compat.h']
const pxtDir = resolve(values.pxt)
const PXT_HEADERS = ['pxt.h', 'pxtcore.h', 'platform.h', 'pxtbase.h', 'configkeys.h']
const cxxInclude = `${gcc}/arm-none-eabi/include/c++/10.3.1`
const newlib = `${gcc}/arm-none-eabi/include`
const gccOwn = `${gcc}/lib/gcc/arm-none-eabi/10.3.1/`

// Headers of other Nordic chips (nrfx's mdk folder has them all): never reached on the nRF52833.
const OTHER_CHIP = /nrf(51|52805|52810|52811|52820|52832|52840|5340|91)/i
const STD_C = [
  'stdint.h',
  'inttypes.h',
  'stdbool.h',
  'stddef.h',
  'stdarg.h',
  'stdlib.h',
  'string.h',
  'math.h',
  'stdio.h',
  'limits.h',
  'ctype.h',
  'assert.h',
  'errno.h',
  'float.h',
  'time.h',
  'strings.h',
  'alloca.h',
]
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
// clang's headers a freestanding Cortex-M compile can reach (the rest are other CPUs' intrinsics).
const CLANG_HEADER =
  /^(std\w*|__std\w*|__float_\w+|float|limits|iso646|inttypes|varargs|tgmath|arm_acle|arm_cmse)\.h$/

/**
 * CODAL's compiler flags, from the CMake build of the firmware.
 * @returns the defines, include paths and flags, with host paths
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
    (f) => !f.startsWith('-Wl,'),
  )
}

async function deps(compiler: string, flags: string[], source: string): Promise<string[]> {
  try {
    const { stdout } = await run(compiler, [...flags, '-M', '-MG', source], { maxBuffer: 1 << 26 })
    return stdout
      .replace(/\\\n/g, ' ')
      .split(/\s+/)
      .filter((f) => f.startsWith('/') && !f.endsWith(':'))
  } catch {
    return []
  }
}

async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items]
  await Promise.all(
    Array.from({ length: n }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item)
    }),
  )
}

/**
 * Where a host header goes in the bundle.
 * @param file a host path
 * @returns the bundle path, or null for GCC's own headers, which clang's replace
 */
function bundlePath(file: string): string | null {
  const f = posix.normalize(file)
  if (f.startsWith(`${spotpear}/`)) return `/spotpear/${f.slice(spotpear.length + 1)}`
  if (f.startsWith(`${pxtDir}/`)) return `/pxt/${f.slice(pxtDir.length + 1)}`
  if (f.startsWith(`${tree}/`)) return `/fw/${f.slice(tree.length + 1)}`
  if (f.startsWith(`${cxxInclude}/`)) return `/sys/c++/${f.slice(cxxInclude.length + 1)}`
  if (f.startsWith(gccOwn)) return null
  if (f.startsWith(`${newlib}/`)) return `/sys/newlib/${f.slice(newlib.length + 1)}`
  throw new Error(`header outside the known trees: ${f}`)
}

function tar(files: Map<string, Uint8Array>): Uint8Array {
  const chunks: Uint8Array[] = []
  const enc = new TextEncoder()
  for (const [path, data] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const header = new Uint8Array(512)
    const put = (s: string, o: number) => header.set(enc.encode(s), o)
    let name = path.replace(/^\//, '')
    let prefix = ''
    if (name.length > 100) {
      const cut = name.lastIndexOf('/', 155)
      prefix = name.slice(0, cut)
      name = name.slice(cut + 1)
    }
    put(name, 0)
    put('0000644\0', 100)
    put('0000000\0', 108)
    put('0000000\0', 116)
    put(`${data.length.toString(8).padStart(11, '0')}\0`, 124)
    put('00000000000\0', 136)
    put('        ', 148)
    put('0', 156)
    put('ustar\0' + '00', 257)
    put(prefix, 345)
    const sum = header.reduce((a, b) => a + b, 0)
    put(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
    chunks.push(header, data, new Uint8Array((512 - (data.length % 512)) % 512))
  }
  chunks.push(new Uint8Array(1024))
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let o = 0
  for (const c of chunks) {
    out.set(c, o)
    o += c.length
  }
  return out
}

const PXTCONFIG = "// pxtconfig.h: MakeCode generates it from an extension's settings; none are used here.\n"
const work = mkdtempSync(join(tmpdir(), 'native-headers-'))
writeFileSync(join(work, 'pxtconfig.h'), PXTCONFIG)
const codal = codalFlags()
const cxxFlags = [`-I${pxtDir}`, `-I${work}`, '-DMICROBIT_CODAL=1', '-DMICROBIT_DAL_FIBER_USER_DATA=1', ...codal]
const probes: { compiler: string; flags: string[]; source: string; header?: string }[] = []
const probe = (name: string, text: string, cxx: boolean, header?: string) => {
  const source = join(work, name)
  writeFileSync(source, text)
  probes.push({
    compiler: `${gcc}/bin/arm-none-eabi-${cxx ? 'g++' : 'gcc'}`,
    flags: cxx ? cxxFlags : cFlags,
    source,
    header,
  })
}

writeFileSync(join(work, 'probe.config.h'), configHeader([], [], 'armv7em'))
const cFlags = [
  `-I${tree}/lib/micropython`,
  `-I${work}`,
  '-mcpu=cortex-m4',
  '-mthumb',
  '-mfloat-abi=softfp',
  '-DMICROPY_ENABLE_DYNRUNTIME',
  '-DNO_QSTR',
  '-DMP_CONFIGFILE=<probe.config.h>',
]
probe('dynruntime.c', '#include "py/dynruntime.h"\n', false)
probe('std.c', STD_C.map((h) => `#include <${h}>\n`).join(''), false)
probe('std.cpp', STD_CXX.map((h) => `#include <${h}>\n`).join(''), true)
probe('pxt.cpp', '#include "pxt.h"\n', true)
const includeDirs = codal.filter((f) => f.startsWith(`-I${tree}/`)).map((f) => f.slice(2))
for (const dir of new Set(includeDirs)) {
  if (!existsSync(dir)) continue
  for (const h of readdirSync(dir).filter((f) => f.endsWith('.h') && !OTHER_CHIP.test(f))) {
    probe(`${dir.replace(/\W/g, '_')}_${h}.cpp`, `#include "${h}"\n`, true, `${dir}/${h}`)
  }
}

const found = new Set<string>()
await pool(probes, 12, async (p) => {
  // A header that does not preprocess alone (it needs another one first) is still bundled.
  if (p.header) found.add(p.header)
  for (const f of await deps(p.compiler, p.flags, p.source)) if (!f.startsWith(work)) found.add(f)
})

const files = new Map<string, Uint8Array>()
for (const f of found) {
  const to = bundlePath(f)
  if (to && existsSync(f) && statSync(f).isFile()) files.set(to, readFileSync(f))
}
for (const h of SPOTPEAR_HEADERS) files.set(`/spotpear/${h}`, readFileSync(`${spotpear}/${h}`))
for (const h of PXT_HEADERS) files.set(`/pxt/${h}`, readFileSync(`${pxtDir}/${h}`))
files.set('/pxt/pxtconfig.h', new TextEncoder().encode(PXTCONFIG))
for (const h of readdirSync(clangHeaders).filter((f) => CLANG_HEADER.test(f))) {
  files.set(`/clang/include/${h}`, readFileSync(`${clangHeaders}/${h}`))
}

const raw = tar(files)
const gz = gzipSync(raw, { level: 9 })
// The bundle is byte-reproducible: sorted entries, fixed mode/owner/mtime in the tar, and a gzip
// header with mtime 0 and no file name. zlib writes the build machine's OS in byte 9 (10 on
// Windows), so it is fixed to 3 (Unix).
gz[9] = 3
writeFileSync(values.out, gz)
const total = [...files.values()].reduce((n, d) => n + d.length, 0)
console.log(`${values.out}: ${files.size} headers, ${total} bytes, ${gz.length} bytes compressed`)
