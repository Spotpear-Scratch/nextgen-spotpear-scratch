// MicroPython's native module linker for .mpy version 6 (MicroPython 1.22 and later, sub-version 3
// from 1.23), tools/mpy_ld.py of MicroPython 1.29, for our ESP32 boards: the ESP32-S3's `xtensawin`
// (Xtensa, windowed ABI) and the ESP32-C3's `rv32imc` (RISC-V). The .mpy format and mp_fun_table
// layout are the same from MicroPython 1.24 to 1.29.
//
// The output is byte for byte what mpy_ld.py 1.29 with tools/makecode-import/esp/mpy_ld-1.29-clang.patch
// writes for the same objects, and for GCC's objects what the unpatched mpy_ld.py writes. The patch
// (and so this linker) also accepts what clang (Espressif's LLVM) produces for Xtensa: constant data
// with relocations in .rodata (clang has no -fpic for Xtensa; GCC's -fpic puts it in .data.rel.ro),
// literal pool words against a section symbol with the offset in the addend (GCC keeps it in the
// word), l32r instructions with 0xffff in their offset field (GCC leaves 0), and mpy_init at the start
// of the text. For RISC-V, clang's -fpic objects need no change.
//
// With a function table (options.table: a SpotPear ESP32 firmware's, board-firmware/cmodules/spotpear_codal) it
// links MakeCode extensions' C++ as the micro:bit linker (mpy-ld.ts) does: firmware symbols are entries of the table
// (relocation op 126, after the ABI check, op 125), calls to them go through a stub per function (RISC-V) or a
// literal (Xtensa), writable data (.data, .sdata) and static constructors (.init_array, between __init_array_start
// and __init_array_end, which the glue's mpy_init calls) are linked, and weak symbols may be defined more than once.
// C++ is compiled one translation unit per file, so the inline functions and templates every unit uses come in
// COMDAT groups in each object: the first object's group is kept, the others' sections are left out, and their
// symbols are bound to the kept ones. Every reference to a symbol defined more than once goes to the one definition
// the link chose (a strong one over weak ones, else the first). On RISC-V, code reaches static variables relative to the PC, so the module's .data and
// .bss go in its text (which the loader allocates in RAM); on Xtensa they are reached through literals, and stay in
// the loader's rodata and bss blocks. Without a table nothing of this applies: the output stays mpy_ld.py's.
import {
  comdatDiscards,
  readElf,
  SHN_UNDEF,
  SHT_INIT_ARRAY,
  SHT_NOBITS,
  SHT_PROGBITS,
  STB_GLOBAL,
  STB_GNU_UNIQUE,
  STB_LOCAL,
  STB_WEAK,
  STT_SECTION,
  type ElfSymbol,
} from './elf.ts'
import { SPOTPEAR_RELOC_ABI, SPOTPEAR_RELOC_ENTRY, type FunctionTable } from './mpy-ld.ts'

export const EM_XTENSA = 94
export const EM_RISCV = 243

const MPY_VERSION = 6
const MPY_SUB_VERSION = 3
const MP_CODE_BYTECODE = 2
const MP_CODE_NATIVE_VIPER = 4
const MP_SCOPE_FLAG_VIPERRELOC = 0x10
const MP_SCOPE_FLAG_VIPERRODATA = 0x20
const MP_SCOPE_FLAG_VIPERBSS = 0x40
const MP_SMALL_INT_BITS = 31
const MP_FUN_TABLE_MP_TYPE_TYPE_OFFSET = 73
const MP_FUN_TABLE_MEMSET = 50
const MP_FUN_TABLE_MEMMOVE = 51

const R_XTENSA_32 = 1
const R_XTENSA_PLT = 6
const R_XTENSA_ASM_EXPAND = 11
const R_XTENSA_DIFF32 = 19
const R_XTENSA_SLOT0_OP = 20
const R_XTENSA_PDIFF32 = 59
const R_XTENSA_NDIFF32 = 62

const R_RISCV_32 = 1
const R_RISCV_BRANCH = 16
const R_RISCV_JAL = 17
const R_RISCV_CALL = 18
const R_RISCV_CALL_PLT = 19
const R_RISCV_GOT_HI20 = 20
const R_RISCV_TLS_GD_HI20 = 22
const R_RISCV_PCREL_HI20 = 23
const R_RISCV_PCREL_LO12_I = 24
const R_RISCV_PCREL_LO12_S = 25
const R_RISCV_HI20 = 26
const R_RISCV_LO12_I = 27
const R_RISCV_LO12_S = 28
const R_RISCV_TPREL_HI20 = 29
const R_RISCV_TPREL_LO12_I = 30
const R_RISCV_TPREL_LO12_S = 31
const R_RISCV_TPREL_ADD = 32
const R_RISCV_ADD8 = 33
const R_RISCV_ADD16 = 34
const R_RISCV_ADD32 = 35
const R_RISCV_SUB8 = 37
const R_RISCV_SUB16 = 38
const R_RISCV_SUB32 = 39
const R_RISCV_GOT32_PCREL = 41
const R_RISCV_ALIGN = 43
const R_RISCV_RVC_BRANCH = 44
const R_RISCV_RVC_JUMP = 45
const R_RISCV_RELAX = 51
const R_RISCV_SUB6 = 52
const R_RISCV_SET6 = 53
const R_RISCV_SET8 = 54
const R_RISCV_SET16 = 55
const R_RISCV_SET32 = 56
const R_RISCV_32_PCREL = 57
const R_RISCV_PLT32 = 59
const R_RISCV_SET_ULEB128 = 60
const R_RISCV_SUB_ULEB128 = 61
const R_RISCV_TLSDESC_HI20 = 62
const R_RISCV_TLSDESC_CALL = 65

/** The .mpy v6 native architectures this linker supports, with MicroPython's numbers. */
export const V6_ARCHS = { xtensawin: 10, rv32imc: 11 } as const
export type V6Arch = keyof typeof V6_ARCHS

interface ArchInfo {
  machine: number
  /** Relocation types that take a GOT entry (RISC-V; Xtensa's GOT comes from its literal pools). */
  gotRelocs: number[]
  /** Constant data in a section of its own (Xtensa) or in the text (RISC-V). */
  separateRodata: boolean
  /** The entry jump is written once the text is laid out (Xtensa) or before (RISC-V). */
  delayedEntry: boolean
}

const ARCH_INFO: Record<V6Arch, ArchInfo> = {
  xtensawin: { machine: EM_XTENSA, gotRelocs: [], separateRodata: true, delayedEntry: true },
  rv32imc: {
    machine: EM_RISCV,
    gotRelocs: [R_RISCV_32, R_RISCV_GOT_HI20, R_RISCV_GOT32_PCREL],
    separateRodata: false,
    delayedEntry: false,
  },
}

const WORD_SIZE = 4
const QSTR_ENTRY_SIZE = 2
// Objects mp_fun_table holds at fixed indices (py/nativeglue.h, MicroPython 1.24 to 1.29).
const FUN_TABLE: Record<string, number> = Object.fromEntries(
  [
    'mp_type_type',
    'mp_type_str',
    'mp_type_list',
    'mp_type_dict',
    'mp_type_fun_builtin_0',
    'mp_type_fun_builtin_1',
    'mp_type_fun_builtin_2',
    'mp_type_fun_builtin_3',
    'mp_type_fun_builtin_var',
    'mp_type_Exception',
    'mp_stream_read_obj',
    'mp_stream_readinto_obj',
    'mp_stream_unbuffered_readline_obj',
    'mp_stream_write_obj',
  ].map((name, i) => [name, MP_FUN_TABLE_MP_TYPE_TYPE_OFFSET + i]),
)

export class LinkErrorV6 extends Error {}

class Section {
  name: string
  readonly data: Uint8Array
  readonly alignment: number
  readonly filename: string
  addr = 0
  reloc: Reloc[] = []
  /** The function-table word of a RISC-V memset/memmove stub: its offset and mp_fun_table index. */
  internal?: { offset: number; index: number }
  /** The word of a RISC-V stub to a firmware function: its offset and the function table entry. */
  tableStub?: { offset: number; entry: number }
  /** Where the loader puts it, once laid out. */
  block?: 'text' | 'rodata' | 'bss'
  constructor(name: string, data: Uint8Array, alignment: number, filename = '') {
    this.name = name
    this.data = data
    this.alignment = alignment
    this.filename = filename
  }
}

interface Sym extends ElfSymbol {
  filename: string
  section?: Section
  resolved?: Sym
  funTableOffset?: number
  /** Its entry in the firmware's function table. */
  tableIndex?: number
}

interface Reloc {
  offset: number
  type: number
  addend: number
  sym: Sym
  /** A RISC-V HI20 relocation's value, for the LO12 relocations that pair with it. */
  computed?: number
}

interface GotEntry {
  name: string
  sym: Sym
  offset: number
  linkAddr: number
  /** A module symbol's offset (clang's form): added once the symbol's address is known. */
  addend: number
  secName: string
}

/** A relocation of the .mpy: where (base, byte offset) and what it points to. */
type MpyReloc = [base: '.text' | '.rodata', addr: number, kind: string | number | { entry: number }]

class Env {
  readonly arch: ArchInfo
  /** The firmware's function table, for C++ modules (see the top of the file). */
  table?: FunctionTable
  sections: Section[] = []
  literalSections: Section[] = []
  knownSyms = new Map<string, Sym>()
  unresolvedSyms: Sym[] = []
  /** Every global symbol an object defines, also those the link did not choose (see bindDuplicates). */
  definedSyms: Sym[] = []
  /** The signatures of the COMDAT groups kept so far. */
  comdats = new Set<string>()
  /** The sections left out, as `object:section`. */
  discarded: string[] = []
  mpyRelocs: MpyReloc[] = []
  gotEntries = new Map<string, GotEntry>()
  litEntries = new Map<number, { value: number; offset: number }>()
  /** Each literal pool word: a GOT entry's name or a plain value, by section and offset. */
  xtLiterals = new Map<Section, Map<number, string | number>>()
  /** RISC-V: the float ABI every object must have, and where it comes from. */
  floatAbi?: string
  floatAbiFrom?: string
  gotSection = new Section('GOT', new Uint8Array(0), WORD_SIZE)
  litSection = new Section('LIT', new Uint8Array(0), WORD_SIZE)
  fullText: number[] = []
  fullRodata: number[] = []
  fullBss: number[] = []
  entryTrampolineLen = 0

  constructor(arch: ArchInfo, table?: FunctionTable) {
    this.arch = arch
    this.table = table
  }

  findSym(name: string): Sym {
    const s = this.knownSyms.get(name)
    if (!s) throw new LinkErrorV6(`unknown symbol: ${name}`)
    return s
  }
}

const alignTo = (value: number, align: number): number => (value + align - 1) & ~(align - 1)
const fitSigned = (bits: number, value: number): boolean => value >> bits === 0 || value >> bits === -1

const u32 = (data: ArrayLike<number>, o: number): number =>
  (data[o] | (data[o + 1] << 8) | (data[o + 2] << 16) | (data[o + 3] << 24)) >>> 0

function writeU32(data: number[], o: number, value: number): void {
  for (let i = 0; i < 4; i++) data[o + i] = (value >>> (8 * i)) & 0xff
}

function asmJumpXtensa(entry: number): number[] {
  if (!fitSigned(17, entry - 8)) throw new LinkErrorV6('jumps larger than 128KiB are not supported')
  const op = (((entry - 8) << 6) | 6) & 0xffffff
  return [op & 0xff, (op >> 8) & 0xff, op >> 16]
}

// c.j entry, or auipc t6 + jalr zero, t6 further away.
function asmJumpRiscv(entry: number): number[] {
  if (fitSigned(11, entry)) {
    const op =
      0xa001 |
      ((entry & 0x800) << 1) |
      ((entry & 0x400) >> 2) |
      ((entry & 0x300) << 1) |
      ((entry & 0x80) >> 1) |
      ((entry & 0x40) << 1) |
      ((entry & 0x20) >> 3) |
      ((entry & 0x10) << 7) |
      ((entry & 0x0e) << 2)
    return [op & 0xff, (op >> 8) & 0xff]
  }
  if (!fitSigned(31, entry - 8)) throw new LinkErrorV6('jumps larger than 2GiB are not supported')
  const [upper, lower] = splitRiscvAddress(entry)
  const out: number[] = []
  writeU32(out, 0, (upper | 0xf97) >>> 0)
  writeU32(out, 4, ((lower << 20) | 0xf8067) >>> 0)
  return out
}

// A jump through the word after it, which mp_fun_table's memset or memmove fills in:
// auipc a3, 0; c.lw a3, 8(a3); c.jr a3; .word 0. Returns the code and the word's offset.
function asmJumpAbsWordRiscv32(): [number[], number] {
  const rd = 13
  const out: number[] = []
  writeU32(out, 0, 0x17 | (rd << 7))
  const clw = 0x4000 | (8 << 7) | ((rd - 8) << 7) | ((rd - 8) << 2)
  const cjr = 0x8002 | (rd << 7)
  out.push(clw & 0xff, clw >> 8, cjr & 0xff, cjr >> 8, 0, 0, 0, 0)
  return [out, 8]
}

// A jump to a firmware function through the word after it, which the loader fills from the function table
// (op 126): auipc t1, 0; lw t1, 12(t1); jr t1; .word 0. t1 is free at a call (PLT stubs use it), so the
// arguments in a0-a7 pass through. Returns the code and the word's offset.
function asmJumpTableRiscv32(): [number[], number] {
  const t1 = 6
  const out: number[] = []
  writeU32(out, 0, 0x17 | (t1 << 7))
  writeU32(out, 4, (12 << 20) | (t1 << 15) | (2 << 12) | (t1 << 7) | 0x03)
  writeU32(out, 8, (t1 << 15) | 0x67)
  writeU32(out, 12, 0)
  return [out, 12]
}

/**
 * mpy_ld.py's split_riscv_address: the upper 20 bits (for lui/auipc) and lower 12 bits of a value,
 * the upper part rounded so that the sign-extended lower part adds back to the value.
 * @param value the address or PC-relative offset
 * @returns [upper, lower]
 */
function splitRiscvAddress(value: number): [number, number] {
  if (value < 0 && value > -2048) return [0, 4096 + value]
  const v = (value < 0 ? 0x100000000 + value : value) >>> 0
  let upper = (v & 0xfffff000) >>> 0
  const lower = v & 0xfff
  if (lower & 0x800) upper = (upper + 0x1000) >>> 0
  return [upper, lower]
}

const isGlobal = (s: ElfSymbol): boolean => s.bind === STB_GLOBAL || s.bind === STB_WEAK || s.bind === STB_GNU_UNIQUE
/**
 * Whether a definition may come more than once (C++'s inline functions, templates and their static variables).
 * @param s the symbol
 * @returns true for a weak or GNU unique symbol
 */
const isWeak = (s: ElfSymbol): boolean => s.bind === STB_WEAK || s.bind === STB_GNU_UNIQUE

// EF_RISCV_FLOAT_ABI: 0 soft, 2 single, 4 double, 6 quad.
const RISCV_FLOAT_ABI: Record<number, string> = { 0: 'soft', 2: 'single', 4: 'double', 6: 'quad' }

function loadObjectFile(env: Env, filename: string, bytes: Uint8Array): void {
  const elf = readElf(bytes, filename)
  if (elf.machine !== env.arch.machine) throw new LinkErrorV6('incompatible arch')
  if (elf.machine === EM_RISCV) {
    // A float passes in a0 under one ABI and fa0 under the other: a mix reads garbage, silently.
    const abi = RISCV_FLOAT_ABI[elf.flags & 6]
    env.floatAbi ??= abi
    if (abi !== env.floatAbi) {
      throw new LinkErrorV6(
        `${filename}: ${abi}-float ABI, but ${env.floatAbiFrom} is ${env.floatAbi}-float` +
          ` (compile with -mabi=${env.floatAbi === 'single' ? 'ilp32f' : 'ilp32'})`,
      )
    }
    env.floatAbiFrom ??= filename
  }

  const byIndex = new Map<number, Section>()
  const cxx = env.table !== undefined
  const discarded = comdatDiscards(elf, env.comdats)
  for (const s of elf.sections) {
    if (discarded.has(s.index)) {
      if (s.size && (s.type === SHT_PROGBITS || s.type === SHT_NOBITS || s.type === SHT_INIT_ARRAY)) {
        env.discarded.push(`${filename}:${s.name}`)
      }
      continue
    }
    if (s.type !== SHT_PROGBITS && s.type !== SHT_NOBITS && !(cxx && s.type === SHT_INIT_ARRAY)) continue
    if (s.size === 0) continue
    if (cxx && (s.name.startsWith('.tdata') || s.name.startsWith('.tbss'))) {
      throw new LinkErrorV6(`${filename}: thread-local variables (${s.name}) are not supported`)
    }
    // C++ modules: small data is data like any other; destructors of globals never run (the module's code
    // goes at a soft reset).
    const name = !cxx
      ? s.name
      : s.name.startsWith('.sdata')
        ? `.data${s.name.slice(6)}`
        : s.name.startsWith('.sbss')
          ? `.bss${s.name.slice(5)}`
          : s.name.startsWith('.srodata')
            ? `.rodata${s.name.slice(8)}`
            : s.name
    if (cxx && (name.startsWith('.fini_array') || name.startsWith('.dtors'))) continue
    if (cxx && (name.startsWith('.data') || name.startsWith('.init_array'))) {
      if (s.addr !== 0) throw new LinkErrorV6(`${filename}: section ${s.name} has an address`)
      const sec = new Section(name, s.data, Math.max(s.addralign, 1), filename)
      byIndex.set(s.index, sec)
      env.sections.push(sec)
    } else if (['.literal', '.text', '.rodata', '.data.rel.ro', '.bss'].some((p) => name.startsWith(p))) {
      if (s.addr !== 0) throw new LinkErrorV6(`${filename}: section ${s.name} has an address`)
      const sec = new Section(name, s.data, s.addralign, filename)
      byIndex.set(s.index, sec)
      if (name.startsWith('.literal')) env.literalSections.push(sec)
      else env.sections.push(sec)
    } else if (s.name.startsWith('.data')) {
      throw new LinkErrorV6(`${filename}: ${s.name} non-empty`)
    }
  }

  const symtab: Sym[] = elf.symbols.map((sym) => ({ ...sym, filename }))
  for (const sym of symtab) {
    // A definition in a group left out: the kept group's definition stands in for it.
    if (discarded.has(sym.shndx) && isGlobal(sym))
      Object.assign(sym, { shndx: SHN_UNDEF, value: 0, bind: STB_GLOBAL })
  }
  for (const [target, { section, entries }] of elf.relocations) {
    const sec = byIndex.get(target)
    if (!sec) continue
    sec.reloc = entries.map((r) => ({ offset: r.offset, type: r.type, addend: r.addend ?? 0, sym: symtab[r.symbol] }))
    const lost = sec.reloc.find((r) => r.sym.bind === STB_LOCAL && discarded.has(r.sym.shndx))
    if (lost) {
      throw new LinkErrorV6(
        `${filename}: ${section.name} refers to ${lost.sym.name || elf.sections[lost.sym.shndx].name}, ` +
          'in a COMDAT group another object already brought',
      )
    }
  }
  // clang leaves constant data with relocations in .rodata; GCC's -fpic puts it in .data.rel.ro.
  for (const sec of env.arch.machine === EM_XTENSA ? byIndex.values() : []) {
    if (sec.name.startsWith('.rodata') && sec.reloc.length) sec.name = `.data.rel.ro${sec.name.slice(7)}`
  }

  const dups: string[] = []
  for (const sym of symtab) {
    const sec = byIndex.get(sym.shndx)
    if (sec) {
      sym.section = sec
      if (isGlobal(sym)) {
        env.definedSyms.push(sym)
        const known = env.knownSyms.get(sym.name)
        // A weak definition (outside a COMDAT group) may come more than once: a strong one wins, else the first.
        if (known && cxx && (isWeak(sym) || isWeak(known))) {
          if (isWeak(known) && !isWeak(sym)) env.knownSyms.set(sym.name, sym)
          continue
        }
        if (known) dups.push(`duplicate symbol: ${sym.name}`)
        env.knownSyms.set(sym.name, sym)
      }
    } else if (sym.shndx === SHN_UNDEF && (sym.bind === STB_GLOBAL || (cxx && isWeak(sym)))) {
      env.unresolvedSyms.push(sym)
    }
  }
  if (dups.length) throw new LinkErrorV6(dups.join('\n'))
}

function buildGotXtensa(env: Env): void {
  for (const sec of env.literalSections) {
    if (sec.data.length % WORD_SIZE) throw new LinkErrorV6(`${sec.filename}: ${sec.name} is not whole words`)
    const words = new Map<number, string | number>()
    env.xtLiterals.set(sec, words)
    for (const r of sec.reloc) {
      const s = r.sym
      if (r.type !== R_XTENSA_32 && r.type !== R_XTENSA_PLT) {
        throw new LinkErrorV6(`${sec.filename}: relocation type ${r.type} in ${sec.name}`)
      }
      if (r.offset % WORD_SIZE) throw new LinkErrorV6(`${sec.filename}: unaligned literal at ${r.offset}`)
      let existing = u32(sec.data, r.offset)
      let name: string
      let addend = 0
      // A section, or a local symbol, is one object's own: key it by file too, or two objects'
      // .rodata.str1.1+0x0 would share one GOT entry (micropython#20102).
      if (s.type === STT_SECTION) {
        if (!s.section) throw new LinkErrorV6(`${sec.filename}: literal points into an unknown section`)
        existing += r.addend
        name = `${s.section.filename}:${s.section.name}+0x${existing.toString(16)}`
      } else {
        if (existing !== 0) throw new LinkErrorV6(`${sec.filename}: literal for ${s.name} is not zero`)
        name = isGlobal(s) ? s.name : `${s.filename}:${s.name}`
        if (r.addend !== 0) name += `+0x${r.addend.toString(16)}`
        addend = r.addend
      }
      words.set(r.offset, name)
      if (env.gotEntries.has(name)) continue
      env.gotEntries.set(name, { name, sym: s, offset: 0, linkAddr: existing, addend, secName: '' })
    }
    // The other words are plain constants.
    for (let i = 0; i < sec.data.length; i += WORD_SIZE) {
      if (words.has(i)) continue
      const value = u32(sec.data, i)
      words.set(i, value)
      if (!env.litEntries.has(value)) env.litEntries.set(value, { value, offset: env.litEntries.size * WORD_SIZE })
    }
  }
}

function buildGotGeneric(env: Env): void {
  for (const sec of env.sections) {
    for (const r of sec.reloc) {
      const s = r.sym
      if (!isGlobal(s) || !env.arch.gotRelocs.includes(r.type)) continue
      if (s.type === STT_SECTION || !s.name) throw new LinkErrorV6(`${s.filename}: GOT entry for a section`)
      if (env.gotEntries.has(s.name)) continue
      env.gotEntries.set(s.name, { name: s.name, sym: s, offset: 0, linkAddr: 0, addend: 0, secName: '' })
    }
  }
}

function populateGot(env: Env): void {
  for (const g of env.gotEntries.values()) {
    const sym = g.sym.resolved ?? g.sym
    if (sym.tableIndex !== undefined) {
      // A firmware symbol: the loader adds the entry's address to the word.
      g.secName = '.table'
      g.linkAddr = g.addend
    } else if (['memcpy', 'memset', 'memmove'].includes(sym.name)) {
      g.secName = `.external.${sym.name}`
      g.linkAddr = 0
    } else {
      if (!sym.section) throw new LinkErrorV6(`${sym.filename}: symbol ${sym.name} has no section`)
      g.secName = sym.section.name
      g.linkAddr += sym.section.addr + sym.value
      if (!sym.section.name.startsWith('.external')) g.linkAddr += g.addend
    }
  }
  const rank = (g: GotEntry) =>
    Number(g.secName.startsWith('.external') || g.secName === '.table') +
    2 * Number(g.secName.startsWith('.text')) +
    3 * Number(g.secName.startsWith('.rodata') || g.secName.startsWith('.data.rel.ro')) +
    4 * Number(g.secName.startsWith('.bss'))
  const gotList = [...env.gotEntries.values()].sort((a, b) => rank(a) - rank(b))

  let offset = 0
  for (const g of gotList) {
    g.offset = offset
    offset += WORD_SIZE
    writeU32(env.fullText, env.gotSection.addr + g.offset, g.linkAddr)
  }

  for (const g of gotList) {
    let dest: string | number
    if (['mp_native_qstr_table', 'mp_native_obj_table', 'mp_fun_table'].includes(g.name)) dest = g.name
    else if (g.name.startsWith('mp_fun_table+0x')) dest = Math.floor(parseInt(g.name.split('+')[1], 16) / WORD_SIZE)
    else if (g.secName === '.external.mp_fun_table') dest = g.sym.funTableOffset ?? 0
    else if (g.secName.startsWith('.external.mem'))
      dest = g.secName.includes('memset') ? MP_FUN_TABLE_MEMSET : MP_FUN_TABLE_MEMMOVE
    else if (g.secName === '.table') {
      env.mpyRelocs.push([
        '.text',
        env.gotSection.addr + g.offset,
        { entry: (g.sym.resolved ?? g.sym).tableIndex ?? 0 },
      ])
      continue
    } else if (env.table && (g.sym.resolved ?? g.sym).section?.block) {
      // C++ modules: by where the loader puts the symbol's section
      dest = `.${(g.sym.resolved ?? g.sym).section?.block}`
    } else if (g.secName.startsWith('.text')) dest = '.text'
    else if (g.secName.startsWith('.rodata')) dest = '.rodata'
    else if (g.secName.startsWith('.data.rel.ro')) dest = '.data.rel.ro'
    else if (g.secName.startsWith('.bss')) dest = '.bss'
    else throw new LinkErrorV6(`GOT entry ${g.name} in section ${g.secName}`)
    env.mpyRelocs.push(['.text', env.gotSection.addr + g.offset, dest])
  }
}

function populateLit(env: Env): void {
  for (const { value, offset } of env.litEntries.values()) writeU32(env.fullText, env.litSection.addr + offset, value)
}

function doRelocationText(env: Env, textAddr: number, r: Reloc): void {
  if (env.arch.machine === EM_RISCV) doRelocationRiscv(env, textAddr, r)
  else doRelocationXtensa(env, textAddr, r)
}

function doRelocationXtensa(env: Env, textAddr: number, r: Reloc): void {
  let s = r.sym
  const rOffset = r.offset + textAddr
  if (r.type === R_XTENSA_32 && !isGlobal(s)) {
    // A word in the text pointing elsewhere in the text: fixed once laid out.
    s = s.resolved ?? s
    const sec = s.section
    if (!sec) throw new LinkErrorV6(`${s.filename}: symbol ${s.name} has no section`)
    if (sec.name.startsWith('.rodata')) {
      throw new LinkErrorV6('fixed relocation to rodata with rodata referenced via GOT')
    }
    if (sec.name.startsWith('.bss')) {
      throw new LinkErrorV6(`${s.filename}: fixed relocation to bss (bss variables can't be static)`)
    }
    if (sec.name.startsWith('.external')) {
      throw new LinkErrorV6(`${s.filename}: fixed relocation to external symbol: ${s.name}`)
    }
    const reloc = sec.addr + s.value - rOffset + r.addend
    writeU32(env.fullText, rOffset, (u32(env.fullText, rOffset) + reloc) >>> 0)
  } else if (r.type === R_XTENSA_SLOT0_OP) {
    const sec = s.section
    // Branches and loops within the text are already resolved.
    if (sec?.name.startsWith('.text')) return
    if (!sec?.name.startsWith('.literal')) {
      throw new LinkErrorV6(`${s.filename}: l32r from ${sec?.name ?? s.name}, not a literal pool`)
    }
    const lit = env.xtLiterals.get(sec)?.get(r.addend)
    if (lit === undefined) throw new LinkErrorV6(`${s.filename}: l32r to ${sec.name}+${r.addend}, not a literal`)
    const addr =
      typeof lit === 'string'
        ? env.gotSection.addr + (env.gotEntries.get(lit)?.offset ?? 0)
        : env.litSection.addr + (env.litEntries.get(lit)?.offset ?? 0)
    const reloc = addr - rOffset
    const t = env.fullText
    if ((t[rOffset] & 0xf) !== 1) throw new LinkErrorV6(`${s.filename}: R_XTENSA_SLOT0_OP not on an l32r`)
    // The offset field is set, not added to: GCC leaves 0 in it and clang 0xffff.
    const imm16 = (reloc >> 2) & 0xffff
    t[rOffset + 1] = imm16 & 0xff
    t[rOffset + 2] = imm16 >> 8
  } else if ([R_XTENSA_DIFF32, R_XTENSA_PDIFF32, R_XTENSA_NDIFF32, R_XTENSA_ASM_EXPAND].includes(r.type)) {
    // Relaxation and debug relocations within the text.
    if (!s.section || s.section.name.startsWith('.text')) return
    throw new LinkErrorV6(`${s.filename}: relocation type ${r.type} to ${s.section.name}`)
  } else {
    throw new LinkErrorV6(`${s.filename}: unsupported relocation type ${r.type} for ${s.name}`)
  }
}

const RISCV_ADDSUB: Record<number, [size: number, bits: number, sign: number]> = {
  [R_RISCV_ADD8]: [1, 8, 1],
  [R_RISCV_ADD16]: [2, 16, 1],
  [R_RISCV_ADD32]: [4, 32, 1],
  [R_RISCV_SUB6]: [1, 6, -1],
  [R_RISCV_SUB8]: [1, 8, -1],
  [R_RISCV_SUB16]: [2, 16, -1],
  [R_RISCV_SUB32]: [4, 32, -1],
}
const RISCV_SET: Record<number, [size: number, bits: number]> = {
  [R_RISCV_SET6]: [1, 6],
  [R_RISCV_SET8]: [1, 8],
  [R_RISCV_SET16]: [2, 16],
  [R_RISCV_SET32]: [4, 32],
}
const RISCV_PCREL = [
  R_RISCV_JAL,
  R_RISCV_RVC_BRANCH,
  R_RISCV_RVC_JUMP,
  R_RISCV_CALL,
  R_RISCV_CALL_PLT,
  R_RISCV_BRANCH,
  R_RISCV_32_PCREL,
  R_RISCV_PLT32,
]

function readLe(data: number[], o: number, size: number): number {
  let v = 0
  for (let i = size - 1; i >= 0; i--) v = v * 256 + data[o + i]
  return v
}

function writeLe(data: number[], o: number, size: number, value: number): void {
  for (let i = 0; i < size; i++) {
    data[o + i] = value % 256
    value = Math.floor(value / 256)
  }
}

// value modulo 2**bits, as Python's `value & mask` gives it for negative values too.
const lowBits = (value: number, bits: number): number => ((value % 2 ** bits) + 2 ** bits) % 2 ** bits

// mpy_ld.py's do_relocation_text and process_riscv32_relocation for EM_RISCV.
function doRelocationRiscv(env: Env, textAddr: number, r: Reloc): void {
  const s = r.sym.resolved ?? r.sym
  const t = env.fullText
  const rOffset = r.offset + textAddr
  const where = `${r.sym.filename}: ${r.sym.name || 'relocation'}`
  if ([R_RISCV_TLS_GD_HI20, R_RISCV_TLSDESC_HI20, 63, 64, R_RISCV_TLSDESC_CALL].includes(r.type)) {
    throw new LinkErrorV6(`${where}: RISC-V TLS relocation`)
  }
  if ([R_RISCV_TPREL_HI20, R_RISCV_TPREL_LO12_I, R_RISCV_TPREL_LO12_S, R_RISCV_TPREL_ADD].includes(r.type)) {
    throw new LinkErrorV6(`${where}: RISC-V TP-relative relocation`)
  }
  if (r.type === R_RISCV_SET_ULEB128 || r.type === R_RISCV_SUB_ULEB128) {
    throw new LinkErrorV6(`${where}: RISC-V ULEB128 relocation`)
  }
  // Nothing is relaxed, so these change nothing.
  if (r.type === R_RISCV_RELAX || r.type === R_RISCV_ALIGN) return

  const symAddr = (): number => {
    if (!s.section) throw new LinkErrorV6(`${where}: symbol ${s.name} has no section`)
    return s.section.addr + s.value
  }
  const gotAddr = (): number => {
    const g = env.gotEntries.get(s.name)
    if (!g) throw new LinkErrorV6(`${where}: no GOT entry for ${s.name}`)
    return env.gotSection.addr + g.offset
  }
  const patch32 = (o: number, f: (existing: number) => number) => writeU32(t, o, f(u32(t, o)) >>> 0)
  const patch16 = (o: number, f: (existing: number) => number) => {
    const v = f(t[o] | (t[o + 1] << 8)) & 0xffff
    t[o] = v & 0xff
    t[o + 1] = v >> 8
  }

  if (r.type === R_RISCV_GOT_HI20 || r.type === R_RISCV_PCREL_HI20 || r.type === R_RISCV_HI20) {
    // The loader puts .bss apart from the text, so code cannot reach it by its own address; mpy_ld.py
    // links it anyway, and the module crashes (a static variable: GCC and clang reach those so).
    const target = s.section?.name ?? ''
    const inText = s.section?.block === 'text'
    if (r.type !== R_RISCV_GOT_HI20 && s.tableIndex !== undefined) {
      throw new LinkErrorV6(
        `${s.filename}: firmware symbol ${s.name} reached relative to the PC (compile with -fpic)`,
      )
    }
    if (r.type !== R_RISCV_GOT_HI20 && ((target.startsWith('.bss') && !inText) || target.startsWith('.external'))) {
      throw new LinkErrorV6(
        target.startsWith('.bss')
          ? `${s.filename}: fixed relocation to bss (bss variables can't be static): ${s.name || target}`
          : `${s.filename}: fixed relocation to external symbol: ${s.name}`,
      )
    }
    let reloc: number
    if (r.type === R_RISCV_GOT_HI20) reloc = gotAddr() + r.addend - rOffset
    else if (r.type === R_RISCV_PCREL_HI20) reloc = symAddr() + r.addend - rOffset
    else reloc = symAddr() + r.addend
    r.computed = reloc
    const [upper] = splitRiscvAddress(reloc)
    patch32(rOffset, (e) => (e & 0xfff) | upper)
  } else if ([R_RISCV_PCREL_LO12_I, R_RISCV_PCREL_LO12_S, R_RISCV_LO12_I, R_RISCV_LO12_S].includes(r.type)) {
    // The symbol is the label on the HI20 instruction this pairs with.
    const parent = s.section?.reloc.find(
      (p) => p.offset === s.value && [R_RISCV_GOT_HI20, R_RISCV_PCREL_HI20, R_RISCV_HI20].includes(p.type),
    )
    if (parent?.computed === undefined) {
      throw new LinkErrorV6(`${where}: no HI20 relocation before this LO12 one (absolute addressing?)`)
    }
    const [, lower] = splitRiscvAddress(parent.computed)
    if (r.type === R_RISCV_PCREL_LO12_I || r.type === R_RISCV_LO12_I) {
      patch32(rOffset, (e) => (e & 0xfffff) | ((lower & 0xfff) << 20))
    } else {
      // An S-type store: keep the opcode, funct3, rs1 and rs2; the offset is split over two fields.
      patch32(rOffset, (e) => (e & 0x01fff07f) | ((lower & 0xfe0) << 20) | ((lower & 0x1f) << 7))
    }
  } else if (RISCV_PCREL.includes(r.type)) {
    const reloc = symAddr() + r.addend - rOffset
    if (r.type === R_RISCV_RVC_BRANCH) {
      patch16(
        rOffset,
        (e) =>
          (e & 0xe383) |
          ((reloc & 0x100) << 4) |
          ((reloc & 0xc0) >> 1) |
          ((reloc & 0x20) >> 3) |
          ((reloc & 0x18) << 7) |
          ((reloc & 0x06) << 2),
      )
    } else if (r.type === R_RISCV_RVC_JUMP) {
      patch16(
        rOffset,
        (e) =>
          (e & 0xe003) |
          ((reloc & 0x800) << 1) |
          ((reloc & 0x400) >> 2) |
          ((reloc & 0x300) << 1) |
          ((reloc & 0x80) >> 1) |
          ((reloc & 0x40) << 1) |
          ((reloc & 0x20) >> 3) |
          ((reloc & 0x10) << 7) |
          ((reloc & 0x0e) << 2),
      )
    } else if (r.type === R_RISCV_CALL || r.type === R_RISCV_CALL_PLT) {
      // auipc + jalr
      const [upper, lower] = splitRiscvAddress(reloc)
      patch32(rOffset, (e) => (e & 0xfff) | upper)
      patch32(rOffset + 4, (e) => (e & 0xfffff) | (lower << 20))
    } else if (r.type === R_RISCV_BRANCH) {
      patch32(
        rOffset,
        (e) =>
          (e & 0x01fff07f) |
          ((reloc & 0x1000) << 19) |
          ((reloc & 0x800) >> 4) |
          ((reloc & 0x7e0) << 20) |
          ((reloc & 0x1e) << 7),
      )
    } else if (r.type === R_RISCV_JAL) {
      patch32(
        rOffset,
        (e) =>
          (e & 0xfff) |
          ((reloc & 0x100000) << 11) |
          (reloc & 0xff000) |
          ((reloc & 0x800) << 9) |
          ((reloc & 0x7fe) << 20),
      )
    } else {
      // R_RISCV_32_PCREL, R_RISCV_PLT32: the distance from here.
      writeU32(t, rOffset, reloc >>> 0)
    }
  } else if (r.type in RISCV_ADDSUB) {
    // Label differences, e.g. in jump tables.
    const [size, bits, sign] = RISCV_ADDSUB[r.type]
    const value = symAddr() + r.addend
    const existing = readLe(t, rOffset, size)
    const low = lowBits(lowBits(existing, bits) + value * sign, bits)
    writeLe(t, rOffset, size, existing - lowBits(existing, bits) + low)
  } else if (r.type in RISCV_SET) {
    const [size, bits] = RISCV_SET[r.type]
    const value = symAddr() + r.addend
    const existing = readLe(t, rOffset, size)
    writeLe(t, rOffset, size, existing - lowBits(existing, bits) + lowBits(value, bits))
  } else {
    throw new LinkErrorV6(`${where}: unsupported RISC-V relocation type ${r.type}`)
  }
}

function doRelocationData(env: Env, textAddr: number, r: Reloc, where?: Section): void {
  const s = r.sym.resolved ?? r.sym
  const rOffset = r.offset + textAddr
  if (r.type !== (env.arch.machine === EM_RISCV ? R_RISCV_32 : R_XTENSA_32)) {
    throw new LinkErrorV6(`${s.filename}: unsupported data relocation type ${r.type} for ${s.name}`)
  }
  if (rOffset % WORD_SIZE) throw new LinkErrorV6(`unaligned data relocation at ${rOffset}`)
  // C++ modules: the word is where the loader puts its section, and points where the loader puts the target's.
  const base: '.text' | '.rodata' =
    env.table && where?.block
      ? where.block === 'text'
        ? '.text'
        : '.rodata'
      : env.arch.separateRodata
        ? '.rodata'
        : '.text'
  const data = base === '.rodata' ? env.fullRodata : env.fullText
  if (s.tableIndex !== undefined) {
    // A firmware symbol: the loader adds the entry's address to the addend.
    writeU32(data, rOffset, (u32(data, rOffset) + r.addend) >>> 0)
    env.mpyRelocs.push([base, rOffset, { entry: s.tableIndex }])
    return
  }
  const sec = s.section
  if (!sec) throw new LinkErrorV6(`${s.filename}: data relocation to ${s.name}, which has no section`)
  const addr = sec.addr + s.value + r.addend
  let kind: string | number
  if (env.table && sec.block && !sec.name.startsWith('.external')) {
    writeU32(data, rOffset, (u32(data, rOffset) + addr) >>> 0)
    kind = `.${sec.block}`
  } else if (['.text', '.rodata', '.data.rel.ro', '.bss'].some((p) => sec.name.startsWith(p))) {
    writeU32(data, rOffset, (u32(data, rOffset) + addr) >>> 0)
    kind = sec.name
  } else if (sec.name === '.external.mp_fun_table') {
    if (addr !== 0) throw new LinkErrorV6(`${s.filename}: offset into ${s.name}`)
    kind = s.funTableOffset ?? 0
  } else {
    throw new LinkErrorV6(`${s.filename}: data relocation to section ${sec.name} (${s.name})`)
  }
  env.mpyRelocs.push([base, rOffset, kind])
}

function generateEntryPointJump(env: Env): number[] {
  const entry = env.findSym('mpy_init')
  if (!entry.section) throw new LinkErrorV6('mpy_init has no section')
  const address = entry.section.addr + entry.value
  const alignment = entry.section.alignment
  // mpy_ld.py 1.29 leaves the jump out when mpy_init is at 0; for Xtensa (its address is only known
  // once laid out, after the jump) the clang patch keeps it.
  if (address === 0 && !env.arch.delayedEntry) return []
  const asmJump = env.arch.machine === EM_RISCV ? asmJumpRiscv : asmJumpXtensa
  for (let gap = alignment; ; gap += alignment) {
    const jump = asmJump(address + gap)
    if (jump.length <= gap) return [...jump, ...new Array<number>(gap - jump.length).fill(0)]
  }
}

/**
 * C++ modules: every object's .init_array together, between two empty sections that hold __init_array_start and
 * __init_array_end (the glue's mpy_init calls each entry), after the module's other data.
 * @param env the link
 */
function placeInitArray(env: Env): void {
  const inits = env.sections.filter((sec) => sec.name.startsWith('.init_array'))
  env.sections = env.sections.filter((sec) => !sec.name.startsWith('.init_array'))
  const start = new Section('.init_array.start', new Uint8Array(0), WORD_SIZE, '<internal>')
  const end = new Section('.init_array.end', new Uint8Array(0), 1, '<internal>')
  env.sections.push(start, ...inits, end)
  for (const [name, section] of [
    ['__init_array_start', start],
    ['__init_array_end', end],
  ] as const) {
    if (env.knownSyms.has(name)) throw new LinkErrorV6(`the module defines ${name}`)
    const sym: ElfSymbol = { index: -1, name, value: 0, size: 0, bind: STB_GLOBAL, type: 0, other: 0, shndx: 0 }
    env.knownSyms.set(name, { ...sym, filename: '<internal>', section })
  }
}

/**
 * Where the loader puts a section: the text (code, and on RISC-V everything a C++ module has, since code
 * reaches it relative to the PC), the rodata block or the bss block.
 * @param env the link
 * @param sec the section
 * @returns its block
 */
function blockOf(env: Env, sec: Section): 'text' | 'rodata' | 'bss' {
  const data = ['.rodata', '.data', '.init_array'].some((p) => sec.name.startsWith(p))
  if (env.table && env.arch.machine === EM_RISCV) return 'text'
  if (sec.name.startsWith('.bss')) return 'bss'
  if (data && (env.arch.separateRodata || (env.table && !sec.name.startsWith('.rodata')))) return 'rodata'
  return 'text'
}

/**
 * Binds every definition the link did not choose (a weak one beside a strong one, or a second weak one) to the
 * chosen one, so that each object's references, its own included, go to that one.
 * @param env the link
 */
function bindDuplicates(env: Env): void {
  for (const sym of env.definedSyms) {
    const chosen = env.knownSyms.get(sym.name)
    if (chosen && chosen !== sym) sym.resolved = chosen
  }
}

function linkObjects(env: Env, nQstrVals: number): void {
  const xtensa = env.arch.machine === EM_XTENSA
  bindDuplicates(env)
  if (env.table) placeInitArray(env)
  if (xtensa) buildGotXtensa(env)
  else buildGotGeneric(env)
  env.gotSection = new Section('GOT', new Uint8Array(env.gotEntries.size * WORD_SIZE), WORD_SIZE)
  if (xtensa) {
    env.sections.unshift(env.gotSection)
    env.litSection = new Section('LIT', new Uint8Array(env.litEntries.size * WORD_SIZE), WORD_SIZE)
    env.sections.splice(1, 0, env.litSection)
  } else {
    env.sections.push(env.gotSection)
  }
  const qstrTable = new Section('.external.qstr_table', new Uint8Array(nQstrVals * QSTR_ENTRY_SIZE), QSTR_ENTRY_SIZE)
  const objTable = new Section('.external.obj_table', new Uint8Array(0), WORD_SIZE)

  const funTableSection = new Section('.external.mp_fun_table', new Uint8Array(0), 0)
  const errors: string[] = []
  for (const sym of env.unresolvedSyms) {
    if (sym.value !== 0) throw new LinkErrorV6(`${sym.filename}: undefined symbol ${sym.name} has a value`)
    if (sym.name === '_GLOBAL_OFFSET_TABLE_') continue
    if (sym.name === 'mp_fun_table') sym.section = new Section('.external', new Uint8Array(0), 0)
    else if (sym.name === 'mp_native_qstr_table') sym.section = qstrTable
    else if (sym.name === 'mp_native_obj_table') sym.section = objTable
    else if (env.knownSyms.has(sym.name)) sym.resolved = env.knownSyms.get(sym.name)
    else if (sym.name in FUN_TABLE) {
      sym.section = funTableSection
      sym.funTableOffset = FUN_TABLE[sym.name]
    } else if (['memset', 'memcpy', 'memmove'].includes(sym.name)) {
      // Xtensa: through the GOT, to mp_fun_table's memset and memmove (populateGot). RISC-V calls
      // a stub that jumps through a word of its own, which the loader fills from mp_fun_table.
      if (xtensa) continue
      const n = sym.name === 'memset' ? 'memset' : 'memmove'
      let section = env.sections.find((s) => s.name === `.internal.${n}`)
      if (!section) {
        const [code, offset] = asmJumpAbsWordRiscv32()
        section = new Section(`.internal.${n}`, new Uint8Array(code), WORD_SIZE, '<internal>')
        section.internal = { offset, index: n === 'memset' ? MP_FUN_TABLE_MEMSET : MP_FUN_TABLE_MEMMOVE }
        env.sections.splice(1, 0, section)
      }
      sym.section = section
    } else if (env.table && Object.hasOwn(env.table.symbols, sym.name)) {
      // A firmware symbol: through the GOT (data, Xtensa's calls) or, for RISC-V's calls, a stub of its own.
      sym.tableIndex = env.table.symbols[sym.name]
      if (!xtensa) {
        let section = env.sections.find((s) => s.name === `.internal.table.${sym.name}`)
        if (!section) {
          const [code, offset] = asmJumpTableRiscv32()
          section = new Section(`.internal.table.${sym.name}`, new Uint8Array(code), WORD_SIZE, '<internal>')
          section.tableStub = { offset, entry: sym.tableIndex }
          env.sections.push(section)
        }
        sym.section = section
      }
    } else if (env.table) {
      errors.push(
        `${sym.filename}: undefined symbol: ${sym.name}: neither the module nor the firmware's function table ` +
          `(SpotPear ESP ABI ${env.table.abi}) defines it`,
      )
    } else errors.push(`${sym.filename}: undefined symbol: ${sym.name}`)
  }
  if (errors.length) throw new LinkErrorV6(errors.join('\n'))

  const jump = generateEntryPointJump(env)
  env.entryTrampolineLen = jump.length
  env.fullText = jump
  for (const sec of env.sections) {
    let data: number[]
    if (env.table) {
      sec.block = blockOf(env, sec)
      data = sec.block === 'text' ? env.fullText : sec.block === 'rodata' ? env.fullRodata : env.fullBss
    } else if (env.arch.separateRodata && (sec.name.startsWith('.rodata') || sec.name.startsWith('.data.rel.ro')))
      data = env.fullRodata
    else if (sec.name.startsWith('.bss')) data = env.fullBss
    else data = env.fullText
    sec.addr = alignTo(data.length, Math.max(sec.alignment, 1))
    while (data.length < sec.addr) data.push(0)
    for (const b of sec.data) data.push(b)
  }

  populateGot(env)
  if (xtensa) populateLit(env)

  for (const sec of env.sections) {
    if (sec.internal) env.mpyRelocs.push(['.text', sec.addr + sec.internal.offset, sec.internal.index])
    if (sec.tableStub) env.mpyRelocs.push(['.text', sec.addr + sec.tableStub.offset, { entry: sec.tableStub.entry }])
    for (const r of sec.reloc) {
      if (sec.name.startsWith('.text') || sec.name.startsWith('.rodata')) doRelocationText(env, sec.addr, r)
      else if (sec.name.startsWith('.data.rel.ro')) doRelocationData(env, sec.addr, r, sec)
      else if (env.table && (sec.name.startsWith('.data') || sec.name.startsWith('.init_array')))
        doRelocationData(env, sec.addr, r, sec)
      else throw new LinkErrorV6(`relocations in section ${sec.name}`)
    }
  }
}

class MpyWriter {
  bytes: number[] = []

  writeBytes(b: Iterable<number>): void {
    for (const x of b) this.bytes.push(x)
  }

  writeUint(val: number): void {
    const b = [val & 0x7f]
    val = Math.floor(val / 128)
    while (val) {
      b.unshift(0x80 | (val & 0x7f))
      val = Math.floor(val / 128)
    }
    this.writeBytes(b)
  }

  writeQstr(s: string, staticQstrs: string[]): void {
    const i = staticQstrs.indexOf(s)
    if (i >= 0) {
      this.writeUint(((i + 1) << 1) | 1)
      return
    }
    const ascii = [...s].map((c) => c.charCodeAt(0))
    if (ascii.some((c) => c > 0x7f)) throw new LinkErrorV6(`qstr ${s} is not ASCII`)
    this.writeUint(ascii.length << 1)
    this.writeBytes(ascii)
    this.writeBytes([0])
  }

  writeReloc(base: string, offset: number, dest: number, n: number): void {
    if (dest > 2 && n > 1) {
      // dest > 2 cannot encode n.
      for (let i = 0; i < n; i++) this.writeReloc(base, offset + i, dest, 1)
      return
    }
    if (dest <= 2) dest = (dest << 1) | Number(n > 1)
    else if (!(dest >= 6 && dest <= 127 && n === 1)) throw new LinkErrorV6(`bad relocation: dest ${dest}, n ${n}`)
    // mpy_ld.py never records the previous base, so every relocation carries its offset.
    this.writeBytes([(dest << 1) | 1])
    this.writeUint((offset << 1) | (base === '.text' ? 0 : 1))
    if (n > 1) this.writeUint(n)
  }
}

export interface LinkOptionsV6 {
  arch: V6Arch
  /** The firmware's static qstrs (py/makeqstrdata.py static_qstr_list of its MicroPython). */
  staticQstrs: string[]
  /** The module's own qstrs, in its config header's order (see qstrValsFromConfigHeaderV6). */
  qstrVals: string[]
  /** The name the .mpy records as its source, by default `module.mpy`. */
  sourceName?: string
  /**
   * RISC-V: the float ABI of the firmware, whose functions take floats in integer registers (soft,
   * ilp32) or in FP ones (single, ilp32f: the ESP32-P4's). Every object must have it. Without it,
   * the objects must only agree with each other.
   */
  floatAbi?: 'soft' | 'single'
  /**
   * Static libraries (ar archives, e.g. the toolchain's libgcc.a): their members that define a
   * symbol the objects need are linked too, as mpy_ld.py's -l does.
   */
  libraries?: { name: string; data: Uint8Array }[]
  /** A SpotPear ESP32 firmware's function table: links a C++ module against it (see the top of the file). */
  table?: FunctionTable
}

export interface LinkResultV6 {
  mpy: Uint8Array
  textSize: number
  rodataSize: number
  bssSize: number
  gotEntries: number
  /** The archive members that were linked, as `archive:member`. */
  libraryObjects: string[]
  /** The function table entries the module uses (C++ modules). */
  tableUsed: string[]
  /** The sections left out because an earlier object brought the same COMDAT group, as `object:section`. */
  discarded: string[]
  /** Where each global symbol the module defines went: the loader's block and the offset in it. */
  symbols: Record<string, { block: 'text' | 'rodata' | 'bss'; offset: number }>
}

interface ArchiveMember {
  archive: string
  name: string
  data: Uint8Array
  defs: Set<string>
  undefs: Set<string>
  weak: Set<string>
}

/**
 * The members of a System V (GNU) ar archive with their global symbols, as ar_util.py reads them.
 * @param name the archive's name, for messages
 * @param data the archive's bytes
 * @returns its ELF members
 */
export function readArchive(name: string, data: Uint8Array): ArchiveMember[] {
  const magic = '!<arch>\n'
  if (String.fromCharCode(...data.subarray(0, 8)) !== magic) throw new LinkErrorV6(`${name}: not an ar archive`)
  const text = (a: number, b: number) => String.fromCharCode(...data.subarray(a, b))
  const members: ArchiveMember[] = []
  let longNames = ''
  for (let p = 8; p + 60 <= data.length;) {
    let id = text(p, p + 16).trimEnd()
    const size = parseInt(text(p + 48, p + 58).trim(), 10)
    const body = data.subarray(p + 60, p + 60 + size)
    p += 60 + size + (size & 1)
    if (id === '/' || id === '/SYM64/') continue
    if (id === '//') {
      longNames = String.fromCharCode(...body)
      continue
    }
    if (/^\/\d+$/.test(id)) {
      const start = parseInt(id.slice(1), 10)
      id = longNames.slice(start, longNames.indexOf('\n', start))
    }
    id = id.replace(/\/$/, '')
    if (body[0] !== 0x7f || body[1] !== 0x45) continue
    const elf = readElf(body, `${name}:${id}`)
    const m: ArchiveMember = {
      archive: name,
      name: id,
      data: body,
      defs: new Set(),
      undefs: new Set(),
      weak: new Set(),
    }
    for (const s of elf.symbols) {
      if (!isGlobal(s)) continue
      if (s.shndx !== SHN_UNDEF) m.defs.add(s.name)
      else m.undefs.add(s.name)
      if (isWeak(s)) m.weak.add(s.name)
    }
    members.push(m)
  }
  return members
}

/**
 * ar_util.resolve: the archive members that define the symbols, and what those need in turn.
 * @param archives the members of each archive, in search order
 * @param symbols the undefined symbols of the objects
 * @returns the members to link, in the order they were found
 */
function resolveArchives(archives: ArchiveMember[][], symbols: string[]): ArchiveMember[] {
  const objs: ArchiveMember[] = []
  const provided = new Set<string>()
  const stack = [...symbols]
  for (let symbol = stack.shift(); symbol !== undefined; symbol = stack.shift()) {
    if (provided.has(symbol)) continue
    for (const members of archives) {
      // The last member that defines it, as ar_util.py's symbol map has it.
      const m = [...members].reverse().find((x) => x.defs.has(symbol))
      if (!m) continue
      if (!objs.includes(m)) {
        objs.push(m)
        for (const d of m.defs) {
          if (provided.has(d) && !m.weak.has(d)) throw new LinkErrorV6(`multiple definitions for ${d}`)
          provided.add(d)
        }
        // Sorted, as for the objects' symbols: mpy_ld.py takes them in its sets' changing order.
        for (const u of [...m.undefs].sort()) if (!m.weak.has(u) && !provided.has(u)) stack.push(u)
      }
      break
    }
  }
  return objs
}

/**
 * Link Xtensa or RISC-V ELF objects into a native .mpy (version 6), like mpy_ld.py 1.29 (with the
 * clang patch).
 * @param objects the objects, in link order
 * @param options arch, qstrs and libraries
 * @returns the .mpy and what went into it
 */
export function linkMpyV6(objects: { name: string; data: Uint8Array }[], options: LinkOptionsV6): LinkResultV6 {
  if (!(options.arch in V6_ARCHS)) throw new LinkErrorV6(`unsupported arch ${options.arch}`)
  const env = new Env(ARCH_INFO[options.arch], options.table)
  if (options.floatAbi) {
    env.floatAbi = options.floatAbi
    env.floatAbiFrom = 'the firmware'
  }
  for (const o of objects) loadObjectFile(env, o.name, o.data)
  const libraryObjects: string[] = []
  if (options.libraries?.length) {
    const archives = options.libraries.map((l) => readArchive(l.name, l.data))
    // Sorted, so the link does not depend on the order mpy_ld.py's Python set happens to have.
    const wanted = [...new Set(env.unresolvedSyms.map((s) => s.name))]
      .filter((name) => !(options.table && Object.hasOwn(options.table.symbols, name)))
      .sort()
    for (const m of resolveArchives(archives, wanted)) {
      const name = `${m.archive}:${m.name}`
      libraryObjects.push(name)
      loadObjectFile(env, name, m.data)
    }
  }
  const { qstrVals } = options
  linkObjects(env, qstrVals.length)

  if (env.arch.delayedEntry) {
    // The entry jump, now that mpy_init's address is known.
    const jump = generateEntryPointJump(env)
    if (jump.length !== env.entryTrampolineLen) throw new LinkErrorV6('entry jump changed size')
    env.fullText.splice(0, jump.length, ...jump)
  } else {
    // The jump was made for mpy_init's offset in its section, as if that section came first.
    const entry = env.findSym('mpy_init')
    if (entry.section?.addr !== env.entryTrampolineLen) {
      throw new LinkErrorV6('mpy_init must be in the text of the first object')
    }
  }

  const out = new MpyWriter()
  out.writeBytes(['M'.charCodeAt(0), MPY_VERSION, (V6_ARCHS[options.arch] << 2) | MPY_SUB_VERSION, MP_SMALL_INT_BITS])
  out.writeUint(1 + qstrVals.length) // n_qstr
  out.writeUint(0) // n_obj
  out.writeQstr(options.sourceName ?? 'module.mpy', options.staticQstrs)
  for (const q of qstrVals) out.writeQstr(q, options.staticQstrs)
  out.writeUint((env.fullText.length << 3) | (MP_CODE_NATIVE_VIPER - MP_CODE_BYTECODE))
  out.writeBytes(env.fullText)

  let scopeFlags = MP_SCOPE_FLAG_VIPERRELOC
  if (env.fullRodata.length) scopeFlags |= MP_SCOPE_FLAG_VIPERRODATA
  if (env.fullBss.length) scopeFlags |= MP_SCOPE_FLAG_VIPERBSS
  out.writeUint(scopeFlags)
  if (env.fullRodata.length) out.writeUint(env.fullRodata.length)
  if (env.fullBss.length) out.writeUint(env.fullBss.length)
  if (env.fullRodata.length) out.writeBytes(env.fullRodata)

  // The function table's ABI first: a module for another ABI is refused before anything is relocated.
  if (options.table) {
    out.writeBytes([SPOTPEAR_RELOC_ABI << 1])
    out.writeUint(options.table.abi)
  }
  // Consecutive words with the same destination become one relocation with a count.
  let prev: { kind: number; base: string; offset: number; n: number } | undefined
  for (const [base, addr, rawKind] of env.mpyRelocs) {
    let kind: number
    if (typeof rawKind === 'object') {
      // An entry of the function table: op 126, the word's place, the entry.
      if (addr % WORD_SIZE) throw new LinkErrorV6(`unaligned relocation at ${addr}`)
      if (prev) out.writeReloc(prev.base, prev.offset - prev.n + 1, prev.kind, prev.n)
      prev = undefined
      out.writeBytes([(SPOTPEAR_RELOC_ENTRY << 1) | 1])
      out.writeUint(((addr / WORD_SIZE) << 1) | (base === '.text' ? 0 : 1))
      out.writeUint(rawKind.entry)
      continue
    }
    if (typeof rawKind === 'number') kind = 9 + rawKind
    else if (rawKind.startsWith('.text')) kind = 0
    else if (rawKind.startsWith('.rodata') || rawKind.startsWith('.data.rel.ro'))
      kind = env.arch.separateRodata ? 1 : 0
    else if (rawKind.startsWith('.bss')) kind = 2
    else if (rawKind === 'mp_native_qstr_table') kind = 6
    else if (rawKind === 'mp_native_obj_table') kind = 7
    else if (rawKind === 'mp_fun_table') kind = 8
    else throw new LinkErrorV6(`relocation to ${rawKind}`)
    if (addr % WORD_SIZE) throw new LinkErrorV6(`unaligned relocation at ${addr}`)
    const offset = addr / WORD_SIZE
    if (prev?.kind === kind && base === prev.base && offset === prev.offset + 1) {
      prev.n += 1
      prev.offset += 1
    } else {
      if (prev) out.writeReloc(prev.base, prev.offset - prev.n + 1, prev.kind, prev.n)
      prev = { kind, base, offset, n: 1 }
    }
  }
  if (prev) out.writeReloc(prev.base, prev.offset - prev.n + 1, prev.kind, prev.n)
  out.writeBytes([0xff])

  return {
    mpy: new Uint8Array(out.bytes),
    textSize: env.fullText.length,
    rodataSize: env.fullRodata.length,
    bssSize: env.fullBss.length,
    gotEntries: env.gotEntries.size,
    libraryObjects,
    tableUsed: [...new Set(env.unresolvedSyms.filter((s) => s.tableIndex !== undefined).map((s) => s.name))].sort(),
    discarded: env.discarded,
    symbols: symbolPlaces(env),
  }
}

/**
 * Where each global symbol the module defines went (LinkResultV6.symbols).
 * @param env the link, laid out
 * @returns the symbols by name
 */
function symbolPlaces(env: Env): LinkResultV6['symbols'] {
  const out: LinkResultV6['symbols'] = {}
  for (const [name, sym] of env.knownSyms) {
    const sec = sym.section
    if (!sec || sec.name.startsWith('.external')) continue
    const block =
      sec.block ??
      (sec.name.startsWith('.bss')
        ? 'bss'
        : env.arch.separateRodata && (sec.name.startsWith('.rodata') || sec.name.startsWith('.data.rel.ro'))
          ? 'rodata'
          : 'text')
    out[name] = { block, offset: sec.addr + sym.value }
  }
  return out
}
