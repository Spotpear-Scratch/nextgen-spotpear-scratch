// SpotPear ESP32 firmware: the native .mpy relocation ops of the function table, and the `spotpear_abi` module
// (ABI, COUNT, ARCH). See spotpear_abi.h.
//
// SPDX-License-Identifier: MIT
#include "py/runtime.h"
#include "spotpear_abi.h"

#if SPOTPEAR_ABI != SPOTPEAR_ESP_ABI
#error "function-table.txt's @abi differs from the board's SPOTPEAR_ESP_ABI (mpconfigboard.h, os.uname().machine)"
#endif

bool spotpear_native_reloc(unsigned int op, size_t arg, uintptr_t *dest) {
    if (op == SPOTPEAR_RELOC_ABI) {
        if (arg != SPOTPEAR_ABI) {
            mp_raise_msg_varg(&mp_type_ImportError,
                MP_ERROR_TEXT("module is for SpotPear ESP ABI %u, this firmware has ABI %u"),
                (unsigned int)arg, (unsigned int)SPOTPEAR_ABI);
        }
        return false;
    }
    if (op != SPOTPEAR_RELOC_ENTRY) {
        mp_raise_msg_varg(&mp_type_ImportError, MP_ERROR_TEXT("unknown .mpy relocation %u"), op);
    }
    if (arg >= spotpear_table.count) {
        mp_raise_msg_varg(&mp_type_ImportError,
            MP_ERROR_TEXT("module needs firmware entry %u, this firmware has %u: update it"),
            (unsigned int)arg, (unsigned int)spotpear_table.count);
    }
    *dest = (uintptr_t)spotpear_table.entries[arg];
    return true;
}

static const mp_rom_map_elem_t spotpear_abi_module_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR_spotpear_abi) },
    { MP_ROM_QSTR(MP_QSTR_ABI), MP_ROM_INT(SPOTPEAR_ABI) },
    { MP_ROM_QSTR(MP_QSTR_COUNT), MP_ROM_INT(SPOTPEAR_TABLE_COUNT) },
    #if CONFIG_IDF_TARGET_ARCH_RISCV
    { MP_ROM_QSTR(MP_QSTR_ARCH), MP_ROM_QSTR(MP_QSTR_rv32imc) },
    #else
    { MP_ROM_QSTR(MP_QSTR_ARCH), MP_ROM_QSTR(MP_QSTR_xtensawin) },
    #endif
};
static MP_DEFINE_CONST_DICT(spotpear_abi_module_globals, spotpear_abi_module_globals_table);

const mp_obj_module_t spotpear_abi_module = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&spotpear_abi_module_globals,
};

MP_REGISTER_MODULE(MP_QSTR_spotpear_abi, spotpear_abi_module);
