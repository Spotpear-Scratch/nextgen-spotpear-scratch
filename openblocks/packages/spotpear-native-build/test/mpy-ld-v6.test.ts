import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { clangBackend } from '../src/clang.ts'
import { readElf } from '../src/elf.ts'
import { EM_RISCV, EM_XTENSA, LinkErrorV6, linkMpyV6, readArchive, type V6Arch } from '../src/mpy-ld-v6.ts'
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
 * @param arch the native architecture
 * @returns the link result
 */
function link(
  dir: string,
  module: string,
  libraries: { name: string; data: Uint8Array }[] = [],
  arch: V6Arch = 'xtensawin',
) {
  return linkMpyV6([{ name: `${module}.o`, data: fixture(`${dir}/${module}.o`) }], {
    arch,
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
    expect(clangBackend('rv32imc')).toBe('riscv')
    expect(() => clangBackend('x64')).toThrow('no clang.wasm for the native architecture x64')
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

  // twostr.c and other.c each have a string at offset 0 of their own .rodata.str1.1, which their
  // literals reach as .rodata.str1.1+0x0: one GOT entry for both would give there() the string of
  // twostr.c. twostr.mpy is what mpy_ld.py 1.29 made of them with micropython#20109, which keys
  // such entries by file too (unpatched, it merges them into 6 GOT entries).
  test('keeps the sections of two objects apart in the GOT', () => {
    const r = linkMpyV6(
      [
        { name: 'twostr.o', data: fixture('xtensa-gcc/twostr.o') },
        { name: 'other.o', data: fixture('xtensa-gcc/other.o') },
      ],
      {
        arch: 'xtensawin',
        staticQstrs: esp32s3.qstrs,
        qstrVals: qstrsFromConfigHeader(fixtureText('xtensa-gcc/twostr.config.h')).vals,
        sourceName: 'twostr.mpy',
      },
    )
    expect(r.gotEntries).toBe(7)
    expect(r.mpy).toEqual(fixture('xtensa-gcc/twostr.mpy'))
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

// The same for the ESP32-C3: riscv32-esp-elf-gcc (esp-13.2.0) with -march=rv32imc_zicsr_zifencei
// -mabi=ilp32 -mno-relax -fpic against MicroPython 1.29's headers. relocs.c adds memset, memcpy and
// memmove (stubs through mp_fun_table), a jump table (label differences) and tables of pointers.
describe('linkMpyV6 with GCC objects for RISC-V', () => {
  test.each(['features0', 'features1', 'relocs'])('gives the same bytes as mpy_ld.py for %s', (module) => {
    expect(link('riscv-gcc', module, [], 'rv32imc').mpy).toEqual(fixture(`riscv-gcc/${module}.mpy`))
  })

  test('keeps the constant data in the text', () => {
    const r = link('riscv-gcc', 'relocs', [], 'rv32imc')
    expect(readElf(fixture('riscv-gcc/relocs.o')).machine).toBe(EM_RISCV)
    expect([r.rodataSize, r.bssSize, r.gotEntries]).toEqual([0, 8, 7])
  })

  test('refuses an Xtensa object', () => {
    expect(() => link('xtensa-gcc', 'features0', [], 'rv32imc')).toThrow(new LinkErrorV6('incompatible arch'))
  })
})

// Objects from the RISC-V clang.wasm (build.sh riscv) against MicroPython 1.29's headers, and what
// mpy_ld.py 1.29, unpatched, made of them; abitest.c takes software floating point and 64-bit division
// from compiler-rt (scripts/make-builtins.ts; builtins-abitest.a holds the members it needs).
describe('linkMpyV6 with clang objects for RISC-V', () => {
  const builtins = { name: 'libclang_rt.builtins-rv32imc.a', data: fixture('riscv-clang/builtins-abitest.a') }
  const qstrs = qstrsFromConfigHeader(fixtureText('riscv-gcc/features1.config.h')).vals

  test.each(['features1', 'relocs'])('gives the same bytes as mpy_ld.py for %s', (module) => {
    const config = module === 'relocs' ? 'riscv-gcc/relocs.config.h' : 'riscv-gcc/features1.config.h'
    const r = linkMpyV6([{ name: `${module}.o`, data: fixture(`riscv-clang/${module}.o`) }], {
      arch: 'rv32imc',
      staticQstrs: esp32s3.qstrs,
      qstrVals: qstrsFromConfigHeader(fixtureText(config)).vals,
      sourceName: `${module}.mpy`,
    })
    expect(r.mpy).toEqual(fixture(`riscv-clang/${module}.mpy`))
  })

  test('links compiler-rt builtins as mpy_ld.py does', () => {
    const r = link('riscv-clang', 'abitest', [builtins], 'rv32imc')
    expect(r.mpy).toEqual(fixture('riscv-clang/abitest.mpy'))
    expect(r.libraryObjects.map((o) => o.split(':')[1])).toEqual([
      'addsf3.o',
      'divdi3.o',
      'moddi3.o',
      'mulsf3.o',
      'fp_mode.o',
      'udivmoddi4.o',
    ])
  })

  test('refuses a static variable in .bss, which mpy_ld.py links into a crash', () => {
    expect(() =>
      linkMpyV6([{ name: 'staticbss.o', data: fixture('riscv-clang/staticbss.o') }], {
        arch: 'rv32imc',
        staticQstrs: esp32s3.qstrs,
        qstrVals: ['bump'],
      }),
    ).toThrow(new LinkErrorV6("staticbss.o: fixed relocation to bss (bss variables can't be static): n"))
  })

  test('needs mpy_init in the first object', () => {
    expect(() =>
      linkMpyV6(
        [
          { name: 'lib_c.o', data: fixture('riscv-clang/lib_c.o') },
          { name: 'features1.o', data: fixture('riscv-clang/features1.o') },
        ],
        { arch: 'rv32imc', staticQstrs: esp32s3.qstrs, qstrVals: qstrs },
      ),
    ).toThrow(new LinkErrorV6('mpy_init must be in the text of the first object'))
  })
})

describe('readArchive', () => {
  test('refuses what is not an archive', () => {
    expect(() => readArchive('x.a', fixture('xtensa-gcc/features0.o'))).toThrow('x.a: not an ar archive')
  })
})
