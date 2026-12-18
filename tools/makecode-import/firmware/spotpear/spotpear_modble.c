// SpotPear micro:bit firmware, spotpear-ble build: the `spotpear_ble` module, to test CODAL's
// Bluetooth and its UART service started on demand (spotpear_ble.cpp).
//
// SPDX-License-Identifier: MIT
#include "py/runtime.h"
#include "py/mphal.h"
#include "py/mperrno.h"
#include <string.h>
#include "spotpear_ble.h"

// set_security(mode): 1 open, 2 Just Works, 3 passkey, None the build's default (Just Works). It is
// stored, and used by the next start() and by pairing mode; Bluetooth that runs keeps its mode.
STATIC mp_obj_t spotpear_ble_mod_set_security(mp_obj_t mode_in) {
    mp_int_t mode = mode_in == mp_const_none ? 0 : mp_obj_get_int(mode_in);
    if (mode < 0 || mode > SPOTPEAR_BLE_PASSKEY) {
        mp_raise_ValueError(MP_ERROR_TEXT("security: 1 open, 2 Just Works, 3 passkey or None"));
    }
    if (spotpear_ble_running() && mode && mode != spotpear_ble_security()) {
        mp_raise_msg(&mp_type_RuntimeError, MP_ERROR_TEXT("Bluetooth runs with another security: reset first"));
    }
    spotpear_ble_store_security(mode);
    return mp_const_none;
}
STATIC MP_DEFINE_CONST_FUN_OBJ_1(spotpear_ble_mod_set_security_obj, spotpear_ble_mod_set_security);

// The security mode Bluetooth runs with, or will start with.
STATIC mp_obj_t spotpear_ble_mod_security(void) {
    return MP_OBJ_NEW_SMALL_INT(spotpear_ble_security());
}
STATIC MP_DEFINE_CONST_FUN_OBJ_0(spotpear_ble_mod_security_obj, spotpear_ble_mod_security);

// The digits of the last passkey pairing, or None.
STATIC mp_obj_t spotpear_ble_mod_passkey(void) {
    const char *key = spotpear_ble_passkey();
    return *key ? mp_obj_new_str(key, strlen(key)) : mp_const_none;
}
STATIC MP_DEFINE_CONST_FUN_OBJ_0(spotpear_ble_mod_passkey_obj, spotpear_ble_mod_passkey);

// start(security=None): security as set_security, when given.
STATIC mp_obj_t spotpear_ble_mod_start(size_t n_args, const mp_obj_t *pos_args, mp_map_t *kw_args) {
    static const mp_arg_t allowed[] = {
        { MP_QSTR_security, MP_ARG_OBJ, {.u_rom_obj = MP_ROM_NONE} },
    };
    mp_arg_val_t args[MP_ARRAY_SIZE(allowed)];
    mp_arg_parse_all(n_args, pos_args, kw_args, MP_ARRAY_SIZE(allowed), allowed, args);
    if (args[0].u_obj != mp_const_none) {
        spotpear_ble_mod_set_security(args[0].u_obj);
    }
    switch (spotpear_ble_start()) {
        case SPOTPEAR_BLE_RADIO_USED:
            mp_raise_msg(&mp_type_RuntimeError,
                MP_ERROR_TEXT("Bluetooth unavailable: the radio was turned on since reset; reset to use Bluetooth"));
        case SPOTPEAR_BLE_FAILED:
            mp_raise_msg(&mp_type_RuntimeError, MP_ERROR_TEXT("Bluetooth did not start"));
    }
    return mp_const_none;
}
STATIC MP_DEFINE_CONST_FUN_OBJ_KW(spotpear_ble_mod_start_obj, 0, spotpear_ble_mod_start);

STATIC mp_obj_t spotpear_ble_mod_running(void) {
    return mp_obj_new_bool(spotpear_ble_running());
}
STATIC MP_DEFINE_CONST_FUN_OBJ_0(spotpear_ble_mod_running_obj, spotpear_ble_mod_running);

STATIC mp_obj_t spotpear_ble_mod_connected(void) {
    return mp_obj_new_bool(spotpear_ble_connected());
}
STATIC MP_DEFINE_CONST_FUN_OBJ_0(spotpear_ble_mod_connected_obj, spotpear_ble_mod_connected);

// Sends all the bytes, waiting while the TX buffer is full; OSError ENOTCONN when no peer is
// connected and subscribed to TX.
STATIC mp_obj_t spotpear_ble_mod_uart_write(mp_obj_t data) {
    mp_buffer_info_t bufinfo;
    mp_get_buffer_raise(data, &bufinfo, MP_BUFFER_READ);
    size_t done = 0;
    while (done < bufinfo.len) {
        int n = spotpear_ble_uart_write((const uint8_t *)bufinfo.buf + done, bufinfo.len - done);
        if (n < 0) {
            mp_raise_OSError(MP_ENOTCONN);
        }
        done += n;
        if (done < bufinfo.len) {
            mp_hal_delay_ms(5);
        }
    }
    return MP_OBJ_NEW_SMALL_INT(done);
}
STATIC MP_DEFINE_CONST_FUN_OBJ_1(spotpear_ble_mod_uart_write_obj, spotpear_ble_mod_uart_write);

// The bytes received so far, or None.
STATIC mp_obj_t spotpear_ble_mod_uart_read(void) {
    uint8_t buf[64];
    int n = spotpear_ble_uart_read(buf, sizeof(buf));
    return n ? mp_obj_new_bytes(buf, n) : mp_const_none;
}
STATIC MP_DEFINE_CONST_FUN_OBJ_0(spotpear_ble_mod_uart_read_obj, spotpear_ble_mod_uart_read);

// Restarts into pairing mode: the micro:bit advertises to everyone and bonds with the first device
// that pairs, then restarts (CODAL shows its pairing animation and a tick on the LEDs).
STATIC mp_obj_t spotpear_ble_mod_pairing_mode(void) {
    spotpear_ble_pairing_mode();
    return mp_const_none;
}
STATIC MP_DEFINE_CONST_FUN_OBJ_0(spotpear_ble_mod_pairing_mode_obj, spotpear_ble_mod_pairing_mode);

STATIC void require_running(void) {
    if (!spotpear_ble_running()) {
        mp_raise_msg(&mp_type_RuntimeError, MP_ERROR_TEXT("Bluetooth is not running: call start() first"));
    }
}

STATIC mp_obj_t spotpear_ble_mod_bonds(void) {
    require_running();
    return MP_OBJ_NEW_SMALL_INT(spotpear_ble_bonds());
}
STATIC MP_DEFINE_CONST_FUN_OBJ_0(spotpear_ble_mod_bonds_obj, spotpear_ble_mod_bonds);

// Deletes every bond and waits (up to 5 s) until none is left; reset afterwards, as the running
// advertising still lists the old bonds.
STATIC mp_obj_t spotpear_ble_mod_erase_bonds(void) {
    require_running();
    if (!spotpear_ble_erase_bonds()) {
        mp_raise_msg(&mp_type_RuntimeError, MP_ERROR_TEXT("could not delete the bonds"));
    }
    for (int i = 0; i < 100 && spotpear_ble_bonds() > 0; i++) {
        mp_hal_delay_ms(50);
    }
    return MP_OBJ_NEW_SMALL_INT(spotpear_ble_bonds());
}
STATIC MP_DEFINE_CONST_FUN_OBJ_0(spotpear_ble_mod_erase_bonds_obj, spotpear_ble_mod_erase_bonds);

// CODAL's heap: (total, used, free, largest free block), in bytes.
STATIC mp_obj_t spotpear_ble_mod_heap(void) {
    uint32_t stats[4];
    spotpear_ble_heap(stats);
    mp_obj_t items[4];
    for (int i = 0; i < 4; i++) {
        items[i] = mp_obj_new_int_from_uint(stats[i]);
    }
    return mp_obj_new_tuple(4, items);
}
STATIC MP_DEFINE_CONST_FUN_OBJ_0(spotpear_ble_mod_heap_obj, spotpear_ble_mod_heap);

STATIC const mp_rom_map_elem_t spotpear_ble_module_globals_table[] = {
    { MP_ROM_QSTR(MP_QSTR___name__), MP_ROM_QSTR(MP_QSTR_spotpear_ble) },
    { MP_ROM_QSTR(MP_QSTR_start), MP_ROM_PTR(&spotpear_ble_mod_start_obj) },
    { MP_ROM_QSTR(MP_QSTR_set_security), MP_ROM_PTR(&spotpear_ble_mod_set_security_obj) },
    { MP_ROM_QSTR(MP_QSTR_security), MP_ROM_PTR(&spotpear_ble_mod_security_obj) },
    { MP_ROM_QSTR(MP_QSTR_passkey), MP_ROM_PTR(&spotpear_ble_mod_passkey_obj) },
    { MP_ROM_QSTR(MP_QSTR_running), MP_ROM_PTR(&spotpear_ble_mod_running_obj) },
    { MP_ROM_QSTR(MP_QSTR_connected), MP_ROM_PTR(&spotpear_ble_mod_connected_obj) },
    { MP_ROM_QSTR(MP_QSTR_uart_write), MP_ROM_PTR(&spotpear_ble_mod_uart_write_obj) },
    { MP_ROM_QSTR(MP_QSTR_uart_read), MP_ROM_PTR(&spotpear_ble_mod_uart_read_obj) },
    { MP_ROM_QSTR(MP_QSTR_pairing_mode), MP_ROM_PTR(&spotpear_ble_mod_pairing_mode_obj) },
    { MP_ROM_QSTR(MP_QSTR_bonds), MP_ROM_PTR(&spotpear_ble_mod_bonds_obj) },
    { MP_ROM_QSTR(MP_QSTR_erase_bonds), MP_ROM_PTR(&spotpear_ble_mod_erase_bonds_obj) },
    { MP_ROM_QSTR(MP_QSTR_heap), MP_ROM_PTR(&spotpear_ble_mod_heap_obj) },
};
STATIC MP_DEFINE_CONST_DICT(spotpear_ble_module_globals, spotpear_ble_module_globals_table);

const mp_obj_module_t spotpear_ble_module = {
    .base = { &mp_type_module },
    .globals = (mp_obj_dict_t *)&spotpear_ble_module_globals,
};
