import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { BuildError } from '../src/build.ts'
import { createWasiClang, type Clang } from '../src/clang.ts'
import { LinkErrorV6 } from '../src/mpy-ld-v6.ts'
import { buildCModule, type NatmodFirmwareInfo } from '../src/natmod.ts'
import { fixture, fixtureText } from './helpers.ts'

const esp32s3 = JSON.parse(
  readFileSync(fileURLToPath(new URL('../firmware/spotpear-esp32s3-mp1.24.json', import.meta.url)), 'utf8'),
) as NatmodFirmwareInfo

/**
 * A clang that answers each compile with a prepared object, in order (no WebAssembly needed).
 * @param objects the object for each compile, in order
 * @returns the fake compiler and the commands it was given
 */
function fakeClang(objects: Uint8Array[]): Clang & { calls: string[][] } {
  const calls: string[][] = []
  return {
    calls,
    run(args, _inputs, outputs) {
      calls.push(args)
      const obj = objects[calls.length - 1]
      return Promise.resolve({ exitCode: 0, stderr: '', outputs: { [outputs[0]]: obj } })
    },
  }
}

// Objects that the Xtensa clang.wasm (tools/makecode-import/clang-wasm/build.sh xtensa) made from
// MicroPython's features1 example and from uselib.c with its static library libtwo.a (lib_a.c, lib_b.c
// and lib_c.c), and the .mpy files that mpy_ld.py 1.29 with mpy_ld-1.29-clang.patch made of them.
describe('buildCModule', () => {
  test('compiles each .c file with the firmware flags and links like mpy_ld.py', async () => {
    const clang = fakeClang([fixture('xtensa-clang/features1.o')])
    const r = await buildCModule({
      sources: { 'features1.c': fixtureText('xtensa-gcc/features1.c') },
      module: 'features1',
      firmware: esp32s3,
      clang,
    })
    expect(r.config).toBe(fixtureText('xtensa-gcc/features1.config.h'))
    expect(r.mpy).toEqual(fixture('xtensa-clang/features1.mpy'))
    expect(clang.calls[0]).toEqual([
      'clang',
      ...esp32s3.config.cflags,
      '-I/work',
      '-I/work/src',
      '-DMP_CONFIGFILE=<features1.config.h>',
      '-c',
      '/work/src/features1.c',
      '-o',
      '/work/out/0.o',
    ])
  })

  test('takes what the module needs from a static library, and only that', async () => {
    const r = await buildCModule({
      sources: { 'uselib.c': fixtureText('xtensa-clang/uselib.c') },
      module: 'uselib',
      firmware: esp32s3,
      clang: fakeClang([fixture('xtensa-clang/uselib.o')]),
      libraries: [{ name: 'libtwo.a', data: fixture('xtensa-clang/libtwo.a') }],
    })
    expect(r.libraryObjects).toEqual(['libtwo.a:lib_a.o', 'libtwo.a:lib_b.o'])
    expect(r.mpy).toEqual(fixture('xtensa-clang/uselib.mpy'))
  })

  test('names the symbol nothing defines', async () => {
    await expect(
      buildCModule({
        sources: { 'uselib.c': fixtureText('xtensa-clang/uselib.c') },
        module: 'uselib',
        firmware: esp32s3,
        clang: fakeClang([fixture('xtensa-clang/uselib.o')]),
      }),
    ).rejects.toThrow(new LinkErrorV6('uselib.o: undefined symbol: lib_scale'))
  })

  test('needs a .c file and a module name', async () => {
    const clang = fakeClang([])
    await expect(buildCModule({ sources: { 'a.h': '' }, module: 'm', firmware: esp32s3, clang })).rejects.toThrow(
      new BuildError('no .c files'),
    )
    await expect(
      buildCModule({ sources: { 'a.c': '' }, module: 'not-a-name', firmware: esp32s3, clang }),
    ).rejects.toThrow('not a Python module name')
  })
})

// The ESP32-S3 route with the real compiler: the Xtensa clang.wasm (build.sh WORK_DIR JOBS xtensa) and the
// header bundle of scripts/make-esp.ts. Set both to run it: NATIVE_BUILD_XTENSA_CLANG_WASM,
// NATIVE_BUILD_XTENSA_HEADERS. With NATIVE_BUILD_XTENSA_OUT (a folder), the .mpy files are kept there.
const {
  NATIVE_BUILD_XTENSA_CLANG_WASM: clangWasm,
  NATIVE_BUILD_XTENSA_HEADERS: headers,
  NATIVE_BUILD_XTENSA_OUT: outDir,
} = process.env

describe('buildCModule with the Xtensa clang.wasm', () => {
  test.skipIf(!clangWasm || !headers)('builds the features1 and uselib examples for the ESP32-S3', async () => {
    const clang = createWasiClang({
      wasm: () => Promise.resolve(readFileSync(clangWasm ?? '')),
      headers: () => Promise.resolve(readFileSync(headers ?? '')),
    })
    const t0 = performance.now()
    const f1 = await buildCModule({
      sources: { 'features1.c': fixtureText('xtensa-gcc/features1.c') },
      module: 'features1',
      firmware: esp32s3,
      clang,
    })
    const t1 = performance.now()
    const lib = await buildCModule({
      sources: { 'uselib.c': fixtureText('xtensa-clang/uselib.c') },
      module: 'uselib',
      firmware: esp32s3,
      clang,
      libraries: [{ name: 'libtwo.a', data: fixture('xtensa-clang/libtwo.a') }],
    })
    const t2 = performance.now()
    console.log(`features1 ${Math.round(t1 - t0)} ms (first), uselib ${Math.round(t2 - t1)} ms`)
    expect(f1.warnings).toEqual([])
    expect(f1.objects['features1.c']).toEqual(fixture('xtensa-clang/features1.o'))
    expect(f1.mpy).toEqual(fixture('xtensa-clang/features1.mpy'))
    expect(lib.mpy).toEqual(fixture('xtensa-clang/uselib.mpy'))
    if (outDir) {
      writeFileSync(join(outDir, 'features1.mpy'), f1.mpy)
      writeFileSync(join(outDir, 'uselib.mpy'), lib.mpy)
    }
  })
})
