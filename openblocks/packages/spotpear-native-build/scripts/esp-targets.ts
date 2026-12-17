// Our ESP32 chips as native-module targets: the ESP-IDF toolchain the firmware is built with (whose
// newlib headers the bundle carries) and the clang.wasm flags for the chip.
import type { V6Arch } from '../src/mpy-ld-v6.ts'

export interface EspTarget {
  /** The ESP-IDF toolchain's folder and target name, e.g. xtensa-esp-elf. */
  toolchain: string
  /** Its GCC, which make-esp.ts asks for the headers dynruntime.h reaches. */
  gcc: string
  /** clang's target flags (the back end of tools/makecode-import/clang-wasm/build.sh). */
  clang: string[]
}

export const ESP_TARGETS: Record<V6Arch, EspTarget> = {
  // ESP32-S3: Espressif's clang (build.sh xtensa): the windowed ABI, and every call through a literal
  // (callx8), like GCC's -mlongcalls. No -fpic: clang has none for Xtensa.
  xtensawin: {
    toolchain: 'xtensa-esp-elf',
    gcc: 'xtensa-esp32s3-elf-gcc',
    clang: ['--target=xtensa-esp-elf', '-mcpu=esp32s3'],
  },
  // ESP32-C3: upstream clang (build.sh riscv). The flags of MicroPython's natmod Makefiles for
  // rv32imc, without the A extension (the C3 has none): -fpic code that reaches globals through the
  // GOT, and no linker relaxation (mpy_ld relaxes nothing).
  rv32imc: {
    toolchain: 'riscv32-esp-elf',
    gcc: 'riscv32-esp-elf-gcc',
    clang: ['--target=riscv32-unknown-elf', '-march=rv32imc_zicsr_zifencei', '-mabi=ilp32', '-mno-relax', '-fpic'],
  },
}

/**
 * The target for a MicroPython native architecture.
 * @param arch xtensawin or rv32imc
 * @returns its toolchain and flags
 */
export function espTarget(arch: string): EspTarget {
  if (!(arch in ESP_TARGETS)) throw new Error(`not an ESP32 native architecture: ${arch} (xtensawin, rv32imc)`)
  return ESP_TARGETS[arch as V6Arch]
}
