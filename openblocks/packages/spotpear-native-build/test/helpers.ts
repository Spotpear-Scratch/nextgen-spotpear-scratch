import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { FirmwareInfo } from '../src/build.ts'

export const fixture = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(fileURLToPath(new URL(`fixtures/${name}`, import.meta.url))))
export const fixtureText = (name: string): string => new TextDecoder().decode(fixture(name))

/**
 * The proof-of-concept firmware (micro:bit MicroPython v2.1.2 with .mpy loading), described by its
 * symbols' addresses: the GCC objects and fixtures/clang-pins were linked against it.
 */
export const pocFirmware = JSON.parse(fixtureText('poc-firmware.json')) as FirmwareInfo

/** The SpotPear micro:bit firmware, ABI 1: modules are bound to its function table. */
export const firmware = JSON.parse(
  readFileSync(fileURLToPath(new URL('../firmware/spotpear-microbit-abi1.json', import.meta.url)), 'utf8'),
) as FirmwareInfo

/** tools/makecode-import/firmware/function-table.txt, the list the firmware's table is built from. */
export const tableList = readFileSync(
  fileURLToPath(new URL('../../../../tools/makecode-import/firmware/function-table.txt', import.meta.url)),
  'utf8',
)

/**
 * The relocation stream at the end of a native .mpy that mpy_ld wrote (one raw code).
 * @param mpy the .mpy file
 * @returns each relocation: op, location (text word index) and argument or count
 */
export function relocations(mpy: Uint8Array): { op: number; at?: number; arg?: number }[] {
  let p = 5
  const uint = () => {
    let v = 0
    for (;;) {
      const c = mpy[p++]
      v = v * 128 + (c & 0x7f)
      if (!(c & 0x80)) return v
    }
  }
  const codeSize = uint() >> 2
  p += codeSize
  const nQstrs = uint()
  for (let i = 0; i < nQstrs; i++) {
    uint()
    const len = uint()
    p += len === 0 ? 1 : len >> 1
  }
  const flags = uint()
  uint() // n_obj
  uint() // n_raw_code
  if (flags & 0x40) uint() // bss size
  const out: { op: number; at?: number; arg?: number }[] = []
  for (let b = mpy[p++]; b !== 0xff; b = mpy[p++]) {
    const r: { op: number; at?: number; arg?: number } = { op: b >> 1 }
    if (b & 1) r.at = uint() >> 1
    if (r.op >= 125 || (r.op <= 5 && r.op & 1)) r.arg = uint()
    out.push(r)
  }
  if (p !== mpy.length) throw new Error(`relocations end at ${p} of ${mpy.length}`)
  return out
}

/**
 * The machine code of a native .mpy (v6): its one raw code's fun_data, before the loader relocates it.
 * @param mpy the .mpy file
 * @returns the machine code
 */
export function nativeText(mpy: Uint8Array): Uint8Array {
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
export const u32le = (bytes: Uint8Array, offset: number): number =>
  (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0
