// MicroPython's native module linker for .mpy version 6 (MicroPython 1.22 and later, sub-version 3
// from 1.23), tools/mpy_ld.py of MicroPython 1.29, for the ESP32-S3's `xtensawin` (Xtensa, windowed
// ABI). Our ESP32 firmwares run MicroPython 1.24.1, whose .mpy format and mp_fun_table layout this is.
//
// The output is byte for byte what mpy_ld.py 1.29 with tools/makecode-import/esp/mpy_ld-1.29-clang.patch
// writes for the same objects, and for GCC's objects what the unpatched mpy_ld.py writes. The patch
// (and so this linker) also accepts what clang (Espressif's LLVM) produces: constant data with
// relocations in .rodata (clang has no -fpic for Xtensa; GCC's -fpic puts it in .data.rel.ro), literal
// pool words against a section symbol with the offset in the addend (GCC keeps it in the word), l32r
// instructions with 0xffff in their offset field (GCC leaves 0), and mpy_init at the start of the text.
import {
  readElf,
  SHN_UNDEF,
  SHT_NOBITS,
  SHT_PROGBITS,
  STB_GLOBAL,
  STB_WEAK,
  STT_SECTION,
  type ElfSymbol,
} from './elf.ts'

export const EM_XTENSA = 94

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

/** The .mpy v6 native architectures this linker supports, with MicroPython's numbers. */
export const V6_ARCHS = { xtensawin: 10 } as const
export type V6Arch = keyof typeof V6_ARCHS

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
  /** A module symbol's offset (clang's form): added once the symbol's address is known. */
  addend: number
  secName: string
}

/** A relocation of the .mpy: where (base, byte offset) and what it points to. */
type MpyReloc = [base: '.text' | '.rodata', addr: number, kind: string | number]

class Env {
  sections: Section[] = []
  literalSections: Section[] = []
  knownSyms = new Map<string, Sym>()
  unresolvedSyms: Sym[] = []
  mpyRelocs: MpyReloc[] = []
  gotEntries = new Map<string, GotEntry>()
  litEntries = new Map<number, { value: number; offset: number }>()
  /** Each literal pool word: a GOT entry's name or a plain value, by section and offset. */
  xtLiterals = new Map<Section, Map<number, string | number>>()
  gotSection = new Section('GOT', new Uint8Array(0), WORD_SIZE)
  litSection = new Section('LIT', new Uint8Array(0), WORD_SIZE)
  fullText: number[] = []
  fullRodata: number[] = []
  fullBss: number[] = []
  entryTrampolineLen = 0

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

const isGlobal = (s: ElfSymbol): boolean => s.bind === STB_GLOBAL || s.bind === STB_WEAK

function loadObjectFile(env: Env, filename: string, bytes: Uint8Array): void {
  const elf = readElf(bytes, filename)
  if (elf.machine !== EM_XTENSA) throw new LinkErrorV6('incompatible arch')

  const byIndex = new Map<number, Section>()
  for (const s of elf.sections) {
    if (s.type !== SHT_PROGBITS && s.type !== SHT_NOBITS) continue
    if (s.size === 0) continue
    if (['.literal', '.text', '.rodata', '.data.rel.ro', '.bss'].some((p) => s.name.startsWith(p))) {
      if (s.addr !== 0) throw new LinkErrorV6(`${filename}: section ${s.name} has an address`)
      const sec = new Section(s.name, s.data, s.addralign, filename)
      byIndex.set(s.index, sec)
      if (s.name.startsWith('.literal')) env.literalSections.push(sec)
      else env.sections.push(sec)
    } else if (s.name.startsWith('.data')) {
      throw new LinkErrorV6(`${filename}: ${s.name} non-empty`)
    }
  }

  const symtab: Sym[] = elf.symbols.map((sym) => ({ ...sym, filename }))
  for (const [target, { entries }] of elf.relocations) {
    const sec = byIndex.get(target)
    if (!sec) continue
    sec.reloc = entries.map((r) => ({ offset: r.offset, type: r.type, addend: r.addend ?? 0, sym: symtab[r.symbol] }))
  }
  // clang leaves constant data with relocations in .rodata; GCC's -fpic puts it in .data.rel.ro.
  for (const sec of byIndex.values()) {
    if (sec.name.startsWith('.rodata') && sec.reloc.length) sec.name = `.data.rel.ro${sec.name.slice(7)}`
  }

  const dups: string[] = []
  for (const sym of symtab) {
    const sec = byIndex.get(sym.shndx)
    if (sec) {
      sym.section = sec
      if (isGlobal(sym)) {
        if (env.knownSyms.has(sym.name)) dups.push(`duplicate symbol: ${sym.name}`)
        env.knownSyms.set(sym.name, sym)
      }
    } else if (sym.shndx === SHN_UNDEF && sym.bind === STB_GLOBAL) {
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
      if (s.type === STT_SECTION) {
        if (!s.section) throw new LinkErrorV6(`${sec.filename}: literal points into an unknown section`)
        existing += r.addend
        name = `${s.section.name}+0x${existing.toString(16)}`
      } else {
        if (existing !== 0) throw new LinkErrorV6(`${sec.filename}: literal for ${s.name} is not zero`)
        name = s.name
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

function populateGot(env: Env): void {
  for (const g of env.gotEntries.values()) {
    const sym = g.sym.resolved ?? g.sym
    if (['memcpy', 'memset', 'memmove'].includes(sym.name)) {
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
    Number(g.secName.startsWith('.external')) +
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
    else if (g.secName.startsWith('.text')) dest = '.text'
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
  let s = r.sym
  const rOffset = r.offset + textAddr
  if (r.type === R_XTENSA_32 && s.bind !== STB_GLOBAL && s.bind !== STB_WEAK) {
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

function doRelocationData(env: Env, textAddr: number, r: Reloc): void {
  const s = r.sym.resolved ?? r.sym
  const rOffset = r.offset + textAddr
  if (r.type !== R_XTENSA_32) {
    throw new LinkErrorV6(`${s.filename}: unsupported data relocation type ${r.type} for ${s.name}`)
  }
  const sec = s.section
  if (!sec) throw new LinkErrorV6(`${s.filename}: data relocation to ${s.name}, which has no section`)
  if (rOffset % WORD_SIZE) throw new LinkErrorV6(`unaligned data relocation at ${rOffset}`)
  const addr = sec.addr + s.value + r.addend
  let kind: string | number
  if (['.text', '.rodata', '.data.rel.ro', '.bss'].some((p) => sec.name.startsWith(p))) {
    writeU32(env.fullRodata, rOffset, (u32(env.fullRodata, rOffset) + addr) >>> 0)
    kind = sec.name
  } else if (sec.name === '.external.mp_fun_table') {
    if (addr !== 0) throw new LinkErrorV6(`${s.filename}: offset into ${s.name}`)
    kind = s.funTableOffset ?? 0
  } else {
    throw new LinkErrorV6(`${s.filename}: data relocation to section ${sec.name} (${s.name})`)
  }
  env.mpyRelocs.push(['.rodata', rOffset, kind])
}

function generateEntryPointJump(env: Env): number[] {
  const entry = env.findSym('mpy_init')
  if (!entry.section) throw new LinkErrorV6('mpy_init has no section')
  const address = entry.section.addr + entry.value
  const alignment = entry.section.alignment
  for (let gap = alignment; ; gap += alignment) {
    const jump = asmJumpXtensa(address + gap)
    if (jump.length <= gap) return [...jump, ...new Array<number>(gap - jump.length).fill(0)]
  }
}

function linkObjects(env: Env, nQstrVals: number): void {
  buildGotXtensa(env)
  env.gotSection = new Section('GOT', new Uint8Array(env.gotEntries.size * WORD_SIZE), WORD_SIZE)
  env.sections.unshift(env.gotSection)
  env.litSection = new Section('LIT', new Uint8Array(env.litEntries.size * WORD_SIZE), WORD_SIZE)
  env.sections.splice(1, 0, env.litSection)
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
      // Through the GOT, to mp_fun_table's memset and memmove (populateGot).
    } else errors.push(`${sym.filename}: undefined symbol: ${sym.name}`)
  }
  if (errors.length) throw new LinkErrorV6(errors.join('\n'))

  const jump = generateEntryPointJump(env)
  env.entryTrampolineLen = jump.length
  env.fullText = jump
  for (const sec of env.sections) {
    let data: number[]
    if (sec.name.startsWith('.rodata') || sec.name.startsWith('.data.rel.ro')) data = env.fullRodata
    else if (sec.name.startsWith('.bss')) data = env.fullBss
    else data = env.fullText
    sec.addr = alignTo(data.length, sec.alignment)
    while (data.length < sec.addr) data.push(0)
    for (const b of sec.data) data.push(b)
  }

  populateGot(env)
  populateLit(env)

  for (const sec of env.sections) {
    for (const r of sec.reloc) {
      if (sec.name.startsWith('.text') || sec.name.startsWith('.rodata')) doRelocationText(env, sec.addr, r)
      else if (sec.name.startsWith('.data.rel.ro')) doRelocationData(env, sec.addr, r)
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
   * Static libraries (ar archives, e.g. the toolchain's libgcc.a): their members that define a
   * symbol the objects need are linked too, as mpy_ld.py's -l does.
   */
  libraries?: { name: string; data: Uint8Array }[]
}

export interface LinkResultV6 {
  mpy: Uint8Array
  textSize: number
  rodataSize: number
  bssSize: number
  gotEntries: number
  /** The archive members that were linked, as `archive:member`. */
  libraryObjects: string[]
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
      if (s.bind === STB_WEAK) m.weak.add(s.name)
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
        for (const u of m.undefs) if (!m.weak.has(u) && !provided.has(u)) stack.push(u)
      }
      break
    }
  }
  return objs
}

/**
 * Link Xtensa ELF objects into a native .mpy (version 6), like mpy_ld.py 1.29 (with the clang patch).
 * @param objects the objects, in link order
 * @param options arch, qstrs and libraries
 * @returns the .mpy and what went into it
 */
export function linkMpyV6(objects: { name: string; data: Uint8Array }[], options: LinkOptionsV6): LinkResultV6 {
  if (!(options.arch in V6_ARCHS)) throw new LinkErrorV6(`unsupported arch ${options.arch}`)
  const env = new Env()
  for (const o of objects) loadObjectFile(env, o.name, o.data)
  const libraryObjects: string[] = []
  if (options.libraries?.length) {
    const archives = options.libraries.map((l) => readArchive(l.name, l.data))
    // Sorted, so the link does not depend on the order mpy_ld.py's Python set happens to have.
    const wanted = [...new Set(env.unresolvedSyms.map((s) => s.name))].sort()
    for (const m of resolveArchives(archives, wanted)) {
      const name = `${m.archive}:${m.name}`
      libraryObjects.push(name)
      loadObjectFile(env, name, m.data)
    }
  }
  const { qstrVals } = options
  linkObjects(env, qstrVals.length)

  // The entry jump, now that mpy_init's address is known.
  const jump = generateEntryPointJump(env)
  if (jump.length !== env.entryTrampolineLen) throw new LinkErrorV6('entry jump changed size')
  env.fullText.splice(0, jump.length, ...jump)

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

  // Consecutive words with the same destination become one relocation with a count.
  let prev: { kind: number; base: string; offset: number; n: number } | undefined
  for (const [base, addr, rawKind] of env.mpyRelocs) {
    let kind: number
    if (typeof rawKind === 'number') kind = 9 + rawKind
    else if (rawKind.startsWith('.text')) kind = 0
    else if (rawKind.startsWith('.rodata') || rawKind.startsWith('.data.rel.ro')) kind = 1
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
  }
}
