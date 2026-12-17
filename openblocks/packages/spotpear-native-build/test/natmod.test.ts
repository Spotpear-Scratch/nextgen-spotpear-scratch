import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { BuildError } from '../src/build.ts'
import { createWasiClang, type Clang } from '../src/clang.ts'
import { LinkErrorV6 } from '../src/mpy-ld-v6.ts'
import { buildCModule, type NatmodFirmwareInfo } from '../src/natmod.ts'
import { fixture, fixtureText } from './helpers.ts'

const firmwareJson = (name: string) =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(`../firmware/${name}.json`, import.meta.url)), 'utf8'),
  ) as NatmodFirmwareInfo
const esp32s3 = firmwareJson('spotpear-esp32s3-mp1.24')
const esp32c3 = firmwareJson('spotpear-esp32c3-mp1.29')

/** An ar archive with no members. */
const EMPTY_ARCHIVE = new TextEncoder().encode('!<arch>\n')

/**
 * A clang that answers each compile with a prepared object, in order (no WebAssembly needed). Its
 * header bundle has the firmware's libraries, empty.
 * @param objects the object for each compile, in order
 * @param bundle the header bundle's files
 * @returns the fake compiler and the commands it was given
 */
function fakeClang(
  objects: Uint8Array[],
  bundle: Record<string, Uint8Array> = { '/lib/libclang_rt.builtins-xtensawin.a': EMPTY_ARCHIVE },
): Clang & { calls: string[][] } {
  const calls: string[][] = []
  return {
    calls,
    run(args, _inputs, outputs) {
      calls.push(args)
      const obj = objects[calls.length - 1]
      return Promise.resolve({ exitCode: 0, stderr: '', outputs: { [outputs[0]]: obj } })
    },
    bundleFile(path) {
      return Promise.resolve(bundle[path])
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

  test('takes the firmware libraries from the header bundle', async () => {
    await expect(
      buildCModule({
        sources: { 'features1.c': fixtureText('xtensa-gcc/features1.c') },
        module: 'features1',
        firmware: esp32s3,
        clang: fakeClang([fixture('xtensa-clang/features1.o')], {}),
      }),
    ).rejects.toThrow(new BuildError('the header bundle has no /lib/libclang_rt.builtins-xtensawin.a'))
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

describe('buildCModule for the ESP32-C3', () => {
  test('links the firmware builtins from the header bundle, with mpy_init first', async () => {
    const clang = fakeClang([fixture('riscv-clang/lib_c.o'), fixture('riscv-clang/abitest.o')], {
      '/lib/libclang_rt.builtins-rv32imc.a': fixture('riscv-clang/builtins-abitest.a'),
    })
    const r = await buildCModule({
      // compiled in name order: a_lib.c before abitest.c, linked with abitest's mpy_init first
      sources: { 'abitest.c': fixtureText('riscv-clang/abitest.c'), 'a_lib.c': fixtureText('xtensa-clang/lib_c.c') },
      module: 'abitest',
      firmware: esp32c3,
      clang,
    })
    expect(r.config).toBe(fixtureText('riscv-clang/abitest.config.h'))
    expect(clang.calls.map((c) => c[c.indexOf('-c') + 1])).toEqual(['/work/src/a_lib.c', '/work/src/abitest.c'])
    expect(clang.calls[0].slice(1, 7)).toEqual([
      '--target=riscv32-unknown-elf',
      '-march=rv32imc_zicsr_zifencei',
      '-mabi=ilp32',
      '-mno-relax',
      '-fpic',
      '-nostdinc',
    ])
    expect(r.libraryObjects).toHaveLength(6)
    expect(r.mpy.length).toBeGreaterThan(fixture('riscv-clang/abitest.mpy').length)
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

// The ESP32-C3 route with the real compiler: the RISC-V clang.wasm (build.sh WORK_DIR JOBS riscv) and the
// header bundle of scripts/make-esp.ts --arch rv32imc with make-builtins.ts's library. Set both to run it:
// NATIVE_BUILD_RISCV_CLANG_WASM, NATIVE_BUILD_RISCV_HEADERS (NATIVE_BUILD_RISCV_OUT keeps the .mpy files).
const {
  NATIVE_BUILD_RISCV_CLANG_WASM: riscvWasm,
  NATIVE_BUILD_RISCV_HEADERS: riscvHeaders,
  NATIVE_BUILD_RISCV_OUT: riscvOut,
} = process.env

describe('buildCModule with the RISC-V clang.wasm', () => {
  test.skipIf(!riscvWasm || !riscvHeaders)('builds features1, relocs and abitest for the ESP32-C3', async () => {
    const clang = createWasiClang({
      wasm: () => Promise.resolve(readFileSync(riscvWasm ?? '')),
      headers: () => Promise.resolve(readFileSync(riscvHeaders ?? '')),
    })
    const built: Record<string, Uint8Array> = {}
    for (const [module, source] of [
      ['features1', 'xtensa-gcc/features1.c'],
      ['relocs', 'riscv-gcc/relocs.c'],
      ['abitest', 'riscv-clang/abitest.c'],
    ]) {
      const r = await buildCModule({
        sources: { [`${module}.c`]: fixtureText(source) },
        module,
        firmware: esp32c3,
        clang,
      })
      expect(r.warnings).toEqual([])
      expect(r.objects[`${module}.c`]).toEqual(fixture(`riscv-clang/${module}.o`))
      expect(r.mpy).toEqual(fixture(`riscv-clang/${module}.mpy`))
      built[module] = r.mpy
      if (module === 'abitest') expect(r.libraryObjects).toHaveLength(6)
    }
    if (riscvOut)
      for (const [module, mpy] of Object.entries(built)) writeFileSync(join(riscvOut, `${module}.mpy`), mpy)
  })
})
