import { describe, expect, test } from 'vitest'
import { ESP_CHIPS, espChip, espTarget } from '../scripts/esp-targets.ts'
import { clangBackend } from '../src/clang.ts'
import { riscvFloatAbi } from '../src/natmod.ts'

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
