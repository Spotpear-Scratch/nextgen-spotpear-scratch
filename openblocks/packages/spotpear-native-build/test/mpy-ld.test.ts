import { describe, expect, test } from 'vitest'
import { linkTarget, tableEntries } from '../src/build.ts'
import { readElf } from '../src/elf.ts'
import { LinkError, linkMpy, SPOTPEAR_RELOC_ABI, SPOTPEAR_RELOC_ENTRY } from '../src/mpy-ld.ts'
import { qstrsFromConfigHeader } from '../src/qstr.ts'
import { firmware, fixture, fixtureText, pocFirmware, relocations, tableList } from './helpers.ts'

// Objects compiled by ARM GCC from the Pybit's IR.cpp (tools/makecode-import/cpp/build_module.py) and
// the .mpy that MicroPython 1.18's mpy_ld.py, with SpotPear's --externs patch, made from them.
const objects = [
  { name: 'module.o', data: fixture('gcc-pybit/module.o') },
  { name: 'bridge.o', data: fixture('gcc-pybit/bridge.o') },
]
const qstrs = qstrsFromConfigHeader(fixtureText('gcc-pybit/pybit_infrared.config.h'))

describe('readElf', () => {
  test('reads sections, symbols and relocations of an ARM object', () => {
    const elf = readElf(fixture('gcc-pybit/bridge.o'))
    expect(elf.machine).toBe(40)
    expect(elf.sections.map((s) => s.name)).toContain('.rel.text')
    expect(elf.symbols).toHaveLength(36)
    const text = elf.sections.findIndex((s) => s.name === '.text')
    expect(elf.relocations.get(text)?.entries).toHaveLength(26)
    expect(elf.symbols.find((s) => s.name === 'spotpear_pybit_infrared_ir_code')?.value).toBe(0x1dd)
  })
})

describe('linkMpy with externs (the proof-of-concept firmware)', () => {
  test('gives the same bytes as mpy_ld.py', () => {
    const r = linkMpy(objects, {
      arch: 'armv7em',
      staticQstrs: pocFirmware.qstrs,
      qstrs,
      externs: pocFirmware.externs,
    })
    expect(r.mpy).toEqual(fixture('gcc-pybit/pybit_infrared.mpy'))
    expect(r.mpy).toHaveLength(990)
    expect(r.bssSize).toBe(12)
    expect(r.externsUsed).toEqual([
      '_ZN5codal28system_timer_current_time_usEv',
      '_ZN5codal8NRF52Pin15getDigitalValueEv',
      'uBit',
    ])
  })

  test('stops at a symbol the firmware does not have', () => {
    const externs = { ...pocFirmware.externs }
    delete externs.uBit
    expect(() => linkMpy(objects, { arch: 'armv7em', staticQstrs: pocFirmware.qstrs, qstrs, externs })).toThrow(
      new LinkError('bridge.o: undefined symbol: uBit'),
    )
  })

  test('marks the arch in the header', () => {
    const r = linkMpy(objects, {
      arch: 'armv7emsp',
      staticQstrs: pocFirmware.qstrs,
      qstrs,
      externs: pocFirmware.externs,
    })
    expect([...r.mpy.subarray(0, 5)]).toEqual([0x4d, 5, (7 << 2) | 2, 31, 32])
  })
})

describe('linkMpy on clang objects', () => {
  // Built by clang.wasm from fixtures/clang-pins/pins.cpp. clang's -mlong-calls loads callees from
  // literal pools (R_ARM_ABS32 in the text) and reaches data through R_ARM_GOT_PREL.
  const pins = [
    { name: 'module.o', data: fixture('clang-pins/module.o') },
    { name: 'bridge.o', data: fixture('clang-pins/bridge.o') },
  ]
  const r = linkMpy(pins, {
    arch: 'armv7em',
    staticQstrs: pocFirmware.qstrs,
    qstrs: qstrsFromConfigHeader(fixtureText('clang-pins/pins.config.h')),
    externs: pocFirmware.externs,
  })

  test('gives the module that ran on the micro:bit', () => {
    expect(r.mpy).toEqual(fixture('clang-pins/pins.mpy'))
    expect(r.externsUsed).toEqual([
      '_ZN5codal28system_timer_current_time_usEv',
      '_ZN5codal8NRF52Pin15getDigitalValueEv',
      '__aeabi_uldivmod',
      'uBit',
    ])
    expect(r.bssSize).toBe(4)
  })

  test('puts firmware addresses, Thumb bit set, in the literal pools', () => {
    const addr = pocFirmware.externs?._ZN5codal8NRF52Pin15getDigitalValueEv ?? 0
    expect(addr & 1).toBe(1)
    const text = r.mpy.subarray(7, 7 + r.textSize)
    const words = new DataView(text.buffer, text.byteOffset, text.byteLength)
    const found = Array.from({ length: text.length >> 2 }, (_, i) => words.getUint32(i * 4, true)).includes(addr)
    expect(found).toBe(true)
  })
})

describe('the SpotPear firmware description (ABI 1)', () => {
  test('lists the entries of function-table.txt, in order', () => {
    const entries = tableList
      .split('\n')
      .map((l) => l.split('#')[0].trim())
      .filter((l) => l && !l.startsWith('@'))
      .map((l) => l.split('=')[0].trim())
    expect(tableList).toMatch(/^@abi 1$/m)
    expect(firmware.abi).toBe(1)
    expect(firmware.table).toEqual(entries)
    expect(firmware.table?.slice(0, 2)).toEqual(['uBit', '_ZN3pxt4uBitE'])
    expect(firmware.externs).toBeUndefined()
  })
})

describe('linkMpy with the function table', () => {
  const pins = [
    { name: 'module.o', data: fixture('clang-pins/module.o') },
    { name: 'bridge.o', data: fixture('clang-pins/bridge.o') },
  ]
  const options = {
    arch: 'armv7em' as const,
    staticQstrs: firmware.qstrs,
    qstrs: qstrsFromConfigHeader(fixtureText('clang-pins/pins.config.h')),
    ...linkTarget(firmware),
  }
  const index = (name: string) => firmware.table?.indexOf(name) ?? -1

  test('names the ABI first, then refers to firmware symbols by their entry', () => {
    const r = linkMpy(pins, options)
    const relocs = relocations(r.mpy)
    expect(relocs[0]).toEqual({ op: SPOTPEAR_RELOC_ABI, arg: 1 })
    const entries = relocs.filter((x) => x.op === SPOTPEAR_RELOC_ENTRY).map((x) => x.arg)
    expect(new Set(entries)).toEqual(
      new Set(
        [
          'uBit',
          '_ZN5codal28system_timer_current_time_usEv',
          '_ZN5codal8NRF52Pin15getDigitalValueEv',
          '__aeabi_uldivmod',
        ].map(index),
      ),
    )
    expect(r.externsUsed).toHaveLength(4)
  })

  test('leaves no firmware address in the code', () => {
    const r = linkMpy(pins, options)
    const poc = linkMpy(pins, {
      ...options,
      staticQstrs: pocFirmware.qstrs,
      table: undefined,
      externs: pocFirmware.externs,
    })
    const words = (mpy: Uint8Array, n: number) => {
      const v = new DataView(mpy.buffer, mpy.byteOffset + 7, n)
      return Array.from({ length: n >> 2 }, (_, i) => v.getUint32(i * 4, true))
    }
    const addresses = new Set(Object.values(pocFirmware.externs ?? {}))
    expect(words(poc.mpy, poc.textSize).some((w) => addresses.has(w))).toBe(true)
    expect(words(r.mpy, r.textSize).filter((w) => w >= 0x1c000 && addresses.has(w))).toEqual([])
  })

  test('gives the module that ran on the micro:bit', () => {
    // Built by build-module.ts from fixtures/clang-pins/pins.cpp against the ABI 1 description.
    const r = linkMpy(
      [
        { name: 'module.o', data: fixture('clang-pins-abi1/module.o') },
        { name: 'bridge.o', data: fixture('clang-pins-abi1/bridge.o') },
      ],
      { ...options, qstrs: qstrsFromConfigHeader(fixtureText('clang-pins-abi1/pins.config.h')) },
    )
    expect(r.mpy).toEqual(fixture('clang-pins-abi1/pins.mpy'))
    expect(r.externsUsed).toEqual([
      '_ZN3pxt4uBitE',
      '_ZN5codal28system_timer_current_time_usEv',
      '_ZN5codal8NRF52Pin15getDigitalValueEv',
      '__aeabi_uldivmod',
    ])
  })

  test('says how long a function table must be for the entries a module uses', () => {
    const table = { abi: 1, symbols: { a: 0, b: 1, c: 2, alias: 1 } }
    expect(tableEntries([], table)).toBe(0)
    expect(tableEntries(['a'], table)).toBe(1)
    expect(tableEntries(['alias', 'a'], table)).toBe(2)
    expect(tableEntries(['b', 'c', 'a'], table)).toBe(3)
  })

  test('names a symbol that is not in the table', () => {
    const symbols = { ...(linkTarget(firmware) as { table: { symbols: Record<string, number> } }).table.symbols }
    delete symbols.__aeabi_uldivmod
    expect(() => linkMpy(pins, { ...options, table: { abi: 1, symbols } })).toThrow(
      new LinkError(
        "bridge.o: undefined symbol: __aeabi_uldivmod: neither the module nor the firmware's function table " +
          '(SpotPear ABI 1) defines it',
      ),
    )
  })

  test('links static constructors for mpy_init to run, and static variables into the text', () => {
    // fixtures/ctor/ctor.cpp, built by clang.wasm: two global objects with a constructor, one static.
    const r = linkMpy([{ name: 'ctor.o', data: fixture('ctor/ctor.o') }], {
      ...options,
      qstrs: { vals: [], objs: [] },
    })
    expect(r.externsUsed).toEqual(['_ZN5codal25system_timer_current_timeEv'])
    // The static object is reached PC-relative, so .bss is placed in the text (the loader would
    // put a separate .bss elsewhere).
    expect(r.bssSize).toBe(0)
    const text = r.mpy.subarray(7, 7 + r.textSize)
    const words = new DataView(text.buffer, text.byteOffset, text.byteLength)
    // The .init_array entry: a text-relative pointer to the constructor, Thumb bit set.
    const pointers = relocations(r.mpy)
      .filter((x) => x.op === 0 && x.at !== undefined)
      .map((x) => words.getUint32((x.at ?? 0) * 4, true))
    expect(pointers.filter((p) => p & 1 && p < r.textSize)).toHaveLength(1)
  })

  test('takes a table or externs, not both', () => {
    expect(() => linkMpy(pins, { ...options, externs: pocFirmware.externs })).toThrow(LinkError)
  })
})
