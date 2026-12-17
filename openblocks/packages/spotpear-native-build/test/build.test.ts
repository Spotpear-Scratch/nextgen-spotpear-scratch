import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { BuildError, buildNativeModule } from '../src/build.ts'
import { createWasiClang, type Clang } from '../src/clang.ts'
import { SPOTPEAR_RELOC_ABI } from '../src/mpy-ld.ts'
import { firmware, fixture, pocFirmware, relocations } from './helpers.ts'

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
      const obj = fixture(out.endsWith('bridge.o') ? 'gcc-pybit/bridge.o' : 'gcc-pybit/module.o')
      return Promise.resolve({ exitCode: 0, stderr: '', outputs: { [out]: obj } })
    },
  }
}

describe('buildNativeModule', () => {
  test('compiles the bridge and the glue and links them', async () => {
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
      ['clang++', '/work/bridge.cpp', '/work/out/bridge.o'],
      ['clang', '/work/module.c', '/work/out/module.o'],
    ])
    expect(calls[1]).toContain('-DMP_CONFIGFILE=<pybit_infrared.config.h>')
    expect(r.sources.bridge).toContain('#include "/work/src/IR.cpp"')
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
    expect(calls[0]).toEqual(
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
})
