// One translation unit per .cpp file: what the linkers do with what several units emit alike.
//
// fixtures/per-file/src is a small extension (a.cpp, b.cpp, counter.cpp, nn.cpp and two headers): an inline
// function with a static variable that a.cpp and b.cpp both call, a weak default of a function b.cpp defines,
// two global objects whose constructor is in another file, and nn.cpp guarded by its header's include guard,
// as pxt-neural-network's NNUtils.cpp is. fixtures/per-file/{riscv,xtensa,arm} are its objects, one per unit,
// and its config header, built by buildNativeModule with clang.wasm against the ABI 1 header bundles of the
// ESP32-C3, the ESP32-S3 and the micro:bit.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { linkTarget, type FirmwareInfo } from '../src/build.ts'
import { readElf } from '../src/elf.ts'
import { linkMpyV6 } from '../src/mpy-ld-v6.ts'
import { linkMpy } from '../src/mpy-ld.ts'
import { qstrsFromConfigHeader } from '../src/qstr.ts'
import { firmware as microbit, fixture, fixtureText, nativeText, u32le } from './helpers.ts'

const esp = (chip: string) =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(`../firmware/spotpear-${chip}-abi1.json`, import.meta.url)), 'utf8'),
  ) as FirmwareInfo

const UNITS = ['module', 'a', 'b', 'counter', 'nn']
const objects = (dir: string) =>
  UNITS.map((n) => ({ name: n === 'module' ? 'module.c' : `${n}.cpp`, data: fixture(`per-file/${dir}/${n}.o`) }))

/**
 * Where a relocation of a unit's .text is, in the linked text: the unit's .text starts where its first function went.
 * @param dir the fixture folder
 * @param unit the unit (a, b)
 * @param target the symbol the relocation refers to
 * @param types the relocation types to look for
 * @param symbols the link's symbol places
 * @returns the offset in the linked text
 */
function relocAt(
  dir: string,
  unit: string,
  target: string,
  types: number[],
  symbols: Record<string, { offset: number }>,
): number {
  const elf = readElf(fixture(`per-file/${dir}/${unit}.o`))
  const text = elf.sections.find((s) => s.name === '.text')
  const anchor = elf.symbols.find((s) => s.shndx === text?.index && s.name in symbols && s.bind === 1)
  if (!text || !anchor) throw new Error(`${unit}.o: no .text or no global function in it`)
  const rel = elf.relocations
    .get(text.index)
    ?.entries.find((r) => types.includes(r.type) && elf.symbols[r.symbol].name === target)
  if (!rel) throw new Error(`${unit}.o: no relocation to ${target}`)
  return symbols[anchor.name].offset - anchor.value + rel.offset
}

/**
 * Where a RISC-V auipc + jalr pair calls.
 * @param text the linked text
 * @param at the auipc's offset
 * @returns the call's target, as an offset in the text
 */
function riscvCall(text: Uint8Array, at: number): number {
  const auipc = u32le(text, at)
  const jalr = u32le(text, at + 4)
  return at + (auipc & 0xfffff000) + (jalr >> 20)
}

describe('one translation unit per file, RISC-V (ESP32-C3)', () => {
  const fw = esp('esp32c3')
  const link = () =>
    linkMpyV6(objects('riscv'), {
      arch: 'rv32imc',
      staticQstrs: fw.qstrs,
      qstrVals: qstrsFromConfigHeader(fixtureText('per-file/riscv/perfile.config.h')).vals,
      table: (linkTarget(fw) as { table: { abi: number; symbols: Record<string, number> } }).table,
    })

  test('keeps one copy of an inline function and of its static variable', () => {
    const r = link()
    expect(r.discarded).toEqual(['b.cpp:.text._Z6scaledi', 'b.cpp:.bss._ZZ6scalediE5calls'])
    // b.cpp's call goes to a.cpp's copy.
    const text = nativeText(r.mpy)
    expect(riscvCall(text, relocAt('riscv', 'b', '_Z6scaledi', [18, 19], r.symbols))).toBe(
      r.symbols._Z6scaledi.offset,
    )
  })

  test("binds a.cpp's call of its own weak hook() to b.cpp's strong one", () => {
    const r = link()
    const a = readElf(fixture('per-file/riscv/a.o'))
    const b = readElf(fixture('per-file/riscv/b.o'))
    const hookIn = (elf: typeof a) => elf.symbols.find((s) => s.name === '_Z4hookv')
    expect(hookIn(a)?.bind).toBe(2)
    expect(hookIn(b)?.bind).toBe(1)
    const text = nativeText(r.mpy)
    const target = riscvCall(text, relocAt('riscv', 'a', '_Z4hookv', [18, 19], r.symbols))
    expect(target).toBe(r.symbols._Z4hookv.offset)
  })

  test("runs both units' static constructors", () => {
    const { symbols } = link()
    expect(symbols.__init_array_end.offset - symbols.__init_array_start.offset).toBe(8)
  })
})

describe('one translation unit per file, Xtensa (ESP32-S3)', () => {
  const fw = esp('esp32s3')
  const link = () =>
    linkMpyV6(objects('xtensa'), {
      arch: 'xtensawin',
      staticQstrs: fw.qstrs,
      qstrVals: qstrsFromConfigHeader(fixtureText('per-file/xtensa/perfile.config.h')).vals,
      table: (linkTarget(fw) as { table: { abi: number; symbols: Record<string, number> } }).table,
    })

  test("leaves out a discarded function's literal pool with it", () => {
    // .literal._Z6scaledi is not a member of the group, yet holds the pool of .text._Z6scaledi.
    const r = link()
    expect(r.discarded).toEqual([
      'b.cpp:.literal._Z6scaledi',
      'b.cpp:.text._Z6scaledi',
      'b.cpp:.bss._ZZ6scalediE5calls',
    ])
  })

  test("binds a.cpp's literal for hook() to b.cpp's strong one", () => {
    const r = link()
    const text = nativeText(r.mpy)
    // The l32r that loads hook()'s address reads a word of the GOT, which holds b.cpp's hook.
    const elf = readElf(fixture('per-file/xtensa/a.o'))
    const literal = elf.sections.find((s) => s.name === '.literal')
    const lit = elf.relocations
      .get(literal?.index ?? -1)
      ?.entries.find((e) => elf.symbols[e.symbol].name === '_Z4hookv')
    const text0 = elf.sections.find((s) => s.name === '.text')
    const l32r = elf.relocations
      .get(text0?.index ?? -1)
      ?.entries.find((e) => e.type === 20 && e.addend === lit?.offset)
    const fromA = elf.symbols.find((s) => s.name === '_ZN7perfile5fromAEi')
    if (!l32r || !fromA) throw new Error('a.o: no l32r of the hook() literal')
    const pc = r.symbols._ZN7perfile5fromAEi.offset - fromA.value + l32r.offset
    const imm16 = text[pc + 1] | (text[pc + 2] << 8)
    const word = ((pc + 3) & ~3) + ((0xffff0000 | imm16) << 2)
    expect(u32le(text, word)).toBe(r.symbols._Z4hookv.offset)
  })

  test("runs both units' static constructors", () => {
    const { symbols } = link()
    expect(symbols.__init_array_start.block).toBe('rodata')
    expect(symbols.__init_array_end.offset - symbols.__init_array_start.offset).toBe(8)
  })
})

describe('one translation unit per file, ARM (micro:bit)', () => {
  const link = () =>
    linkMpy(objects('arm'), {
      arch: 'armv7em',
      staticQstrs: microbit.qstrs,
      qstrs: qstrsFromConfigHeader(fixtureText('per-file/arm/perfile.config.h')),
      ...linkTarget(microbit),
    })
  /**
   * The text of a native .mpy (v5).
   * @param mpy the .mpy file
   * @returns the machine code
   */
  const armText = (mpy: Uint8Array) => {
    let p = 5
    let v = 0
    for (let c = mpy[p++]; ; c = mpy[p++]) {
      v = v * 128 + (c & 0x7f)
      if (!(c & 0x80)) break
    }
    return mpy.slice(p, p + (v >> 2))
  }

  test('keeps one copy of an inline function and of its static variable', () => {
    const r = link()
    expect(r.discarded).toEqual(['b.cpp:.text._Z6scaledi', 'b.cpp:.bss._ZZ6scalediE5calls'])
    // b.cpp's literal for scaled() holds a.cpp's copy (Thumb bit set).
    const text = armText(r.mpy)
    expect(u32le(text, relocAt('arm', 'b', '_Z6scaledi', [2], r.symbols))).toBe(r.symbols._Z6scaledi.offset)
  })

  test("binds a.cpp's literal for its own weak hook() to b.cpp's strong one", () => {
    const r = link()
    const text = armText(r.mpy)
    expect(u32le(text, relocAt('arm', 'a', '_Z4hookv', [2], r.symbols))).toBe(r.symbols._Z4hookv.offset)
  })

  test("runs both units' static constructors", () => {
    const { symbols } = link()
    expect(symbols.__init_array_end.offset - symbols.__init_array_start.offset).toBe(8)
  })
})
