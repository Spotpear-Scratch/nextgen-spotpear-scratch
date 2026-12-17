import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { clangBackend } from '../src/clang.ts'
import { readElf } from '../src/elf.ts'
import { EM_XTENSA, LinkErrorV6, linkMpyV6, readArchive } from '../src/mpy-ld-v6.ts'
import type { NatmodFirmwareInfo } from '../src/natmod.ts'
import { configHeaderV6, qstrsFromConfigHeader } from '../src/qstr.ts'
import { fixture, fixtureText } from './helpers.ts'

/** Our ESP32-S3 firmware (MicroPython 1.24.1), as scripts/make-esp.ts describes it. */
const esp32s3 = JSON.parse(
  readFileSync(fileURLToPath(new URL('../firmware/spotpear-esp32s3-mp1.24.json', import.meta.url)), 'utf8'),
) as NatmodFirmwareInfo

/**
 * Links one fixture object as mpy_ld.py does (the .mpy records its own file name).
 * @param dir the fixture folder
 * @param module the module name
 * @param libraries static libraries to link
 * @returns the link result
 */
function link(dir: string, module: string, libraries: { name: string; data: Uint8Array }[] = []) {
  return linkMpyV6([{ name: `${module}.o`, data: fixture(`${dir}/${module}.o`) }], {
    arch: 'xtensawin',
    staticQstrs: esp32s3.qstrs,
    qstrVals: qstrsFromConfigHeader(fixtureText(`${dir}/${module}.config.h`)).vals,
    sourceName: `${module}.mpy`,
    libraries,
  })
}

describe('clangBackend', () => {
  test('picks the clang.wasm for the firmware', () => {
    expect(clangBackend('armv7em')).toBe('arm')
    expect(clangBackend('armv7emsp')).toBe('arm')
    expect(clangBackend('xtensawin')).toBe('xtensa')
    expect(() => clangBackend('rv32imc')).toThrow('no clang.wasm for the native architecture rv32imc')
  })
})

describe('configHeaderV6', () => {
  test('is what mpy_ld.py 1.24 --preprocess writes', () => {
    expect(configHeaderV6([fixtureText('xtensa-gcc/features1.c')], esp32s3.qstrs)).toBe(
      fixtureText('xtensa-gcc/features1.config.h'),
    )
  })

  test('is what mpy_ld.py 1.29 --preprocess writes, without the integer types', () => {
    // 1.29 declares mp_int_t and mp_uint_t in py/mpconfig.h; its static qstrs are those of 1.24.
    expect(configHeaderV6([fixtureText('xtensa-gcc/features1.c')], esp32s3.qstrs, false)).toBe(
      fixtureText('xtensa-gcc/features1.config-v1.29.h'),
    )
  })
})

// Objects compiled by the ESP-IDF's GCC (esp-13.2.0) from MicroPython's examples/natmod features0 and
// features1 (tools/makecode-import/esp/build_natmod.py), and the .mpy files mpy_ld.py 1.29 made of them.
describe('linkMpyV6 with GCC objects', () => {
  test.each(['features0', 'features1'])('gives the same bytes as mpy_ld.py for %s', (module) => {
    expect(link('xtensa-gcc', module).mpy).toEqual(fixture(`xtensa-gcc/${module}.mpy`))
  })

  test('reports the sizes', () => {
    const r = link('xtensa-gcc', 'features1')
    expect(readElf(fixture('xtensa-gcc/features1.o')).machine).toBe(EM_XTENSA)
    expect([r.textSize, r.rodataSize, r.bssSize, r.gotEntries]).toEqual([465, 144, 8, 11])
  })

  test('refuses an ARM object', () => {
    expect(() =>
      linkMpyV6([{ name: 'module.o', data: fixture('gcc-pybit/module.o') }], {
        arch: 'xtensawin',
        staticQstrs: esp32s3.qstrs,
        qstrVals: [],
      }),
    ).toThrow(new LinkErrorV6('incompatible arch'))
  })
})

describe('readArchive', () => {
  test('refuses what is not an archive', () => {
    expect(() => readArchive('x.a', fixture('xtensa-gcc/features0.o'))).toThrow('x.a: not an ar archive')
  })
})
