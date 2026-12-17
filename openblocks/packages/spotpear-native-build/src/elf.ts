// A reader for 32-bit little-endian ELF relocatable objects and executables: just what mpy_ld
// and the externs script need (sections, symbols, relocations).

export const EM_ARM = 40

export const SHT_PROGBITS = 1
export const SHT_SYMTAB = 2
export const SHT_RELA = 4
export const SHT_NOBITS = 8
export const SHT_INIT_ARRAY = 14
export const SHT_REL = 9

export const SHN_UNDEF = 0
export const SHN_ABS = 0xfff1

export const STB_LOCAL = 0
export const STB_GLOBAL = 1
export const STB_WEAK = 2

export const STT_NOTYPE = 0
export const STT_OBJECT = 1
export const STT_FUNC = 2
export const STT_SECTION = 3

export interface ElfSection {
  index: number
  name: string
  type: number
  flags: number
  addr: number
  offset: number
  size: number
  link: number
  info: number
  addralign: number
  entsize: number
  /** The section's bytes; zeros of `size` bytes for SHT_NOBITS. */
  data: Uint8Array
}

export interface ElfSymbol {
  index: number
  name: string
  value: number
  size: number
  bind: number
  type: number
  other: number
  shndx: number
}

export interface ElfRelocation {
  offset: number
  type: number
  symbol: number
  /** Only for SHT_RELA; REL relocations keep their addend in the section data. */
  addend?: number
}

export interface ElfFile {
  machine: number
  type: number
  /** e_flags: on RISC-V, EF_RISCV_FLOAT_ABI (bits 1-2) gives the float ABI. */
  flags: number
  sections: ElfSection[]
  symbols: ElfSymbol[]
  /** Relocations by the index of the section they apply to. */
  relocations: Map<number, { section: ElfSection; entries: ElfRelocation[] }>
}

const decoder = new TextDecoder()

function cString(bytes: Uint8Array, start: number): string {
  let end = start
  while (end < bytes.length && bytes[end] !== 0) end++
  return decoder.decode(bytes.subarray(start, end))
}

export function readElf(bytes: Uint8Array, filename = 'object'): ElfFile {
  if (bytes[0] !== 0x7f || bytes[1] !== 0x45 || bytes[2] !== 0x4c || bytes[3] !== 0x46) {
    throw new Error(`${filename}: not an ELF file`)
  }
  if (bytes[4] !== 1 || bytes[5] !== 1) {
    throw new Error(`${filename}: only 32-bit little-endian ELF is supported`)
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (o: number) => view.getUint16(o, true)
  const u32 = (o: number) => view.getUint32(o, true)

  const type = u16(16)
  const machine = u16(18)
  const flags = u32(36)
  const shoff = u32(32)
  const shentsize = u16(46)
  const shnum = u16(48)
  const shstrndx = u16(50)

  const sections: ElfSection[] = []
  for (let i = 0; i < shnum; i++) {
    const o = shoff + i * shentsize
    const sectionType = u32(o + 4)
    const offset = u32(o + 16)
    const size = u32(o + 20)
    sections.push({
      index: i,
      name: '',
      type: sectionType,
      flags: u32(o + 8),
      addr: u32(o + 12),
      offset,
      size,
      link: u32(o + 24),
      info: u32(o + 28),
      addralign: u32(o + 32),
      entsize: u32(o + 36),
      data: sectionType === SHT_NOBITS ? new Uint8Array(size) : bytes.subarray(offset, offset + size),
    })
  }
  const nameOffsets = sections.map((_, i) => u32(shoff + i * shentsize))
  const shstrtab = sections[shstrndx].data
  sections.forEach((s, i) => {
    s.name = cString(shstrtab, nameOffsets[i])
  })

  const symbols: ElfSymbol[] = []
  const symtab = sections.find((s) => s.type === SHT_SYMTAB)
  if (symtab) {
    const strtab = sections[symtab.link].data
    const count = symtab.size / 16
    for (let i = 0; i < count; i++) {
      const o = symtab.offset + i * 16
      const info = bytes[o + 12]
      symbols.push({
        index: i,
        name: cString(strtab, u32(o)),
        value: u32(o + 4),
        size: u32(o + 8),
        bind: info >> 4,
        type: info & 0xf,
        other: bytes[o + 13],
        shndx: u16(o + 14),
      })
    }
  }

  const relocations: ElfFile['relocations'] = new Map()
  for (const s of sections) {
    if (s.type !== SHT_REL && s.type !== SHT_RELA) continue
    const rela = s.type === SHT_RELA
    const entsize = rela ? 12 : 8
    const entries: ElfRelocation[] = []
    for (let o = s.offset; o < s.offset + s.size; o += entsize) {
      const info = u32(o + 4)
      const entry: ElfRelocation = { offset: u32(o), type: info & 0xff, symbol: info >>> 8 }
      if (rela) entry.addend = view.getInt32(o + 8, true)
      entries.push(entry)
    }
    relocations.set(s.info, { section: s, entries })
  }

  return { machine, type, flags, sections, symbols, relocations }
}
