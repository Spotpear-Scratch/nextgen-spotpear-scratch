# Absolute addressing (lui + %lo), which a .mpy cannot relocate: the linker refuses it.
# riscv32-esp-elf-as (esp-13.2.0) -march=rv32imc -mabi=ilp32 rvabs.S -o rvabs.o
    .option norelax
    .text
    .globl mpy_init
mpy_init:
    lui a0, %hi(target)
    sw s0, %lo(target)(a0)
    ret
    .section .rodata
target:
    .word 1
