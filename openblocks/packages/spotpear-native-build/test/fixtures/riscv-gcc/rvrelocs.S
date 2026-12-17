# One instruction per RISC-V relocation type that compiled code uses, for the linker's tests
# (test/mpy-ld-v6.test.ts): each sits after a marker word, its target after another, so the test
# finds both in the linked .mpy and decodes the patched instruction.
# riscv32-esp-elf-as (esp-13.2.0) -march=rv32imc -mabi=ilp32 rvrelocs.S -o rvrelocs.o
    .option norelax
    .text
    .globl mpy_init
mpy_init:
    ret

    .p2align 2
    .word 0x5aa5c33c            # marker: the instructions follow
1:  auipc a0, %pcrel_hi(target)        # R_RISCV_PCREL_HI20
    sw s0, %pcrel_lo(1b)(a0)           # R_RISCV_PCREL_LO12_S
    lw a1, %pcrel_lo(1b)(a0)           # R_RISCV_PCREL_LO12_I
2:  auipc a2, %got_pcrel_hi(gtarget)   # R_RISCV_GOT_HI20
    lw a2, %pcrel_lo(2b)(a2)           # R_RISCV_PCREL_LO12_I (GOT)
    # The assembler makes long forms of branches to another section, so these are written as
    # their encodings with a zero offset, each with its relocation.
    .reloc ., R_RISCV_BRANCH, far
    .4byte 0x00e68063                  # beq a3, a4, 0: R_RISCV_BRANCH
    .reloc ., R_RISCV_JAL, far
    .4byte 0x000000ef                  # jal ra, 0: R_RISCV_JAL
    .reloc ., R_RISCV_RVC_BRANCH, far
    .2byte 0xc381                      # c.beqz a5, 0: R_RISCV_RVC_BRANCH
    .reloc ., R_RISCV_RVC_JUMP, far
    .2byte 0xa001                      # c.j 0: R_RISCV_RVC_JUMP
    call far                           # R_RISCV_CALL_PLT
    ret

    .section .text.far,"ax",@progbits
    .p2align 2
    .word 0xc33c5aa5            # marker: far follows
far:
    ret

    .section .rodata
    .p2align 2
    .space 0x7e0                # so the offset to target has bit 11 set: HI20 rounds up
    .word 0x3cc3a55a            # marker: target follows
target:
    .word 1
    .globl gtarget
gtarget:
    .word 2
    .word 0x6996c33c            # marker: the PC-relative words follow
    .reloc ., R_RISCV_32_PCREL, far
    .4byte 0                    # R_RISCV_32_PCREL: far - here
