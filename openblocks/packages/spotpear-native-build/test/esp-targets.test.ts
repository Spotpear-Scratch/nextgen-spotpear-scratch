import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { ESP_CHIPS, espChip, espTarget } from '../scripts/esp-targets.ts'
import { clangBackend, createWasiClang, type Clang } from '../src/clang.ts'
import { readElf } from '../src/elf.ts'
import { buildCModule, riscvFloatAbi, type NatmodFirmwareInfo } from '../src/natmod.ts'
import { fixtureText } from './helpers.ts'

describe('the ESP32 lineup', () => {
  test('has every ESP-IDF 6.1 target', () => {
    const idf61 = 'esp32 esp32c2 esp32c3 esp32c5 esp32c6 esp32c61 esp32h2 esp32h21 esp32h4 esp32p4 esp32s2 esp32s3'
    expect(Object.keys(ESP_CHIPS).sort()).toEqual([...idf61.split(' '), 'esp32s31'])
  })

  test.each(Object.entries(ESP_CHIPS))('%s: flags, back end and float ABI agree', (name, chip) => {
    expect(chip.idf).toBe(name)
    const backend = clangBackend(chip.arch)
    expect(chip.clang[0]).toBe(backend === 'xtensa' ? '--target=xtensa-esp-elf' : '--target=riscv32-unknown-elf')
    if (backend === 'riscv') {
      // The hard-float ABI needs F; a chip with an FPU has it.
      expect(riscvFloatAbi(chip.clang)).toBe(chip.floatAbi)
      expect(chip.floatAbi === 'single').toBe(chip.fpu)
      expect(chip.clang.some((f) => f.startsWith('-march=rv32imafc'))).toBe(chip.fpu)
    } else {
      expect(chip.clang).toContain(`-mcpu=${name}`)
      expect(chip.floatAbi).toBe('soft')
    }
  })

  test('keeps our boards as the default for each architecture', () => {
    expect(espTarget('xtensawin')).toBe(espChip('esp32s3'))
    expect(espTarget('rv32imc')).toBe(espChip('esp32c3'))
    expect(espChip('esp32s3').builtins).toBe('libclang_rt.builtins-xtensawin.a')
    expect(espChip('esp32c3').builtins).toBe('libclang_rt.builtins-rv32imc.a')
    expect(() => espChip('esp32p3')).toThrow('not an ESP-IDF target: esp32p3')
  })
})

// Every chip with the real compilers: NATIVE_BUILD_ESP_CHIPS is a folder of CHIP.json and
// CHIP.headers.tar.gz (make-esp.ts --chip CHIP, with make-builtins.ts --chip CHIP's library), and
// NATIVE_BUILD_XTENSA_CLANG_WASM and NATIVE_BUILD_RISCV_CLANG_WASM are the two clang.wasm builds. A chip
// whose files or clang.wasm are missing is skipped.
const {
  NATIVE_BUILD_ESP_CHIPS: chipsDir,
  NATIVE_BUILD_XTENSA_CLANG_WASM: xtensaWasm,
  NATIVE_BUILD_RISCV_CLANG_WASM: riscvWasm,
} = process.env
const wasmFor = { xtensa: xtensaWasm, riscv: riscvWasm, arm: undefined }
const isReady = (name: string) =>
  !!chipsDir &&
  !!wasmFor[clangBackend(ESP_CHIPS[name].arch)] &&
  existsSync(join(chipsDir, `${name}.json`)) &&
  existsSync(join(chipsDir, `${name}.headers.tar.gz`))
const ready = Object.keys(ESP_CHIPS).filter(isReady)
const wasmBytes: Record<string, Promise<Uint8Array>> = {}

describe('every chip with the clang.wasm builds', () => {
  // With none ready, one skipped test stands for them all.
  test.skipIf(ready.length === 0).each(ready.length ? ready : ['every chip'])(
    '%s: builds features1 and a float module',
    async (name) => {
      const chip = ESP_CHIPS[name]
      const dir = chipsDir ?? ''
      const firmware = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as NatmodFirmwareInfo
      expect(firmware.arch).toBe(chip.arch)
      expect(firmware.config.cflags.slice(0, chip.clang.length)).toEqual(chip.clang)
      expect(firmware.config.libraries).toEqual([`/lib/${chip.builtins}`])
      const wasm = wasmFor[clangBackend(chip.arch)] ?? ''
      const clang: Clang = createWasiClang({
        wasm: () => (wasmBytes[wasm] ??= Promise.resolve(readFileSync(wasm))),
        headers: () => Promise.resolve(readFileSync(join(dir, `${name}.headers.tar.gz`))),
      })
      for (const [module, source] of [
        ['features1', 'xtensa-gcc/features1.c'],
        ['floatabi', 'riscv-clang/floatabi.c'],
      ]) {
        const r = await buildCModule({ sources: { [`${module}.c`]: fixtureText(source) }, module, firmware, clang })
        expect(r.warnings).toEqual([])
        expect(r.mpy.length).toBeGreaterThan(0)
        const elf = readElf(r.objects[`${module}.c`], `${module}.o`)
        if (chip.arch === 'rv32imc') expect((elf.flags >> 1) & 3).toBe(chip.floatAbi === 'single' ? 1 : 0)
      }
    },
    120_000,
  )
})
