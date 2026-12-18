// SpotPear compatibility layer, the ESP32 boards: the firmware side of CODAL's Bluetooth API
// (include/spotpear_compat_ble.h) on the firmware's spotpear_gatt module (modules-common/spotpear_gatt.py): MicroPython's
// `bluetooth` as a peripheral, one GATT server shared with the board's Python (ble_serial), CODAL's UART service
// shared with Python's spotpear_gatt.uart_read() / uart_write(). While an extension uses it, spotpear_gatt._event_hook
// raises CODAL's Bluetooth and UART events on the message bus.
// SPDX-License-Identifier: MIT
#include <string.h>
#include "py/runtime.h"
#include "py/mphal.h"
#include "spotpear_codal.h"

#define DEVICE_OK 0
#define DEVICE_NOT_SUPPORTED (-1002)

// spotpear_gatt.<name>(*args): the result, or MP_OBJ_NULL when it raised (and raise is 0).
static mp_obj_t gatt_call(qstr name, size_t n, const mp_obj_t *args, int raise) {
    nlr_buf_t nlr;
    if (raise) {
        mp_obj_t mod = mp_import_name(MP_QSTR_spotpear_gatt, mp_const_none, MP_OBJ_NEW_SMALL_INT(0));
        return mp_call_function_n_kw(mp_load_attr(mod, name), n, 0, args);
    }
    if (nlr_push(&nlr) == 0) {
        mp_obj_t mod = mp_import_name(MP_QSTR_spotpear_gatt, mp_const_none, MP_OBJ_NEW_SMALL_INT(0));
        mp_obj_t r = mp_call_function_n_kw(mp_load_attr(mod, name), n, 0, args);
        nlr_pop();
        return r;
    }
    return MP_OBJ_NULL;
}

static mp_obj_t ble_event_hook(mp_obj_t id, mp_obj_t value) {
    spcodal_event_fire(mp_obj_get_int(id), mp_obj_get_int(value));
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_2(ble_event_hook_obj, ble_event_hook);

void spcompat_ble_start(void) {
    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        gatt_call(MP_QSTR_uart_start, 0, NULL, 1);
        mp_obj_t mod = mp_import_name(MP_QSTR_spotpear_gatt, mp_const_none, MP_OBJ_NEW_SMALL_INT(0));
        mp_store_attr(mod, MP_QSTR__event_hook, MP_OBJ_FROM_PTR(&ble_event_hook_obj));
        nlr_pop();
    } else {
        mp_raise_msg_varg(&mp_type_RuntimeError, MP_ERROR_TEXT("Bluetooth did not start: %q"),
            (qstr)mp_obj_get_type(MP_OBJ_FROM_PTR(nlr.ret_val))->name);
    }
}

int spcompat_ble_status(int what) {
    mp_obj_t arg = MP_OBJ_NEW_SMALL_INT(what);
    mp_obj_t r = gatt_call(MP_QSTR_uart_status, 1, &arg, 0);
    return r == MP_OBJ_NULL ? 0 : mp_obj_get_int(r);
}

int spcompat_ble_uart_send(const uint8_t *buf, int len) {
    mp_obj_t arg = mp_obj_new_bytes(buf, len);
    mp_obj_t r = gatt_call(MP_QSTR_uart_send, 1, &arg, 0);
    int n = r == MP_OBJ_NULL ? -1 : mp_obj_get_int(r);
    return n < 0 ? DEVICE_NOT_SUPPORTED : n;
}

int spcompat_ble_uart_read(uint8_t *buf, int len, const char *delims, int dlen) {
    mp_obj_t args[2] = {MP_OBJ_NEW_SMALL_INT(len), delims ? mp_obj_new_bytes((const byte *)delims, dlen) : mp_const_none};
    mp_obj_t r = gatt_call(MP_QSTR_uart_read, 2, args, 0);
    if (r == MP_OBJ_NULL || r == mp_const_none) {
        return delims ? -1 : 0;
    }
    mp_buffer_info_t data;
    mp_get_buffer_raise(r, &data, MP_BUFFER_READ);
    size_t n = data.len < (size_t)len ? data.len : (size_t)len;
    memcpy(buf, data.buf, n);
    return n;
}

int spcompat_ble_uart_event(const char *delims, int len, int after) {
    mp_obj_t args[2] = {delims ? mp_obj_new_bytes((const byte *)delims, len) : mp_const_none,
                        MP_OBJ_NEW_SMALL_INT(after)};
    return gatt_call(MP_QSTR_uart_event, 2, args, 0) == MP_OBJ_NULL ? DEVICE_NOT_SUPPORTED : DEVICE_OK;
}

int spcompat_ble_advertise(int on) {
    if (on) {
        spcompat_ble_start();
    }
    return gatt_call(on ? MP_QSTR_readvertise : MP_QSTR_advertise, 0, NULL, 0) == MP_OBJ_NULL
           ? DEVICE_NOT_SUPPORTED : DEVICE_OK;
}

void spcompat_ble_wait(void) {
    mp_hal_delay_ms(5);
}
