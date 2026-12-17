import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { BuildError, buildNativeModule } from '../src/build.ts'
import { createWasiClang, type Clang } from '../src/clang.ts'
import { SPOTPEAR_RELOC_ABI } from '../src/mpy-ld.ts'
import { firmware, fixture, fixtureText, pocFirmware, relocations } from './helpers.ts'

const IR_LIKE = `namespace pybitInfrared {
//%
int irCode(){ return 0; }

//%
int readPulseIn(int status){ return status; }
}
`

/**
 * A clang that hands back the GCC-built objects, to test everything around the compiler.
 * @param calls receives the arguments of each run
 * @returns the stand-in compiler
 */
function gccObjects(calls: string[][]): Clang {
  return {
    run(args, inputs, outputs) {
      calls.push(args)
      expect(Object.keys(inputs)).toContain('/work/src/IR.cpp')
      const out = outputs[0]
      const obj = fixture(out.endsWith('module.o') ? 'gcc-pybit/module.o' : 'gcc-pybit/bridge.o')
      return Promise.resolve({ exitCode: 0, stderr: '', outputs: { [out]: obj } })
    },
  }
}

describe('buildNativeModule', () => {
  test('compiles the glue and the bridge unit and links them', async () => {
    const calls: string[][] = []
    const r = await buildNativeModule({
      cpp: { 'IR.cpp': IR_LIKE },
      module: 'pybit_infrared',
      firmware: pocFirmware,
      clang: gccObjects(calls),
    })
    expect(r.mpy).toEqual(fixture('gcc-pybit/pybit_infrared.mpy'))
    expect(r.functions.map((f) => f.python)).toEqual(['ir_code', 'read_pulse_in'])
    expect(calls.map((c) => [c[0], c.at(-3), c.at(-1)])).toEqual([
      ['clang', '/work/module.c', '/work/out/module.o'],
      ['clang++', '/work/units/IR.cpp', '/work/out/u0.o'],
    ])
    expect(calls[0]).toContain('-DMP_CONFIGFILE=<pybit_infrared.config.h>')
    expect(r.sources.units['IR.cpp']).toContain('#include "/work/src/IR.cpp"')
    expect(Object.keys(r.objects)).toEqual(['module.c', 'IR.cpp'])
  })

  test('compiles each .cpp file on its own, with the bridge of the functions it defines', async () => {
    const calls: string[][] = []
    const units: Record<string, string> = {}
    // A compiler that keeps the units it is given and fails on nn.cpp, the last.
    const clang: Clang = {
      run(args, inputs, outputs) {
        calls.push(args)
        const src = args.at(-3) ?? ''
        if (src.startsWith('/work/units/')) units[src] = String(inputs[src])
        const ok = !src.endsWith('nn.cpp')
        return Promise.resolve({
          exitCode: ok ? 0 : 1,
          stderr: '',
          outputs: ok ? { [outputs[0]]: new Uint8Array() } : {},
        })
      },
    }
    const cpp = {
      'a.cpp': fixtureText('per-file/src/a.cpp'),
      'b.cpp': fixtureText('per-file/src/b.cpp'),
      'counter.cpp': fixtureText('per-file/src/counter.cpp'),
      'nn.cpp': fixtureText('per-file/src/nn.cpp'),
      'nn.h': fixtureText('per-file/src/nn.h'),
      'shared.h': fixtureText('per-file/src/shared.h'),
    }
    await expect(buildNativeModule({ cpp, module: 'perfile', firmware, clang })).rejects.toThrow(
      'clang failed on nn.cpp',
    )
    expect(calls.map((c) => c.at(-3))).toEqual([
      '/work/module.c',
      '/work/units/a.cpp',
      '/work/units/b.cpp',
      '/work/units/counter.cpp',
      '/work/units/nn.cpp',
    ])
    // Each unit includes its own file only (nn.cpp keeps its body: nn.h is not included before it), then the
    // bridge of the functions that file defines.
    for (const [unit, text] of Object.entries(units)) {
      const includes = [...text.matchAll(/#include "([^"]+)"/g)].map((m) => m[1])
      expect(includes).toEqual([unit.replace('/work/units/', '/work/src/')])
    }
    expect(units['/work/units/a.cpp']).toContain('spotpear_perfile_from_a(')
    expect(units['/work/units/a.cpp']).toContain('spotpear_perfile_clamp(')
    expect(units['/work/units/a.cpp']).not.toContain('spotpear_perfile_from_b(')
    expect(units['/work/units/b.cpp']).toContain('spotpear_perfile_from_b(')
    expect(units['/work/units/nn.cpp']).not.toContain('extern "C"')
  })

  test('leaves out a second function with the same Python name', async () => {
    const r = await buildNativeModule({
      cpp: { 'IR.cpp': `${IR_LIKE}namespace other {\n//%\nint irCode(){ return 1; }\n}\n` },
      module: 'pybit_infrared',
      firmware: pocFirmware,
      clang: gccObjects([]),
    })
    expect(r.functions.map((f) => f.python)).toEqual(['ir_code', 'read_pulse_in'])
    expect(r.warnings).toContain('IR.cpp: skipped other::irCode (same Python name as pybitInfrared::irCode)')
    expect(r.skipped).toEqual([{ file: 'IR.cpp', namespace: 'other', name: 'irCode', types: [], reason: 'name' }])
  })

  test('leaves out internal helpers without counting them as missing', async () => {
    const r = await buildNativeModule({
      cpp: { 'IR.cpp': `${IR_LIKE}namespace pybitInfrared {\n//%\nvoid stub(void *a) {}\n}\n` },
      module: 'pybit_infrared',
      firmware: pocFirmware,
      clang: gccObjects([]),
    })
    expect(r.skipped.map((s) => [s.name, s.reason])).toEqual([['stub', 'internal']])
    expect(r.warnings).toContain(
      "IR.cpp: left out pybitInfrared::stub (a void * parameter: an internal helper MakeCode's TypeScript cannot call)",
    )
  })

  test("binds the module to a SpotPear firmware's function table", async () => {
    const calls: string[][] = []
    const r = await buildNativeModule({
      cpp: { 'IR.cpp': IR_LIKE },
      module: 'pybit_infrared',
      firmware,
      clang: gccObjects(calls),
    })
    expect(relocations(r.mpy)[0]).toEqual({ op: SPOTPEAR_RELOC_ABI, arg: 1 })
    expect(r.externsUsed).toEqual([
      '_ZN5codal28system_timer_current_time_usEv',
      '_ZN5codal8NRF52Pin15getDigitalValueEv',
      'uBit',
    ])
    // MakeCode's own pxt.h, as MakeCode compiles an extension for the micro:bit V2.
    expect(calls[1]).toEqual(
      expect.arrayContaining(['-I/pxt', '-DMICROBIT_CODAL=1', '-DMICROBIT_DAL_FIBER_USER_DATA=1']),
    )
  })

  test('reports compiler errors', async () => {
    const failing: Clang = {
      run: () => Promise.resolve({ exitCode: 1, stderr: 'IR.cpp:3: error: oops', outputs: {} }),
    }
    await expect(
      buildNativeModule({ cpp: { 'IR.cpp': IR_LIKE }, module: 'm', firmware, clang: failing }),
    ).rejects.toThrow(BuildError)
  })

  test('needs a //% function', async () => {
    await expect(
      buildNativeModule({ cpp: { 'a.cpp': 'int f() { return 1; }' }, module: 'm', firmware, clang: gccObjects([]) }),
    ).rejects.toThrow('no //% functions')
  })
})

// The whole route with the real compiler: clang.wasm (tools/makecode-import/clang-wasm/build.sh),
// the header bundle (scripts/make-headers.ts, spotpear-microbit-abi1.headers.tar.gz) and an extension's C++. Set all three to run it:
// NATIVE_BUILD_CLANG_WASM, NATIVE_BUILD_HEADERS, NATIVE_BUILD_CPP (the Pybit's IR.cpp).
const {
  NATIVE_BUILD_CLANG_WASM: clangWasm,
  NATIVE_BUILD_HEADERS: headers,
  NATIVE_BUILD_CPP: cppFile,
  NATIVE_BUILD_OUT: outFile,
} = process.env

describe('buildNativeModule with clang.wasm', () => {
  test.skipIf(!clangWasm || !headers || !cppFile)('builds the Pybit IR.cpp into a native module', async () => {
    const clang = createWasiClang({
      wasm: () => Promise.resolve(readFileSync(clangWasm ?? '')),
      headers: () => Promise.resolve(readFileSync(headers ?? '')),
    })
    const cpp = { 'IR.cpp': readFileSync(cppFile ?? '', 'utf8') }
    const t0 = performance.now()
    const r = await buildNativeModule({ cpp, module: 'pybit_infrared', firmware, clang })
    const t1 = performance.now()
    await buildNativeModule({ cpp, module: 'pybit_infrared', firmware, clang })
    const t2 = performance.now()
    console.log(`first build ${Math.round(t1 - t0)} ms, second ${Math.round(t2 - t1)} ms, ${r.mpy.length} bytes`)
    console.log(r.warnings.join('\n'))
    expect(r.functions.map((f) => f.python)).toEqual(['ir_code', 'read_pulse_in'])
    expect(r.externsUsed).toEqual([
      '_ZN3pxt4uBitE',
      '_ZN5codal28system_timer_current_time_usEv',
      '_ZN5codal8NRF52Pin15getDigitalValueEv',
    ])
    if (outFile) writeFileSync(outFile, r.mpy)
  })

  test.skipIf(!clangWasm || !headers)("builds an extension whose .cpp has its header's include guard", async () => {
    const clang = createWasiClang({
      wasm: () => Promise.resolve(readFileSync(clangWasm ?? '')),
      headers: () => Promise.resolve(readFileSync(headers ?? '')),
    })
    // In one translation unit nn.cpp would vanish behind nn.h's guard, which a.cpp includes first, and relu()
    // would be undefined (pxt-neural-network's NNUtils.cpp); compiled one unit per file, it links.
    const files = ['a.cpp', 'b.cpp', 'counter.cpp', 'nn.cpp', 'nn.h', 'shared.h']
    const cpp = Object.fromEntries(files.map((f) => [f, fixtureText(`per-file/src/${f}`)]))
    const r = await buildNativeModule({ cpp, module: 'perfile', firmware, clang })
    expect(r.functions.map((f) => f.python)).toEqual(['from_a', 'clamp', 'from_b'])
    expect(Object.keys(r.objects)).toEqual(['module.c', 'a.cpp', 'b.cpp', 'counter.cpp', 'nn.cpp'])
    expect(r.objects['a.cpp']).toEqual(fixture('per-file/arm/a.o'))
    expect(r.objects['nn.cpp']).toEqual(fixture('per-file/arm/nn.o'))
  })
})
