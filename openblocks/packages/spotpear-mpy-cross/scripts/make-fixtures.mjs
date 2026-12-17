// Compile the test fixtures with the native mpy-cross of each MicroPython version: what the
// WebAssembly builds must reproduce byte for byte (test/byte-identity.test.js).
//
// Usage: node scripts/make-fixtures.mjs
//
// The native mpy-cross programs are built from the same pinned sources as the WebAssembly builds
// (the trees scripts/build-wasm.sh checked out under ~/.cache/spotpear/mpy-cross-wasm, or
// MPY_CROSS_WORK), with the host's C compiler. MPY_CROSS_1_18, MPY_CROSS_1_24 and MPY_CROSS_1_29 name
// other mpy-cross programs to use instead.
//
// For each case in test/fixtures/cases.json it writes test/fixtures/expected/<name>.mpy, or
// <name>.err (what mpy-cross printed) when the source does not compile.
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const pkg = path.dirname(path.dirname(new URL(import.meta.url).pathname))
const fixtures = path.join(pkg, 'test', 'fixtures')
const work = process.env.MPY_CROSS_WORK ?? path.join(os.homedir(), '.cache', 'spotpear', 'mpy-cross-wasm')

const nativeMpyCross = (version) => {
  const given = process.env[`MPY_CROSS_${version.replace('.', '_')}`]
  if (given) return given
  const tree = path.join(work, `micropython-${version}`)
  if (!fs.existsSync(path.join(tree, 'mpy-cross'))) {
    throw new Error(`no MicroPython ${version} sources in ${tree}: run scripts/build-wasm.sh first`)
  }
  // A fresh copy beside mpy-cross/ (the Makefile finds py/ at ../py), so the flags below always apply.
  const dir = path.join(tree, 'mpy-cross-native')
  fs.rmSync(dir, { recursive: true, force: true })
  const source = path.join(tree, 'mpy-cross')
  fs.cpSync(source, dir, { recursive: true, filter: (f) => !/^(build|mpy-cross)$/.test(path.relative(source, f)) })
  // setjmp for MicroPython's non-local returns, as in the WebAssembly build: MicroPython 1.18's x86-64
  // assembler version crashes on any Python error when built by current GCC. Neither changes the .mpy files.
  // GCC 14+ makes the string warning an error under MicroPython's -Werror.
  execFileSync(
    'make',
    ['-C', dir, '-j4', 'CWARN=-Wall -Wno-unterminated-string-initialization', 'CFLAGS_EXTRA=-DMICROPY_NLR_SETJMP=1'],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  )
  for (const candidate of ['build/mpy-cross', 'mpy-cross']) {
    if (fs.existsSync(path.join(dir, candidate))) return path.join(dir, candidate)
  }
  throw new Error(`make built no mpy-cross in ${dir}`)
}

// The same mpy-cross arguments as src/index.ts gives the WebAssembly build (but the heap size).
export const mpyCrossArgs = ({ file = 'main.py', march, emit = 'bytecode', optimize = 0 }) => [
  `-O${optimize}`,
  '-s',
  file,
  ...(march ? [`-march=${march}`] : []),
  ...(emit === 'bytecode' ? [] : ['-X', `emit=${emit}`]),
]

const cases = JSON.parse(fs.readFileSync(path.join(fixtures, 'cases.json'), 'utf8'))
const programs = {}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mpy-cross-fixtures-'))
const expectedDir = path.join(fixtures, 'expected')
fs.rmSync(expectedDir, { recursive: true, force: true })
fs.mkdirSync(expectedDir)

for (const { name, src, options } of cases) {
  programs[options.micropython] ??= nativeMpyCross(options.micropython)
  // The source sits at the path named by `file`, as src/index.ts puts it, since errors found while
  // parsing name the input path rather than the -s name.
  const file = options.file ?? 'main.py'
  const dir = fs.mkdtempSync(path.join(tmp, 'case-'))
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
  fs.copyFileSync(path.join(fixtures, 'src', src), path.join(dir, file))
  const out = path.join(tmp, `${name}.mpy`)
  const result = spawnSync(programs[options.micropython], [...mpyCrossArgs(options), '-o', out, file], {
    cwd: dir,
    encoding: 'utf8',
  })
  if (result.status === 0) {
    fs.copyFileSync(out, path.join(expectedDir, `${name}.mpy`))
  } else {
    fs.writeFileSync(path.join(expectedDir, `${name}.err`), result.stdout + result.stderr)
  }
  console.log(`${result.status === 0 ? 'mpy' : 'err'}  ${name}`)
}
fs.rmSync(tmp, { recursive: true })
