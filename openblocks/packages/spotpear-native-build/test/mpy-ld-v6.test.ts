import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { clangBackend } from '../src/clang.ts'
import { readElf } from '../src/elf.ts'
import { EM_RISCV, EM_XTENSA, LinkErrorV6, linkMpyV6, readArchive, type V6Arch } from '../src/mpy-ld-v6.ts'
import { riscvFloatAbi, type NatmodFirmwareInfo } from '../src/natmod.ts'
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

/**
 * The machine code of a native .mpy (v6): its one raw code's fun_data, before the loader relocates it.
 * @param mpy the .mpy file
 * @returns the machine code
 */
function nativeText(mpy: Uint8Array): Uint8Array {
  let i = 4
  const uint = () => {
    let v = 0
    for (;;) {
      const b = mpy[i++]
      v = (v << 7) | (b & 0x7f)
      if (!(b & 0x80)) return v
    }
  }
  const qstrs = uint()
  uint() // constant objects: none in a native module
  for (let q = 0; q < qstrs; q++) {
    const len = uint()
    if (!(len & 1)) i += (len >> 1) + 1
  }
  const size = uint() >> 3
  return mpy.slice(i, i + size)
}

/**
 * A little-endian 32-bit word.
 * @param bytes the data
 * @param offset where the word is
 * @returns the word, unsigned
 */
const u32le = (bytes: Uint8Array, offset: number): number =>
  (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0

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

  // rvrelocs.S: one instruction per relocation type, decoded after the link. The stores' S-type
  // mask once kept the old immediate and dropped the opcode, funct3, rs1 and rs2 (mpy_ld.py 1.29
  // has the same mask): `sw s0, %pcrel_lo(..)(a0)` became an illegal instruction on the C3.
  describe('patches each relocation type', () => {
    const mpy = linkMpyV6([{ name: 'rvrelocs.o', data: fixture('riscv-gcc/rvrelocs.o') }], {
      arch: 'rv32imc',
      staticQstrs: esp32s3.qstrs,
      qstrVals: [],
    }).mpy
    const after = (marker: number[]): number => {
      const i = Buffer.from(mpy).indexOf(Buffer.from(marker))
      expect(i).toBeGreaterThan(0)
      return i + marker.length
    }
    const code = after([0x3c, 0xc3, 0xa5, 0x5a])
    const far = after([0xa5, 0x5a, 0x3c, 0xc3])
    const target = after([0x5a, 0xa5, 0xc3, 0x3c])
    const at32 = (o: number): number => Buffer.from(mpy).readInt32LE(code + o)
    const at16 = (o: number): number => Buffer.from(mpy).readUInt16LE(code + o)
    const bits = (v: number, hi: number, lo: number): number => (v >>> lo) & ((1 << (hi - lo + 1)) - 1)
    const sext = (v: number, width: number): number => (v << (32 - width)) >> (32 - width)
    const fields = (i: number) => ({
      op: bits(i, 6, 0),
      rd: bits(i, 11, 7),
      f3: bits(i, 14, 12),
      rs1: bits(i, 19, 15),
      rs2: bits(i, 24, 20),
    })
    const immU = (i: number): number => i & ~0xfff
    const immI = (i: number): number => i >> 20
    const immS = (i: number): number => ((i >> 25) << 5) | bits(i, 11, 7)
    const immB = (i: number): number =>
      sext((bits(i, 31, 31) << 12) | (bits(i, 7, 7) << 11) | (bits(i, 30, 25) << 5) | (bits(i, 11, 8) << 1), 13)
    const immJ = (i: number): number =>
      sext((bits(i, 31, 31) << 20) | (bits(i, 19, 12) << 12) | (bits(i, 20, 20) << 11) | (bits(i, 30, 21) << 1), 21)
    const immCB = (i: number): number =>
      sext(
        (bits(i, 12, 12) << 8) |
          (bits(i, 6, 5) << 6) |
          (bits(i, 2, 2) << 5) |
          (bits(i, 11, 10) << 3) |
          (bits(i, 4, 3) << 1),
        9,
      )
    const immCJ = (i: number): number =>
      sext(
        (bits(i, 12, 12) << 11) |
          (bits(i, 8, 8) << 10) |
          (bits(i, 10, 9) << 8) |
          (bits(i, 6, 6) << 7) |
          (bits(i, 7, 7) << 6) |
          (bits(i, 2, 2) << 5) |
          (bits(i, 11, 11) << 4) |
          (bits(i, 5, 3) << 1),
        12,
      )

    test('R_RISCV_PCREL_HI20 and PCREL_LO12_S: sw s0, target(a0)', () => {
      const [auipc, sw] = [at32(0), at32(4)]
      expect(fields(auipc)).toMatchObject({ op: 0x17, rd: 10 })
      expect(fields(sw)).toMatchObject({ op: 0x23, f3: 2, rs1: 10, rs2: 8 })
      expect(immU(auipc) + immS(sw)).toBe(target - code)
      // The .space before target makes the low part negative: the upper part rounds up.
      expect((target - code) & 0x800).toBe(0x800)
      expect(immS(sw)).toBeLessThan(0)
    })

    test('R_RISCV_PCREL_LO12_I: lw a1, target(a0)', () => {
      const lw = at32(8)
      expect(fields(lw)).toMatchObject({ op: 0x03, rd: 11, f3: 2, rs1: 10 })
      expect(immU(at32(0)) + immI(lw)).toBe(target - code)
    })

    test('R_RISCV_GOT_HI20: lw a2 from the GOT entry, after the text', () => {
      const [auipc, lw] = [at32(12), at32(16)]
      expect(fields(auipc)).toMatchObject({ op: 0x17, rd: 12 })
      expect(fields(lw)).toMatchObject({ op: 0x03, rd: 12, f3: 2, rs1: 12 })
      // code is word-aligned in the text (not in the .mpy file): so is the entry.
      const entry = 12 + immU(auipc) + immI(lw)
      expect(entry % 4).toBe(0)
      expect(code + entry).toBeGreaterThan(target)
    })

    test('R_RISCV_BRANCH: beq a3, a4, far', () => {
      const beq = at32(20)
      expect(fields(beq)).toMatchObject({ op: 0x63, f3: 0, rs1: 13, rs2: 14 })
      expect(immB(beq)).toBe(far - (code + 20))
    })

    test('R_RISCV_JAL: jal ra, far', () => {
      const jal = at32(24)
      expect(fields(jal)).toMatchObject({ op: 0x6f, rd: 1 })
      expect(immJ(jal)).toBe(far - (code + 24))
    })

    test('R_RISCV_RVC_BRANCH: c.beqz a5, far', () => {
      const cb = at16(28)
      expect([bits(cb, 15, 13), bits(cb, 9, 7), bits(cb, 1, 0)]).toEqual([6, 15 - 8, 1])
      expect(immCB(cb)).toBe(far - (code + 28))
    })

    test('R_RISCV_RVC_JUMP: c.j far', () => {
      const cj = at16(30)
      expect([bits(cj, 15, 13), bits(cj, 1, 0)]).toEqual([5, 1])
      expect(immCJ(cj)).toBe(far - (code + 30))
    })

    test('R_RISCV_32_PCREL (and PLT32, patched alike): a word holding far - here', () => {
      const word = after([0x3c, 0xc3, 0x96, 0x69])
      expect(Buffer.from(mpy).readInt32LE(word)).toBe(far - word)
    })

    test('R_RISCV_CALL_PLT: auipc ra + jalr ra, far', () => {
      const [auipc, jalr] = [at32(32), at32(36)]
      expect(fields(auipc)).toMatchObject({ op: 0x17, rd: 1 })
      expect(fields(jalr)).toMatchObject({ op: 0x67, rd: 1, f3: 0, rs1: 1 })
      expect(immU(auipc) + immI(jalr)).toBe(far - (code + 32))
    })

    test('refuses absolute addressing (lui + %lo), which a .mpy cannot relocate', () => {
      expect(() =>
        linkMpyV6([{ name: 'rvabs.o', data: fixture('riscv-gcc/rvabs.o') }], {
          arch: 'rv32imc',
          staticQstrs: esp32s3.qstrs,
          qstrVals: [],
        }),
      ).toThrow(/no HI20 relocation before this LO12 one \(absolute addressing\?\)/)
    })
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

// The ESP32-P4's firmware is built with -mabi=ilp32f: mp_obj_get_float returns its float in fa0
// and mp_obj_new_float takes it there. floatabi.c compiled with the RISC-V clang.wasm for the P4
// (-march=rv32imafc_zicsr_zifencei -mabi=ilp32f) multiplies fa0; for -mabi=ilp32 it would call
// __mulsf3 on a0, which holds nothing on the P4.
describe('linkMpyV6 and the RISC-V float ABI', () => {
  const hard = { name: 'floatabi.o', data: fixture('riscv-clang/floatabi-ilp32f.o') }
  const options = { arch: 'rv32imc' as const, staticQstrs: esp32s3.qstrs, qstrVals: ['half'] }

  test('links a hard-float module for a hard-float firmware', () => {
    expect(linkMpyV6([hard], { ...options, floatAbi: 'single' }).textSize).toBeGreaterThan(0)
  })

  test('refuses it for a soft-float firmware', () => {
    expect(() => linkMpyV6([hard], { ...options, floatAbi: 'soft' })).toThrow(
      new LinkErrorV6('floatabi.o: single-float ABI, but the firmware is soft-float (compile with -mabi=ilp32)'),
    )
  })

  test('refuses objects of two float ABIs', () => {
    expect(() => linkMpyV6([hard, { name: 'lib_c.o', data: fixture('riscv-clang/lib_c.o') }], options)).toThrow(
      new LinkErrorV6('lib_c.o: soft-float ABI, but floatabi.o is single-float (compile with -mabi=ilp32f)'),
    )
  })

  test('takes the firmware float ABI from its -mabi flag', () => {
    expect(riscvFloatAbi(['--target=riscv32-unknown-elf', '-mabi=ilp32'])).toBe('soft')
    expect(riscvFloatAbi(['-march=rv32imafc_zicsr_zifencei', '-mabi=ilp32f'])).toBe('single')
    expect(riscvFloatAbi(['--target=xtensa-esp-elf', '-mcpu=esp32s3'])).toBeUndefined()
  })
})

describe('readArchive', () => {
  test('refuses what is not an archive', () => {
    expect(() => readArchive('x.a', fixture('xtensa-gcc/features0.o'))).toThrow('x.a: not an ar archive')
  })
})

// C++ modules against a SpotPear ESP32 firmware's function table (SpotPear ESP ABI 1): the Pybit IR.cpp for the
// C3 and probe.cpp for the S3, compiled by clang.wasm with the header bundles of scripts/make-esp.ts --table.
describe('linkMpyV6 with a function table', () => {
  const table = (chip: string) => {
    const fw = JSON.parse(
      readFileSync(fileURLToPath(new URL(`../firmware/spotpear-${chip}-abi1.json`, import.meta.url)), 'utf8'),
    ) as { abi: number; table: string[] }
    return { abi: fw.abi, symbols: Object.fromEntries(fw.table.map((name, i) => [name, i])) }
  }
  const objects = (dir: string) => [
    { name: 'module.o', data: fixture(`${dir}/module.o`) },
    { name: 'bridge.o', data: fixture(`${dir}/bridge.o`) },
  ]
  /**
   * Checks that the relocations start with the ABI op.
   * @param mpy the module
   * @param abi the ABI it must name
   * @returns where the op is
   */
  const tableOps = (mpy: Uint8Array, abi: number) => {
    const start = mpy.lastIndexOf(125 << 1, mpy.length - 1)
    expect(start).toBeGreaterThan(0)
    expect(mpy[start + 1]).toBe(abi)
    return start
  }

  test('links a RISC-V module, its calls to the firmware through stubs', () => {
    const r = linkMpyV6(objects('esp-table-riscv'), {
      arch: 'rv32imc',
      staticQstrs: esp32s3.qstrs,
      qstrVals: qstrsFromConfigHeader(fixtureText('esp-table-riscv/pybit_infrared.config.h')).vals,
      table: table('esp32c3'),
    })
    expect(r.tableUsed.sort()).toEqual(['_ZN3pxt4uBitE', 'spcodal_pin_get_digital', 'spcodal_time_us'])
    // Its globals (ir_code, ir_addr, data) are in the text: RISC-V reaches static data PC-relative.
    expect(r.bssSize).toBe(0)
    tableOps(r.mpy, 1)
  })

  test('a store to a static variable stays a store (R_RISCV_PCREL_LO12_S)', () => {
    // In table mode .bss is in the text, so the static variable links; its `sw a0,0(a2)` once lost its
    // opcode and registers, and the module died on an illegal instruction.
    const r = linkMpyV6([{ name: 'staticbss.o', data: fixture('riscv-clang/staticbss.o') }], {
      arch: 'rv32imc',
      staticQstrs: esp32s3.qstrs,
      qstrVals: ['bump'],
      table: table('esp32c3'),
    })
    const text = nativeText(r.mpy)
    const sw = u32le(text, 0x62)
    // sw a0, lo12(a2): opcode STORE, funct3 2, rs1 a2 (12), rs2 a0 (10)
    expect(sw & 0x7f).toBe(0x23)
    expect((sw >> 12) & 7).toBe(2)
    expect((sw >> 15) & 31).toBe(12)
    expect((sw >> 20) & 31).toBe(10)
    // The same offset as the load from n that pairs with the same auipc (`lw a1, lo12(a2)` at 0x56).
    const lw = u32le(text, 0x56)
    expect(((sw >>> 25) << 5) | ((sw >> 7) & 31)).toBe(lw >>> 20)
  })

  test('links an Xtensa module, two objects with a .rodata each', () => {
    const r = linkMpyV6(objects('esp-table-xtensa'), {
      arch: 'xtensawin',
      staticQstrs: esp32s3.qstrs,
      qstrVals: qstrsFromConfigHeader(fixtureText('esp-table-xtensa/probe.config.h')).vals,
      table: table('esp32s3'),
    })
    expect(r.tableUsed.sort()).toEqual(['_ZN3pxt4uBitE', 'spcodal_pin_get_digital'])
    // Each object's literal to its own .rodata has a GOT entry of its own: they once shared one, and bridge.o's
    // pointer table was read from module.o's function objects.
    const literals = new Set<string>()
    for (const { name, data } of objects('esp-table-xtensa')) {
      const elf = readElf(data)
      for (const { section, entries } of elf.relocations.values()) {
        if (section.name !== '.rela.literal') continue
        for (const rel of entries) {
          const sym = elf.symbols[rel.symbol]
          literals.add(sym.type === 3 ? `${name}:${elf.sections[sym.shndx].name}+${rel.addend}` : sym.name)
        }
      }
    }
    expect(literals.has('module.o:.rodata+0')).toBe(true)
    expect(literals.has('bridge.o:.rodata+0')).toBe(true)
    expect(r.gotEntries).toBe(literals.size)
    tableOps(r.mpy, 1)
  })

  test('names the ABI when the table lacks a symbol', () => {
    const { symbols } = table('esp32c3')
    delete symbols.spcodal_time_us
    expect(() =>
      linkMpyV6(objects('esp-table-riscv'), {
        arch: 'rv32imc',
        staticQstrs: esp32s3.qstrs,
        qstrVals: qstrsFromConfigHeader(fixtureText('esp-table-riscv/pybit_infrared.config.h')).vals,
        table: { abi: 1, symbols },
      }),
    ).toThrow(
      "bridge.o: undefined symbol: spcodal_time_us: neither the module nor the firmware's function table (SpotPear ESP ABI 1) defines it",
    )
  })
})
