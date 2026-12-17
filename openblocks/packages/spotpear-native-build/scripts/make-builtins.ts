// Compiles LLVM's compiler-rt builtins (64-bit integer division and shifts, software floating point,
// quad precision for RISC-V's long double, ...) and the maths library's long double functions over the
// double ones for one of our ESP32 chips with clang.wasm, into a static library for the header bundle
// (make-esp.ts --lib). Native modules link it instead of the ESP-IDF toolchain's libgcc.a, so the
// browser download carries no GPL file: compiler-rt is Apache-2.0 with LLVM exceptions.
//
// node --experimental-strip-types scripts/make-builtins.ts --arch rv32imc \
//   --clang-wasm ~/.cache/spotpear/clang-wasm-riscv/out/clang.wasm \
//   --clang-headers ~/.cache/spotpear/clang-wasm-riscv/out/clang-resource-headers \
//   --src ~/.cache/spotpear/clang-wasm-riscv/llvm-src/compiler-rt/lib/builtins \
//   --out libclang_rt.builtins-rv32imc.a
//
// --chip esp32p4 (scripts/esp-targets.ts) instead of --arch builds them for that chip's flags; its
// `builtins` names the library (one per distinct set of flags: esp32, esp32s2, xtensawin for the S3,
// rv32imc, and rv32imafc for the hard-float ABI).
//
// libgcc's RISC-V 64-bit division also cannot link into a native module at all: it reaches its
// __clz_tab with absolute (lui/addi) addresses, which a .mpy cannot relocate.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { createWasiClang } from '../src/clang.ts'
import { readArchive } from '../src/mpy-ld-v6.ts'
import { tar } from './bundle.ts'
import { espChip, espTarget } from './esp-targets.ts'

// What C compiled for these chips can call: 64-bit and 32-bit integer helpers, single and double
// precision floating point (the C3 has no FPU, the S3 one for single precision without division),
// and complex multiplication and division.
export const BUILTINS = [
  'ashldi3 ashrdi3 lshrdi3 divdi3 moddi3 udivdi3 umoddi3 udivmoddi4 divmoddi4 muldi3 mulodi4 negdi2',
  'cmpdi2 ucmpdi2 clzdi2 ctzdi2 popcountdi2 paritydi2 ffsdi2 bswapdi2',
  'clzsi2 ctzsi2 popcountsi2 paritysi2 ffssi2 bswapsi2 divsi3 modsi3 udivsi3 umodsi3 udivmodsi4',
  'divmodsi4 mulosi4',
  'addsf3 subsf3 mulsf3 divsf3 negsf2 comparesf2 fixsfsi fixunssfsi fixsfdi fixunssfdi floatsisf',
  'floatunsisf floatdisf floatundisf powisf2',
  'adddf3 subdf3 muldf3 divdf3 negdf2 comparedf2 fixdfsi fixunsdfsi fixdfdi fixunsdfdi floatsidf',
  'floatunsidf floatdidf floatundidf extendsfdf2 truncdfsf2 powidf2',
  'mulsc3 muldc3 divsc3 divdc3',
  // The rounding mode and inexact flag of software floating point: round to nearest, no flags.
  'fp_mode',
]
  .join(' ')
  .split(' ')

// long double is IEEE quad precision on RISC-V (ilp32 and ilp32f), the 64-bit double on Xtensa. On RISC-V its
// arithmetic and conversions are these builtins, with the 128-bit integer helpers they use; clang compiles them for
// rv32 with -fforce-enable-int128 (compiler-rt builds them only where __int128 exists).
export const QUAD_BUILTINS = [
  'addtf3 subtf3 multf3 divtf3 comparetf2 extenddftf2 extendsftf2 trunctfdf2 trunctfsf2 powitf2',
  'fixtfsi fixunstfsi fixtfdi fixunstfdi floatsitf floatunsitf floatditf floatunditf',
  'ashlti3 lshrti3 clzti2',
]
  .join(' ')
  .split(' ')

// The maths library's long double functions (sinl, roundl...) as calls of the double ones, which the firmware's
// function table has: an extension's long double maths runs in double precision. Each is a member of its own, so a
// module takes only those it calls. The name, then the C of its parameters and of the call's arguments.
const UNARY = 'sqrt exp log log10 log2 sin cos tan asin acos atan floor ceil round trunc fabs'.split(' ')
const BINARY = 'pow atan2 fmod fmin fmax hypot'.split(' ')
export const LONG_DOUBLE_MATH: [string, string][] = [
  ...UNARY.map((f): [string, string] => [
    `${f}l`,
    `double ${f}(double);\nlong double ${f}l(long double x) { return ${f}((double)x); }\n`,
  ]),
  ...BINARY.map((f): [string, string] => [
    `${f}l`,
    `double ${f}(double, double);\nlong double ${f}l(long double x, long double y) { return ${f}((double)x, (double)y); }\n`,
  ]),
  ['lroundl', 'long lround(double);\nlong lroundl(long double x) { return lround((double)x); }\n'],
]
/** What the long double functions call: the firmware's double functions (function-table.txt). */
const LIBM = new Set([...UNARY, ...BINARY, 'lround'])

// clang's own headers the builtins include.
const CLANG_HEADER = /^(std\w*|__std\w*|__float_\w+|float|limits)\.h$/

/**
 * A System V ar archive, as GNU ar writes it with D (no dates, owners or symbol index: mpy_ld reads
 * the members' symbol tables itself).
 * @param members file name (at most 15 characters) and bytes, in order
 * @returns the archive's bytes
 */
export function arArchive(members: [string, Uint8Array][]): Uint8Array {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = [enc.encode('!<arch>\n')]
  for (const [name, data] of members) {
    if (name.length > 15) throw new Error(`member name too long for an ar header: ${name}`)
    const header =
      `${name}/`.padEnd(16) +
      '0'.padEnd(12) +
      '0'.padEnd(6) +
      '0'.padEnd(6) +
      '644'.padEnd(8) +
      String(data.length).padEnd(10) +
      '`\n'
    parts.push(enc.encode(header), data)
    if (data.length % 2) parts.push(enc.encode('\n'))
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

const { values } = parseArgs({
  options: {
    arch: { type: 'string' },
    chip: { type: 'string' },
    'clang-wasm': { type: 'string' },
    'clang-headers': { type: 'string' },
    src: { type: 'string' },
    out: { type: 'string' },
  },
})
const { arch, chip, 'clang-wasm': clangWasm, 'clang-headers': clangHeaders, src, out } = values
if (!(arch || chip) || (arch && chip) || !clangWasm || !clangHeaders || !src || !out) {
  throw new Error(
    'usage: make-builtins.ts --arch ARCH | --chip CHIP --clang-wasm F --clang-headers DIR --src DIR --out F.a',
  )
}
const target = chip ? espChip(chip) : espTarget(arch ?? '')

const files = new Map<string, Uint8Array>()
for (const h of readdirSync(clangHeaders).filter((f) => CLANG_HEADER.test(f))) {
  files.set(`/clang/include/${h}`, readFileSync(`${clangHeaders}/${h}`))
}
for (const f of readdirSync(src).filter((f) => /\.(h|inc)$/.test(f)))
  files.set(`/rt/${f}`, readFileSync(`${src}/${f}`))
// int_math.h includes these, though the builtins only use clang's __builtin functions.
files.set('/rt-sys/math.h', new Uint8Array(0))
files.set('/rt-sys/stdlib.h', new Uint8Array(0))
const clang = createWasiClang({
  wasm: () => Promise.resolve(readFileSync(clangWasm)),
  headers: () => Promise.resolve(gzipSync(tar(files))),
})

const flags = [
  ...target.clang,
  '-nostdinc',
  '-I/rt',
  '-isystem',
  '/clang/include',
  '-isystem',
  '/rt-sys',
  '-ffreestanding',
  '-std=c11',
  '-Os',
  '-fvisibility=hidden',
  '-DNDEBUG',
]
const quad = target.arch === 'rv32imc'
const members: [string, Uint8Array][] = []
const t0 = performance.now()
/**
 * Compiles one member of the library.
 * @param name the member's name, without .o
 * @param source its C
 * @param extra flags for it alone
 */
async function compile(name: string, source: Uint8Array | string, extra: string[] = []): Promise<void> {
  const input = `/work/${name}.c`
  const output = `/work/${name}.o`
  const r = await clang.run(['clang', ...flags, ...extra, '-c', input, '-o', output], { [input]: source }, [output])
  const obj = r.outputs[output] as Uint8Array | undefined
  if (r.exitCode !== 0 || !obj) throw new Error(`${name}.c: clang failed (exit ${r.exitCode})\n${r.stderr}`)
  if (r.stderr.trim()) console.warn(`${name}.c: ${r.stderr.trim()}`)
  members.push([`${name}.o`, obj])
}
for (const name of BUILTINS) await compile(name, readFileSync(`${src}/${name}.c`))
if (quad) {
  for (const name of QUAD_BUILTINS) await compile(name, readFileSync(`${src}/${name}.c`), ['-fforce-enable-int128'])
}
for (const [name, source] of LONG_DOUBLE_MATH) await compile(name, source)
const archive = arArchive(members)
// Each member's needs are met inside the library, so a module never fails on a builtin's builtin; the long double
// functions call the firmware's double ones.
const parsed = readArchive(out, archive)
const defined = new Set(parsed.flatMap((m) => [...m.defs]))
const missing = parsed.flatMap((m) =>
  [...m.undefs].filter((u) => !defined.has(u) && !LIBM.has(u)).map((u) => `${m.name}: ${u}`),
)
if (missing.length) throw new Error(`symbols the library does not define:\n${missing.join('\n')}`)
writeFileSync(out, archive)
console.log(`${out}: ${members.length} objects, ${archive.length} bytes, ${Math.round(performance.now() - t0)} ms`)
