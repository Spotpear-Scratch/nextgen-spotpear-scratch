// MicroPython's native module linker, tools/mpy_ld.py of MicroPython 1.18 (.mpy version 5),
// with SpotPear's --externs patch (tools/makecode-import/cpp/mpy_ld-1.18-externs.patch), for ARM,
// and with the SpotPear firmware's function table (tools/makecode-import/firmware/spotpear/spotpear_abi.h).
//
// The output is byte for byte what mpy_ld.py writes for the same objects. Beyond mpy_ld.py 1.18,
// which would stop with an assertion on these inputs, it also accepts what clang and C++ code
// produce: R_ARM_GOT_PREL (clang's form of a GOT load), R_ARM_ABS32 in the text (clang's
// -mlong-calls loads a callee's address from a literal pool, where GCC goes through the GOT),
// weak symbols, data relocations to symbols of another object or of the firmware, and any
// .rodata*/.data.rel.ro* section name in a data relocation.
//
// C++ is compiled one translation unit per file, so the inline functions and templates every unit
// uses come in COMDAT groups in each object: the first object's group is kept, the others' sections
// are left out, and their symbols are bound to the kept ones. Every reference to a symbol defined
// more than once goes to the one definition the link chose (a strong one over weak ones, else the
// first).
//
// Writable data (.data, .data.rel*: initialised globals, which C++ extensions have and mpy_ld.py
// refuses) is placed in the text, which the loader copies to RAM. So is the .bss when the code
// reaches a variable in it relative to the PC (a static variable, with clang's -fpic): the loader
// puts the .bss in a block of its own, at no fixed distance from the text.
//
// Static constructors (C++ global objects with a constructor): MicroPython's loader runs no
// .init_array, so the linker puts every object's .init_array together in the text, between the
// symbols __init_array_start and __init_array_end, and the module's mpy_init calls each entry
// (the generated glue does, see glue.ts) before it registers the module's functions.
import {
  comdatDiscards,
  EM_ARM,
  readElf,
  SHN_UNDEF,
  SHT_NOBITS,
  SHT_PROGBITS,
  STB_GLOBAL,
  STB_GNU_UNIQUE,
  STB_LOCAL,
  STB_WEAK,
  STT_FUNC,
  STT_NOTYPE,
  STT_OBJECT,
  type ElfSymbol,
} from './elf.ts'

const MPY_VERSION = 5
const MICROPY_PY_BUILTINS_STR_UNICODE = 2
const MP_SMALL_INT_BITS = 31
const QSTR_WINDOW_SIZE = 32
const MP_CODE_BYTECODE = 2
const MP_CODE_NATIVE_VIPER = 4
const MP_SCOPE_FLAG_VIPERRELOC = 0x10
const MP_SCOPE_FLAG_VIPERBSS = 0x40

const R_ARM_ABS32 = 2
const R_ARM_REL32 = 3
const R_ARM_THM_CALL = 10
const R_ARM_BASE_PREL = 25
const R_ARM_GOT_BREL = 26
const R_ARM_THM_JUMP24 = 30
const R_ARM_TARGET1 = 38 // ABS32 on this target; what .init_array entries use
const R_ARM_GOT_PREL = 96

const SHT_INIT_ARRAY = 14
const INIT_ARRAY = '.data.rel.ro.init_array'

/** MicroPython's native architectures for ARM Cortex-M. The micro:bit V2 firmware is `armv7em`. */
export const ARM_ARCHS = { armv7m: 5, armv7em: 6, armv7emsp: 7, armv7emdp: 8 } as const
export type ArmArch = keyof typeof ARM_ARCHS

const WORD_SIZE = 4
const QSTR_ENTRY_SIZE = 2
const ARCH_GOT = new Set([R_ARM_GOT_BREL, R_ARM_GOT_PREL])
const PC_RELATIVE = new Set([R_ARM_REL32, R_ARM_THM_CALL, R_ARM_THM_JUMP24])

// Objects mp_fun_table holds at fixed indices (py/nativeglue.h).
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
    'mp_stream_read_obj',
    'mp_stream_readinto_obj',
    'mp_stream_unbuffered_readline_obj',
    'mp_stream_write_obj',
  ].map((name, i) => [name, 67 + i]),
)

export class LinkError extends Error {}

/** The relocation ops of the SpotPear firmware's function table (spotpear_abi.h). */
export const SPOTPEAR_RELOC_ABI = 125
export const SPOTPEAR_RELOC_ENTRY = 126

class Section {
  readonly name: string
  readonly data: Uint8Array
  readonly alignment: number
  readonly filename?: string
  addr = 0
  reloc: Reloc[] = []
  constructor(name: string, data: Uint8Array, alignment: number, filename?: string) {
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
}

interface GotEntry {
  name: string
  sym: Sym
  offset: number
  linkAddr: number
  secName: string
}

/** A section name, an mp_fun_table index, or an entry of the firmware's function table. */
type MpyRelocKind = string | number | { entry: number }

class Env {
  sections: Section[] = []
  /** Every object's .init_array, in link order. */
  initArrays: Section[] = []
  /** The .bss goes in the text (see the top of this file). */
  bssInText = false
  knownSyms = new Map<string, Sym>()
  unresolvedSyms: Sym[] = []
  /** Every global symbol an object defines, also those the link did not choose (see bindDuplicates). */
  definedSyms: Sym[] = []
  /** The signatures of the COMDAT groups kept so far. */
  comdats = new Set<string>()
  /** The sections left out, as `object:section`. */
  discarded: string[] = []
  mpyRelocs: [string, number, MpyRelocKind][] = []
  gotEntries = new Map<string, GotEntry>()
  gotSection = new Section('GOT', new Uint8Array(0), WORD_SIZE)
  qstrValSection = new Section('.text.QSTR_VAL', new Uint8Array(0), QSTR_ENTRY_SIZE)
  qstrObjSection = new Section('.text.QSTR_OBJ', new Uint8Array(0), WORD_SIZE)
  fullText: number[] = []
  fullBss: number[] = []
  externsUsed = new Set<string>()
  readonly externs: Record<string, number>
  readonly table?: FunctionTable
  constructor(externs: Record<string, number>, table?: FunctionTable) {
    this.externs = externs
    this.table = table
  }

  findAddr(name: string): number {
    const s = this.knownSyms.get(name)
    if (!s?.section) throw new LinkError(`unknown symbol: ${name}`)
    return s.section.addr + s.value
  }
}

/**
 * Whether a section is in the module's .bss block rather than in its text.
 * @param env the link
 * @param sec the section
 * @returns true for a .bss section the loader allocates separately
 */
function inBss(env: Env, sec: Section): boolean {
  return sec.name.startsWith('.bss') && !env.bssInText
}

function alignTo(value: number, align: number): number {
  return (value + align - 1) & ~(align - 1)
}

function asmJumpArm(entry: number): number[] {
  const bOff = entry - 4
  let b0: number
  let b1: number
  if (bOff >> 11 === 0 || bOff >> 11 === -1) {
    // Signed value fits in 12 bits
    b0 = 0xe000 | ((bOff >> 1) & 0x07ff)
    b1 = 0
  } else {
    b0 = 0xf000 | ((bOff >> 12) & 0x07ff)
    b1 = 0xb800 | ((bOff >> 1) & 0x7ff)
  }
  return [b0 & 0xff, b0 >> 8, b1 & 0xff, b1 >> 8]
}

function readU32(data: number[], o: number): number {
  return (data[o] | (data[o + 1] << 8) | (data[o + 2] << 16) | (data[o + 3] << 24)) >>> 0
}

function writeU32(data: number[], o: number, value: number): void {
  for (let i = 0; i < 4; i++) data[o + i] = (value >>> (8 * i)) & 0xff
}

function isGlobal(sym: ElfSymbol): boolean {
  return sym.bind === STB_GLOBAL || sym.bind === STB_WEAK || sym.bind === STB_GNU_UNIQUE
}

/**
 * Whether a definition may come more than once (C++'s inline functions, templates and their static variables).
 * @param sym the symbol
 * @returns true for a weak or GNU unique symbol
 */
function isWeak(sym: ElfSymbol): boolean {
  return sym.bind === STB_WEAK || sym.bind === STB_GNU_UNIQUE
}

function loadObjectFile(env: Env, filename: string, bytes: Uint8Array): void {
  const elf = readElf(bytes, filename)
  if (elf.machine !== EM_ARM) throw new LinkError('incompatible arch')

  const sectionsByIndex = new Map<number, Section>()
  const discarded = comdatDiscards(elf, env.comdats)
  for (const s of elf.sections) {
    if (discarded.has(s.index)) {
      if (s.size && (s.type === SHT_PROGBITS || s.type === SHT_NOBITS || s.type === SHT_INIT_ARRAY)) {
        env.discarded.push(`${filename}:${s.name}`)
      }
      continue
    }
    if (s.type === SHT_INIT_ARRAY || s.name.startsWith('.init_array')) {
      if (s.size === 0) continue
      const sec = new Section(`${INIT_ARRAY}.${env.initArrays.length}`, s.data, s.addralign, filename)
      sectionsByIndex.set(s.index, sec)
      env.initArrays.push(sec)
      continue
    }
    if (s.type === SHT_PROGBITS || s.type === SHT_NOBITS) {
      if (s.size === 0) continue
      if (
        s.name.startsWith('.text') ||
        s.name.startsWith('.rodata') ||
        s.name.startsWith('.data') ||
        s.name.startsWith('.bss')
      ) {
        if (s.addr !== 0) throw new LinkError(`${filename}: section ${s.name} has an address`)
        const sec = new Section(s.name, s.data, s.addralign, filename)
        sectionsByIndex.set(s.index, sec)
        env.sections.push(sec)
      }
    }
  }

  const symtab: Sym[] = elf.symbols.map((sym) => ({ ...sym, filename }))
  for (const sym of symtab) {
    // A definition in a group left out: the kept group's definition stands in for it.
    if (discarded.has(sym.shndx) && isGlobal(sym))
      Object.assign(sym, { shndx: SHN_UNDEF, value: 0, bind: STB_GLOBAL })
  }
  for (const [target, { section, entries }] of elf.relocations) {
    const sec = sectionsByIndex.get(target)
    if (!sec) continue
    sec.reloc = entries.map((r) => ({ offset: r.offset, type: r.type, addend: r.addend ?? 0, sym: symtab[r.symbol] }))
    const lost = sec.reloc.find((r) => r.sym.bind === STB_LOCAL && discarded.has(r.sym.shndx))
    if (lost) {
      throw new LinkError(
        `${filename}: ${section.name} refers to ${lost.sym.name || elf.sections[lost.sym.shndx].name}, ` +
          'in a COMDAT group another object already brought',
      )
    }
  }

  for (const sym of symtab) {
    const sec = sectionsByIndex.get(sym.shndx)
    if (sec) {
      sym.section = sec
      if (isGlobal(sym)) {
        env.definedSyms.push(sym)
        const known = env.knownSyms.get(sym.name)
        // A weak definition (outside a COMDAT group) may come more than once: a strong one wins, else the first.
        if (!known || (isWeak(known) && !isWeak(sym))) {
          env.knownSyms.set(sym.name, sym)
        } else if (!isWeak(sym) && !isWeak(known)) {
          throw new LinkError(`duplicate symbol: ${sym.name}`)
        }
      }
    } else if (sym.shndx === SHN_UNDEF && isGlobal(sym)) {
      env.unresolvedSyms.push(sym)
    }
  }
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

/**
 * Lays the .init_arrays out one after the other at the end of the module's own sections, between
 * two empty sections that hold __init_array_start and __init_array_end (both always defined, so
 * the glue's loop runs no times without constructors).
 * @param env the link
 */
function placeInitArrays(env: Env): void {
  const marker = (name: string, suffix: string) => {
    const sec = new Section(`${INIT_ARRAY}${suffix}`, new Uint8Array(0), WORD_SIZE)
    const sym: Sym = {
      index: 0,
      name,
      value: 0,
      size: 0,
      bind: STB_GLOBAL,
      type: STT_OBJECT,
      other: 0,
      shndx: 0,
      filename: '(linker)',
      section: sec,
    }
    if (env.knownSyms.has(name)) throw new LinkError(`duplicate symbol: ${name}`)
    env.knownSyms.set(name, sym)
    return sec
  }
  env.sections.push(marker('__init_array_start', '_start'), ...env.initArrays, marker('__init_array_end', '_end'))
}

/**
 * The section a global symbol of another object is defined in, before symbols are resolved.
 * @param env the link
 * @param sym an undefined symbol
 * @returns its section, if a loaded object defines it
 */
function knownSection(env: Env, sym: Sym): Section | undefined {
  return sym.shndx === SHN_UNDEF && sym.name ? env.knownSyms.get(sym.name)?.section : undefined
}

function buildGot(env: Env): void {
  for (const sec of env.sections) {
    for (const r of sec.reloc) {
      const s = r.sym
      if (!(isGlobal(s) && ARCH_GOT.has(r.type))) continue
      if (!s.name) throw new LinkError(`${s.filename}: GOT entry for a symbol without a name`)
      if (s.type !== STT_NOTYPE && s.type !== STT_FUNC && s.type !== STT_OBJECT) {
        throw new LinkError(`${s.filename}: GOT entry for symbol ${s.name} of type ${s.type}`)
      }
      if (!env.gotEntries.has(s.name)) {
        env.gotEntries.set(s.name, { name: s.name, sym: s, offset: 0, linkAddr: 0, secName: '' })
      }
    }
  }
}

function populateGot(env: Env): void {
  for (const g of env.gotEntries.values()) {
    const sym = g.sym.resolved ?? g.sym
    if (!sym.section) throw new LinkError(`${sym.filename}: symbol ${sym.name} has no section`)
    g.secName = sym.section.name
    g.linkAddr += sym.section.addr + sym.value
  }
  const rank = (g: GotEntry) =>
    Number(g.secName.startsWith('.external') || g.secName === '.table') +
    2 * Number(g.secName.startsWith('.text')) +
    3 * Number(g.secName.startsWith('.rodata') || g.secName.startsWith('.data')) +
    4 * Number(g.secName.startsWith('.bss'))
  // Sorted by kind so the .mpy relocations of consecutive entries can be combined.
  const entry = (g: GotEntry) => (g.sym.resolved ?? g.sym).tableIndex ?? 0
  const gotList = [...env.gotEntries.values()].sort((a, b) => rank(a) - rank(b) || entry(a) - entry(b))

  let offset = 0
  for (const g of gotList) {
    g.offset = offset
    offset += WORD_SIZE
    writeU32(env.fullText, env.gotSection.addr + g.offset, g.linkAddr)
  }

  for (const g of gotList) {
    let dest: MpyRelocKind
    if (g.name === 'mp_fun_table') dest = 'mp_fun_table'
    else if (g.secName === '.table') dest = { entry: entry(g) }
    else if (g.secName.startsWith('.text')) dest = '.text'
    else if (g.secName.startsWith('.rodata')) dest = '.rodata'
    else if (g.secName.startsWith('.data')) dest = '.data.rel.ro'
    else if (g.secName.startsWith('.bss')) dest = env.bssInText ? '.text' : '.bss'
    else if (g.secName === '.absolute')
      continue // a firmware symbol at a fixed address
    else throw new LinkError(`GOT entry ${g.name} in section ${g.secName}`)
    env.mpyRelocs.push(['.text', env.gotSection.addr + g.offset, dest])
  }
}

function doRelocationText(env: Env, textAddr: number, r: Reloc): void {
  let s = r.sym
  const rOffset = r.offset + textAddr
  let reloc: number
  let thumbBranch = false

  if (r.type === R_ARM_ABS32) {
    // A literal pool word: relocated like a pointer in data.
    doRelocationData(env, textAddr, r)
    return
  }
  if (r.type === R_ARM_REL32 || r.type === R_ARM_THM_CALL || r.type === R_ARM_THM_JUMP24) {
    if (s.section?.name === '.absolute' || s.section?.name === '.table') {
      throw new LinkError(
        `${s.filename}: direct reference (relocation type ${r.type}) to firmware symbol ${s.name}; ` +
          'compile with -fpic -mlong-calls so it goes through the GOT',
      )
    }
    s = s.resolved ?? s
    const sec = s.section
    if (!sec) throw new LinkError(`${s.filename}: symbol ${s.name} has no section`)
    if (inBss(env, sec)) throw new LinkError(`${s.filename}: fixed relocation to bss`)
    if (sec.name.startsWith('.external') || sec.name === '.absolute' || sec.name === '.table') {
      throw new LinkError(`${s.filename}: fixed relocation to external symbol: ${s.name}`)
    }
    reloc = sec.addr + s.value - rOffset + r.addend
    thumbBranch = r.type !== R_ARM_REL32
  } else if (r.type === R_ARM_BASE_PREL) {
    if (s.name !== '_GLOBAL_OFFSET_TABLE_') throw new LinkError(`R_ARM_BASE_PREL to ${s.name}`)
    reloc = env.gotSection.addr - rOffset + r.addend
  } else if (r.type === R_ARM_GOT_BREL) {
    reloc = gotEntry(env, s).offset
  } else if (r.type === R_ARM_GOT_PREL) {
    reloc = env.gotSection.addr + gotEntry(env, s).offset - rOffset + r.addend
  } else {
    throw new LinkError(`${s.filename}: unsupported relocation type ${r.type} for ${s.name}`)
  }

  if (thumbBranch) {
    // R_ARM_THM_CALL (bl) and R_ARM_THM_JUMP24 (b.w) have the same bit pattern to rewrite.
    const t = env.fullText
    let bH = t[rOffset] | (t[rOffset + 1] << 8)
    let bL = t[rOffset + 2] | (t[rOffset + 3] << 8)
    let existing = ((bH & 0x7ff) << 12) | ((bL & 0x7ff) << 1)
    if (existing >= 0x400000) existing -= 0x800000
    const value = existing + reloc
    bH = (bH & 0xf800) | ((value >> 12) & 0x7ff)
    bL = (bL & 0xf800) | ((value >> 1) & 0x7ff)
    t.splice(rOffset, 4, bH & 0xff, bH >> 8, bL & 0xff, bL >> 8)
  } else {
    writeU32(env.fullText, rOffset, readU32(env.fullText, rOffset) + reloc)
  }
}

function gotEntry(env: Env, s: Sym): GotEntry {
  const g = env.gotEntries.get(s.name)
  if (!g) throw new LinkError(`${s.filename}: no GOT entry for ${s.name} (a static symbol reached through the GOT)`)
  return g
}

function doRelocationData(env: Env, textAddr: number, r: Reloc): void {
  const s = r.sym.resolved ?? r.sym
  const rOffset = r.offset + textAddr
  if (r.type !== R_ARM_ABS32 && r.type !== R_ARM_TARGET1) {
    throw new LinkError(`${s.filename}: unsupported data relocation type ${r.type} for ${s.name}`)
  }
  const sec = s.section
  if (!sec) throw new LinkError(`${s.filename}: symbol ${s.name} has no section`)
  if (rOffset % WORD_SIZE !== 0) throw new LinkError(`unaligned data relocation at ${rOffset}`)
  const addr = sec.addr + s.value + r.addend
  const existing = readU32(env.fullText, rOffset)
  let kind: MpyRelocKind
  if (['.text', '.rodata', '.data', '.bss'].some((p) => sec.name.startsWith(p))) {
    writeU32(env.fullText, rOffset, existing + addr)
    kind = inBss(env, sec) ? '.bss' : '.text'
  } else if (sec.name === '.external.mp_fun_table') {
    if (addr !== 0) throw new LinkError(`${s.filename}: offset into ${s.name}`)
    kind = s.funTableOffset ?? 0
  } else if (sec.name === '.absolute') {
    // A firmware symbol: its address is final, so the loader has nothing to relocate.
    writeU32(env.fullText, rOffset, existing + addr)
    return
  } else if (sec.name === '.table') {
    // A firmware symbol from the function table: the loader adds its address to the addend.
    writeU32(env.fullText, rOffset, existing + r.addend)
    kind = { entry: s.tableIndex ?? 0 }
  } else {
    throw new LinkError(`${s.filename}: data relocation to section ${sec.name}`)
  }
  env.mpyRelocs.push(['.text', rOffset, kind])
}

function linkObjects(env: Env, nQstrVals: number, nQstrObjs: number): void {
  bindDuplicates(env)
  placeInitArrays(env)
  env.bssInText = env.sections.some((sec) =>
    sec.reloc.some((r) => {
      const target = r.sym.resolved?.section ?? r.sym.section ?? knownSection(env, r.sym)
      return PC_RELATIVE.has(r.type) && !!target?.name.startsWith('.bss')
    }),
  )
  buildGot(env)
  env.gotSection = new Section('GOT', new Uint8Array(env.gotEntries.size * WORD_SIZE), WORD_SIZE)
  env.sections.push(env.gotSection)
  env.qstrValSection = new Section('.text.QSTR_VAL', new Uint8Array(nQstrVals * QSTR_ENTRY_SIZE), QSTR_ENTRY_SIZE)
  env.sections.push(env.qstrValSection)
  env.qstrObjSection = new Section('.text.QSTR_OBJ', new Uint8Array(nQstrObjs * WORD_SIZE), WORD_SIZE)
  env.sections.push(env.qstrObjSection)

  const funTableSection = new Section('.external.mp_fun_table', new Uint8Array(0), 0)
  for (const sym of env.unresolvedSyms) {
    if (sym.value !== 0) throw new LinkError(`${sym.filename}: undefined symbol ${sym.name} has a value`)
    if (sym.name === '_GLOBAL_OFFSET_TABLE_') continue
    if (sym.name === 'mp_fun_table') {
      sym.section = new Section('.external', new Uint8Array(0), 0)
    } else if (sym.name === 'mp_native_qstr_val_table') {
      sym.section = env.qstrValSection
    } else if (sym.name === 'mp_native_qstr_obj_table') {
      sym.section = env.qstrObjSection
    } else if (env.knownSyms.has(sym.name)) {
      sym.resolved = env.knownSyms.get(sym.name)
    } else if (sym.name in FUN_TABLE) {
      sym.section = funTableSection
      sym.funTableOffset = FUN_TABLE[sym.name]
    } else if (env.table && Object.hasOwn(env.table.symbols, sym.name)) {
      sym.section = new Section('.table', new Uint8Array(0), 0)
      sym.tableIndex = env.table.symbols[sym.name]
      env.externsUsed.add(sym.name)
    } else if (Object.hasOwn(env.externs, sym.name)) {
      sym.section = new Section('.absolute', new Uint8Array(0), 0)
      sym.section.addr = env.externs[sym.name]
      env.externsUsed.add(sym.name)
    } else if (env.table) {
      throw new LinkError(
        `${sym.filename}: undefined symbol: ${sym.name}: neither the module nor the firmware's function table ` +
          `(SpotPear ABI ${env.table.abi}) defines it`,
      )
    } else {
      throw new LinkError(`${sym.filename}: undefined symbol: ${sym.name}`)
    }
  }

  env.fullText = asmJumpArm(8) // placeholder, filled in by buildMpy
  for (const sec of env.sections) {
    const data = inBss(env, sec) ? env.fullBss : env.fullText
    sec.addr = alignTo(data.length, sec.alignment)
    while (data.length < sec.addr) data.push(0)
    for (const b of sec.data) data.push(b)
  }

  populateGot(env)

  for (const sec of env.sections) {
    for (const r of sec.reloc) {
      if (sec.name.startsWith('.text') || sec.name.startsWith('.rodata')) doRelocationText(env, sec.addr, r)
      else if (sec.name.startsWith('.data')) doRelocationData(env, sec.addr, r)
      else throw new LinkError(`relocations in section ${sec.name}`)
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
      this.writeBytes([0, i + 1])
    } else {
      const ascii = [...s].map((c) => c.charCodeAt(0))
      if (ascii.some((c) => c > 0x7f)) throw new LinkError(`qstr ${s} is not ASCII`)
      this.writeUint(ascii.length << 1)
      this.writeBytes(ascii)
    }
  }

  writeReloc(base: string, offset: number, dest: number, n: number, arg?: number): void {
    if (dest === SPOTPEAR_RELOC_ENTRY && arg !== undefined && n === 1) {
      this.writeBytes([(dest << 1) | 1])
      this.writeUint((offset << 1) | (base === '.text' ? 0 : 1))
      this.writeUint(arg)
      return
    }
    if (dest <= 2) {
      dest = (dest << 1) | Number(n > 1)
    } else if (!(dest >= 6 && dest < SPOTPEAR_RELOC_ABI && n === 1)) {
      throw new LinkError(`bad relocation: dest ${dest}, n ${n}`)
    }
    // mpy_ld.py 1.18 never records the previous base, so every relocation carries its offset.
    this.writeBytes([(dest << 1) | 1])
    this.writeUint((offset << 1) | (base === '.text' ? 0 : 1))
    if (n > 1) this.writeUint(n)
  }
}

export interface LinkOptions {
  arch: ArmArch
  /** The firmware's static qstrs (py/makeqstrdata.py static_qstr_list of its MicroPython). */
  staticQstrs: string[]
  /** The module's own qstrs, as in its config header (see qstrsFromConfigHeader). */
  qstrs: { vals: string[]; objs: string[] }
  /** Firmware symbols the module may use, with their addresses (Thumb bit set for functions). */
  externs?: Record<string, number>
  /** Or the firmware's function table: the module refers to firmware symbols by their entry. */
  table?: FunctionTable
}

/** A SpotPear firmware's function table (tools/makecode-import/firmware/function-table.txt). */
export interface FunctionTable {
  abi: number
  /** Symbol name to entry index. */
  symbols: Record<string, number>
}

export interface LinkResult {
  mpy: Uint8Array
  textSize: number
  bssSize: number
  gotEntries: number
  /** The firmware symbols the module is bound to. */
  externsUsed: string[]
  /** The sections left out because an earlier object brought the same COMDAT group, as `object:section`. */
  discarded: string[]
  /** Where each global symbol the module defines went: the text or the bss block, and the offset in it. */
  symbols: Record<string, { block: 'text' | 'bss'; offset: number }>
}

/**
 * Link ARM ELF objects into a native .mpy (version 5), like mpy_ld.py --externs.
 * @param objects the objects, in link order
 * @param options arch, qstrs and the firmware's symbols
 * @returns the .mpy and what went into it
 */
export function linkMpy(objects: { name: string; data: Uint8Array }[], options: LinkOptions): LinkResult {
  if (options.externs && options.table) throw new LinkError('externs and a function table are exclusive')
  const env = new Env(options.externs ?? {}, options.table)
  for (const o of objects) loadObjectFile(env, o.name, o.data)
  const { vals, objs } = options.qstrs
  linkObjects(env, vals.length, objs.length)

  const jump = asmJumpArm(env.findAddr('mpy_init'))
  env.fullText.splice(0, jump.length, ...jump)

  const out = new MpyWriter()
  out.writeBytes([
    'M'.charCodeAt(0),
    MPY_VERSION,
    (ARM_ARCHS[options.arch] << 2) | MICROPY_PY_BUILTINS_STR_UNICODE,
    MP_SMALL_INT_BITS,
    QSTR_WINDOW_SIZE,
  ])
  out.writeUint((env.fullText.length << 2) | (MP_CODE_NATIVE_VIPER - MP_CODE_BYTECODE))
  out.writeBytes(env.fullText)

  out.writeUint(vals.length + objs.length)
  vals.forEach((q, i) => {
    out.writeUint((env.qstrValSection.addr + i * QSTR_ENTRY_SIZE) << 2)
    out.writeQstr(q, options.staticQstrs)
  })
  objs.forEach((q, i) => {
    out.writeUint(((env.qstrObjSection.addr + i * WORD_SIZE) << 2) | 3)
    out.writeQstr(q, options.staticQstrs)
  })

  let scopeFlags = MP_SCOPE_FLAG_VIPERRELOC
  if (env.fullBss.length) scopeFlags |= MP_SCOPE_FLAG_VIPERBSS
  out.writeUint(scopeFlags)
  out.writeUint(0) // n_obj
  out.writeUint(0) // n_raw_code
  // ARM keeps rodata in the text, so the bss is constant table entry 1.
  const bssConstTableIdx = 1
  if (env.fullBss.length) out.writeUint(env.fullBss.length)

  // A module bound to the function table first names its ABI: another firmware refuses it.
  if (env.table && env.mpyRelocs.some(([, , k]) => typeof k === 'object')) {
    out.writeBytes([SPOTPEAR_RELOC_ABI << 1])
    out.writeUint(env.table.abi)
  }
  // Consecutive words with the same destination become one relocation with a count.
  const runs: { kind: number; base: string; offset: number; n: number; arg?: number }[] = []
  for (const [base, addr, rawKind] of env.mpyRelocs) {
    let kind: number
    if (addr % WORD_SIZE !== 0) throw new LinkError(`unaligned relocation at ${addr}`)
    if (typeof rawKind === 'object') {
      runs.push({ kind: SPOTPEAR_RELOC_ENTRY, base, offset: addr / WORD_SIZE, n: 1, arg: rawKind.entry })
      continue
    }
    if (typeof rawKind === 'number') kind = 7 + rawKind
    else if (rawKind === 'mp_fun_table') kind = 6
    else if (rawKind.startsWith('.bss')) kind = bssConstTableIdx
    else kind = 0 // .text, .rodata and .data.rel.ro all live in the text
    const offset = addr / WORD_SIZE
    const last = runs.at(-1)
    if (last?.kind === kind && last.arg === undefined && base === last.base && offset === last.offset + 1) {
      last.n += 1
      last.offset += 1
    } else {
      runs.push({ kind, base, offset, n: 1 })
    }
  }
  for (const r of runs) out.writeReloc(r.base, r.offset - r.n + 1, r.kind, r.n, r.arg)
  out.writeBytes([0xff])

  return {
    mpy: new Uint8Array(out.bytes),
    textSize: env.fullText.length,
    bssSize: env.fullBss.length,
    gotEntries: env.gotEntries.size,
    externsUsed: [...env.externsUsed].sort(),
    discarded: env.discarded,
    symbols: symbolPlaces(env),
  }
}

/**
 * Where each global symbol the module defines went (LinkResult.symbols); a Thumb function's has bit 0 set.
 * @param env the link, laid out
 * @returns the symbols by name
 */
function symbolPlaces(env: Env): LinkResult['symbols'] {
  const out: LinkResult['symbols'] = {}
  for (const [name, sym] of env.knownSyms) {
    const sec = sym.section
    if (!sec || sec.name.startsWith('.external')) continue
    out[name] = { block: inBss(env, sec) ? 'bss' : 'text', offset: sec.addr + sym.value }
  }
  return out
}
