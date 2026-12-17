// What the CODAL-shaped runtime's headers give MakeCode extensions on the ESP32 boards beyond CODAL's own API
// (README.MakeCode.md 5.10): the nRF register layer (nrf.h), mbed's and the DAL's names, CODAL's font and long double,
// compiled by clang.wasm against the ABI 1 header bundles and linked against the firmware's function table, as the
// editor does. Gated: NATIVE_BUILD_ESP_ABI1_HEADERS is a folder with spotpear-esp32c3-abi1.headers.tar.gz and
// spotpear-esp32s3-abi1.headers.tar.gz (board-firmware's `make headers-<BOARD>`), and NATIVE_BUILD_RISCV_CLANG_WASM and
// NATIVE_BUILD_XTENSA_CLANG_WASM the two compilers. A chip whose files are missing is skipped.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { buildNativeModule, type FirmwareInfo } from '../src/build.ts'
import { createWasiClang } from '../src/clang.ts'
import { fixtureText } from './helpers.ts'

const {
  NATIVE_BUILD_ESP_ABI1_HEADERS: headersDir,
  NATIVE_BUILD_RISCV_CLANG_WASM: riscvWasm,
  NATIVE_BUILD_XTENSA_CLANG_WASM: xtensaWasm,
} = process.env
const CHIPS = { esp32c3: riscvWasm, esp32s3: xtensaWasm }
const headersOf = (chip: string) => join(headersDir ?? '', `spotpear-${chip}-abi1.headers.tar.gz`)
const ready = Object.entries(CHIPS)
  .filter(([chip, wasm]) => !!headersDir && !!wasm && existsSync(headersOf(chip)))
  .map(([chip]) => chip)
const FILES = ['onewire.cpp', 'dal.cpp', 'font.cpp', 'ldouble.cpp']

describe('the runtime headers for old micro:bit extensions, with clang.wasm', () => {
  // With no chip ready, one skipped test stands for them all.
  test.skipIf(ready.length === 0).each(ready.length ? ready : ['every chip'])(
    '%s: compiles and links them against the function table',
    async (chip) => {
      const firmware = JSON.parse(
        readFileSync(fileURLToPath(new URL(`../firmware/spotpear-${chip}-abi1.json`, import.meta.url)), 'utf8'),
      ) as FirmwareInfo
      const wasm = CHIPS[chip as keyof typeof CHIPS] ?? ''
      const clang = createWasiClang({
        wasm: () => Promise.resolve(readFileSync(wasm)),
        headers: () => Promise.resolve(readFileSync(headersOf(chip))),
      })
      const cpp = Object.fromEntries(FILES.map((f) => [f, fixtureText(`shims/${f}`)]))
      const r = await buildNativeModule({ cpp, module: 'shims', firmware, clang })
      expect(r.functions.map((f) => f.python).sort()).toEqual([
        'analog',
        'font_byte',
        'i2c_write',
        'presence',
        'tick',
        'wave',
      ])
      expect(r.skipped).toEqual([])
      // The pins through the firmware, everything else in the module: the registers are written directly.
      expect(r.externsUsed).toEqual(
        expect.arrayContaining(['spcodal_pin_gpio', 'spcodal_pin_get_digital', 'spcodal_wait_us', 'abort', 'sin']),
      )
      expect(r.externsUsed).not.toContain('sinl')
      const members = (r.libraryObjects ?? []).map((m) => m.split(':')[1])
      // long double is quad precision on RISC-V: its builtins, and sinl and roundl over the double functions. On
      // Xtensa it is double, and clang calls sin and round themselves.
      if (chip === 'esp32c3') {
        expect(members).toEqual(
          expect.arrayContaining(['sinl.o', 'roundl.o', 'multf3.o', 'divtf3.o', 'trunctfdf2.o']),
        )
      } else {
        expect(members.filter((m) => m.includes('tf'))).toEqual([])
      }
    },
    120_000,
  )

  test.skipIf(ready.length === 0).each(ready.length ? ready : ['every chip'])(
    "%s: links the firmware's arrays, SPI, data log, storage and stdio, and says how long the table must be",
    async (chip) => {
      const firmware = JSON.parse(
        readFileSync(fileURLToPath(new URL(`../firmware/spotpear-${chip}-abi1.json`, import.meta.url)), 'utf8'),
      ) as FirmwareInfo
      const wasm = CHIPS[chip as keyof typeof CHIPS] ?? ''
      const clang = createWasiClang({
        wasm: () => Promise.resolve(readFileSync(wasm)),
        headers: () => Promise.resolve(readFileSync(headersOf(chip))),
      })
      const cpp = { 'firmware.cpp': fixtureText('shims/firmware.cpp') }
      const r = await buildNativeModule({ cpp, module: 'shims', firmware, clang })
      expect(r.functions.map((f) => f.python).sort()).toEqual([
        'double_up',
        'edge',
        'logged',
        'spi',
        'squares',
        'sum',
      ])
      expect(r.skipped).toEqual([])
      expect(r.externsUsed).toEqual(
        expect.arrayContaining([
          'spotpear_pxt_array_from_mp',
          'spotpear_pxt_array_back',
          '_ZN6Array_2mkEv',
          '_ZN3pxt7Segment3setEjPNS_12TValueStructE',
          '_ZN4pins8spiWriteEi',
          'spcodal_spi_transfer',
          'spcodal_file_write',
          'spcodal_listen',
          'tanhf',
          'time',
        ]),
      )
      // Entries past the 190 of the firmware released before them: an older firmware refuses the module.
      const table = firmware.table ?? []
      expect(r.tableEntries).toBe(Math.max(...r.externsUsed.map((name) => table.indexOf(name))) + 1)
      expect(r.tableEntries).toBeGreaterThan(190)
    },
    120_000,
  )
})
