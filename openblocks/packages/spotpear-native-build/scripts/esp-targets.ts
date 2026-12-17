// The ESP32 lineup as native-module targets. For each chip of ESP-IDF 5.5 and 6.1 it gives:
// - the ESP-IDF toolchain its firmware is built with (whose newlib headers the bundle carries);
// - MicroPython's native architecture;
// - the clang.wasm flags, float ABI and compiler-rt builtins for its native modules.
//
// The ISA comes from ESP-IDF:
// - GCC's -march per target is in tools/cmake/toolchain-<target>.cmake (5.5) or
//   components/soc/project_include.cmake (6.1);
// - soc_caps.h SOC_CPU_HAS_FPU means the firmware is built with -mabi=ilp32f on RISC-V.
// Native modules use the plain base ISA: no Zc*, B or Espressif extensions (Xesppie, Xesploop),
// which upstream LLVM lacks and a module does not need. See README.MakeCode.md, "A new ESP32 board".
import type { V6Arch } from '../src/mpy-ld-v6.ts'

/** How float arguments pass between a module and the firmware: in integer or in FP registers. */
export type FloatAbi = 'soft' | 'single'

export interface EspTarget {
  /** The ESP-IDF toolchain's folder and target name, e.g. xtensa-esp-elf. */
  toolchain: string
  /** Its GCC, which make-esp.ts asks for the headers dynruntime.h reaches. */
  gcc: string
  /** clang's target flags (the back end of tools/makecode-import/clang-wasm/build.sh). */
  clang: string[]
}

export interface EspChip extends EspTarget {
  /** The ESP-IDF target, e.g. esp32c3. */
  idf: string
  /** MicroPython's native architecture, which names the .mpy files the firmware loads. */
  arch: V6Arch
  /**
   * The float ABI of calls into the firmware (mp_obj_new_float, mp_obj_get_float). It is 'single'
   * on the RISC-V chips with an FPU, whose firmware takes floats in fa0. Xtensa passes them in the
   * address registers even with an FPU, so every Xtensa chip is 'soft'.
   */
  floatAbi: FloatAbi
  /** Whether the CPU has a (single precision) FPU. */
  fpu: boolean
  /** make-builtins.ts's library of compiler-rt builtins for these flags, linked by every module. */
  builtins: string
  /** MicroPython 1.29's generic board, if it has one. */
  board?: string
  /** The ESP-IDF releases that build it: '5.5' covers 6.1 too; preview targets are left out. */
  idfReleases: ('5.5' | '6.1')[]
  /** Espressif's QEMU machine (qemu-xtensa, qemu-riscv32 esp_develop_9.0.0), if there is one. */
  qemu?: string
}

const XTENSA = { toolchain: 'xtensa-esp-elf', arch: 'xtensawin', floatAbi: 'soft' } as const

/**
 * clang's flags for a RISC-V chip: those of MicroPython's natmod Makefiles for its ISA. That means
 * -fpic code that reaches globals through the GOT, and no linker relaxation (mpy_ld relaxes nothing).
 * @param march the base ISA, e.g. rv32imc
 * @param floatAbi soft (ilp32) or single (ilp32f)
 * @returns the clang arguments
 */
function riscvFlags(march: string, floatAbi: FloatAbi): string[] {
  return [
    '--target=riscv32-unknown-elf',
    `-march=${march}_zicsr_zifencei`,
    `-mabi=${floatAbi === 'single' ? 'ilp32f' : 'ilp32'}`,
    '-mno-relax',
    '-fpic',
  ]
}

const RISCV = { toolchain: 'riscv32-esp-elf', gcc: 'riscv32-esp-elf-gcc', arch: 'rv32imc' } as const
// The RISC-V families:
// - no A: the C2 and C3;
// - A: the C5, C6, C61, H2 and H21. ESP-IDF 6.1 adds Zaamo and Zalrsc, which a module needs neither.
// - F and the hard-float ABI: the P4, H4 and S31. ESP-IDF adds B, Zc* and Xesp*.
// Modules for A chips use no atomics, so they share the rv32imc builtins.
const RV32IMC = {
  ...RISCV,
  floatAbi: 'soft',
  fpu: false,
  clang: riscvFlags('rv32imc', 'soft'),
  builtins: 'libclang_rt.builtins-rv32imc.a',
} as const
const RV32IMAC = { ...RV32IMC, clang: riscvFlags('rv32imac', 'soft') } as const
const RV32IMAFC = {
  ...RISCV,
  floatAbi: 'single',
  fpu: true,
  clang: riscvFlags('rv32imafc', 'single'),
  builtins: 'libclang_rt.builtins-rv32imafc.a',
} as const

/** Every ESP-IDF 6.1 target, in ESP-IDF's order. */
export const ESP_CHIPS: Record<string, EspChip> = {
  // Xtensa LX6, two cores, FPU. Espressif's clang (build.sh xtensa): the windowed ABI and every call
  // through a literal (callx8), like GCC's -mlongcalls. No -fpic: clang has none for Xtensa.
  esp32: {
    ...XTENSA,
    idf: 'esp32',
    gcc: 'xtensa-esp32-elf-gcc',
    clang: ['--target=xtensa-esp-elf', '-mcpu=esp32'],
    fpu: true,
    builtins: 'libclang_rt.builtins-esp32.a',
    board: 'ESP32_GENERIC',
    idfReleases: ['5.5', '6.1'],
    qemu: 'esp32',
  },
  esp32c2: { ...RV32IMC, idf: 'esp32c2', board: 'ESP32_GENERIC_C2', idfReleases: ['5.5', '6.1'] },
  esp32c3: { ...RV32IMC, idf: 'esp32c3', board: 'ESP32_GENERIC_C3', idfReleases: ['5.5', '6.1'], qemu: 'esp32c3' },
  esp32c5: { ...RV32IMAC, idf: 'esp32c5', board: 'ESP32_GENERIC_C5', idfReleases: ['5.5', '6.1'] },
  esp32c6: { ...RV32IMAC, idf: 'esp32c6', board: 'ESP32_GENERIC_C6', idfReleases: ['5.5', '6.1'] },
  esp32c61: { ...RV32IMAC, idf: 'esp32c61', idfReleases: ['5.5', '6.1'] },
  esp32h2: { ...RV32IMAC, idf: 'esp32h2', board: 'ESP32_GENERIC_H2', idfReleases: ['5.5', '6.1'] },
  // Preview targets in ESP-IDF 5.5 and 6.1.
  esp32h21: { ...RV32IMAC, idf: 'esp32h21', idfReleases: [] },
  esp32h4: { ...RV32IMAFC, idf: 'esp32h4', idfReleases: [] },
  esp32p4: { ...RV32IMAFC, idf: 'esp32p4', board: 'ESP32_GENERIC_P4', idfReleases: ['5.5', '6.1'] },
  // Xtensa LX7, one core, no FPU: software floating point, so builtins of its own.
  esp32s2: {
    ...XTENSA,
    idf: 'esp32s2',
    gcc: 'xtensa-esp32s2-elf-gcc',
    clang: ['--target=xtensa-esp-elf', '-mcpu=esp32s2'],
    fpu: false,
    builtins: 'libclang_rt.builtins-esp32s2.a',
    board: 'ESP32_GENERIC_S2',
    idfReleases: ['5.5', '6.1'],
  },
  // Xtensa LX7, two cores, FPU: our S3 boards. Its builtins keep their first name.
  esp32s3: {
    ...XTENSA,
    idf: 'esp32s3',
    gcc: 'xtensa-esp32s3-elf-gcc',
    clang: ['--target=xtensa-esp-elf', '-mcpu=esp32s3'],
    fpu: true,
    builtins: 'libclang_rt.builtins-xtensawin.a',
    board: 'ESP32_GENERIC_S3',
    idfReleases: ['5.5', '6.1'],
    qemu: 'esp32s3',
  },
  // The S31 is RISC-V despite its name: two cores, FPU, Xesppie and Xesploop, like the P4. New in 6.1.
  esp32s31: { ...RV32IMAFC, idf: 'esp32s31', idfReleases: ['6.1'] },
}

/** Our boards' chip for each native architecture (make-esp.ts --arch without --chip). */
const DEFAULT_CHIP: Record<V6Arch, string> = { xtensawin: 'esp32s3', rv32imc: 'esp32c3' }

/**
 * A chip of the lineup.
 * @param name the ESP-IDF target, e.g. esp32p4
 * @returns its toolchain, flags and libraries
 */
export function espChip(name: string): EspChip {
  if (!Object.hasOwn(ESP_CHIPS, name)) {
    throw new Error(`not an ESP-IDF target: ${name} (${Object.keys(ESP_CHIPS).join(', ')})`)
  }
  return ESP_CHIPS[name]
}

/**
 * The target for a MicroPython native architecture: our boards' chip for it (the S3 or the C3).
 * @param arch xtensawin or rv32imc
 * @returns its toolchain and flags
 */
export function espTarget(arch: string): EspChip {
  if (!Object.hasOwn(DEFAULT_CHIP, arch)) {
    throw new Error(`not an ESP32 native architecture: ${arch} (xtensawin, rv32imc)`)
  }
  return espChip(DEFAULT_CHIP[arch as V6Arch])
}
