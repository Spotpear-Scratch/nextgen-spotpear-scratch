// SpotPear compatibility layer, the ESP32 boards: the firmware side of CODAL's radio API
// (include/spotpear_compat_radio.h) on the firmware's spotpear.radio_* (ESP-NOW broadcast, boards/*/modules/spotpear.py),
// so an extension and Python share one radio, one group and channel, and one receive queue. While an extension has
// the radio enabled, spotpear._radio_hook raises CODAL's datagram event for each message queued, and messages that
// are not text stay in the queue for the extension.
// SPDX-License-Identifier: MIT
#include <string.h>
#include "py/runtime.h"
#include "py/objstr.h"
#include "esp_wifi.h"
#include "spotpear_codal.h"

#define DEVICE_OK 0
#define DEVICE_NOT_SUPPORTED (-1002)
#define DEVICE_ID_RADIO 9
#define MICROBIT_RADIO_EVT_DATAGRAM 1

static int last_rssi;
// The transmit power asked for (quarter dBm for esp_wifi_set_max_tx_power), or 0.
static int8_t power_q;

// spotpear.<name>(*args): the result, or MP_OBJ_NULL when it raised.
static mp_obj_t spotpear_call(qstr name, size_t n, const mp_obj_t *args) {
    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        mp_obj_t mod = mp_import_name(MP_QSTR_spotpear, mp_const_none, MP_OBJ_NEW_SMALL_INT(0));
        mp_obj_t r = mp_call_function_n_kw(mp_load_attr(mod, name), n, 0, args);
        nlr_pop();
        return r;
    }
    return MP_OBJ_NULL;
}

static void set_hook(mp_obj_t hook) {
    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        mp_obj_t mod = mp_import_name(MP_QSTR_spotpear, mp_const_none, MP_OBJ_NEW_SMALL_INT(0));
        mp_store_attr(mod, MP_QSTR__radio_hook, hook);
        nlr_pop();
    }
}

static mp_obj_t radio_hook(void) {
    spcodal_event_fire(DEVICE_ID_RADIO, MICROBIT_RADIO_EVT_DATAGRAM);
    return mp_const_none;
}
static MP_DEFINE_CONST_FUN_OBJ_0(radio_hook_obj, radio_hook);

int spcompat_radio_enable(void) {
    if (spotpear_call(MP_QSTR_radio_on, 0, NULL) == MP_OBJ_NULL) {
        return DEVICE_NOT_SUPPORTED;
    }
    set_hook(MP_OBJ_FROM_PTR(&radio_hook_obj));
    if (power_q) {
        esp_wifi_set_max_tx_power(power_q);
    }
    return DEVICE_OK;
}

int spcompat_radio_disable(void) {
    set_hook(mp_const_none);
    return spotpear_call(MP_QSTR_radio_off, 0, NULL) == MP_OBJ_NULL ? DEVICE_NOT_SUPPORTED : DEVICE_OK;
}

int spcompat_radio_config(int group, int power, int band) {
    if (group >= 0) {
        mp_obj_t arg = MP_OBJ_NEW_SMALL_INT(group);
        if (spotpear_call(MP_QSTR_radio_config, 1, &arg) == MP_OBJ_NULL) {
            return DEVICE_NOT_SUPPORTED;
        }
    }
    if (power >= 0) {
        // CODAL's levels 0..9 as 2..20 dBm
        power_q = 8 + power * 8;
        esp_wifi_set_max_tx_power(power_q); // fails, and waits for enable(), while Wi-Fi is off
    }
    if (band >= 0) {
        // The Wi-Fi channel nearest 2400 + band MHz (channel n is 2407 + 5n MHz)
        int n = band >= 5 ? (band - 5) / 5 : 0;
        n = n < 1 ? 1 : n > 13 ? 13 : n;
        mp_obj_t arg = MP_OBJ_NEW_SMALL_INT(n);
        if (spotpear_call(MP_QSTR_radio_set_channel, 1, &arg) == MP_OBJ_NULL) {
            return DEVICE_NOT_SUPPORTED; // joined to an access point
        }
    }
    return DEVICE_OK;
}

int spcompat_radio_send(const uint8_t *data, int len) {
    int r = spcompat_radio_enable();
    if (r == DEVICE_OK) {
        mp_obj_t arg = mp_obj_new_bytes(data, len);
        if (spotpear_call(MP_QSTR_radio_send, 1, &arg) == MP_OBJ_NULL) {
            r = DEVICE_NOT_SUPPORTED;
        }
    }
    return r;
}

int spcompat_radio_recv(uint8_t *buf, int len) {
    mp_obj_t r = spotpear_call(MP_QSTR__radio_take, 0, NULL);
    if (r == MP_OBJ_NULL || r == mp_const_none) {
        return -1;
    }
    mp_obj_t *item;
    mp_obj_get_array_fixed_n(r, 2, &item);
    size_t n;
    const char *data = mp_obj_str_get_data(item[0], &n);
    last_rssi = mp_obj_get_int(item[1]);
    if ((int)n > len) {
        n = len;
    }
    memcpy(buf, data, n);
    return n;
}

int spcompat_radio_rssi(void) {
    return last_rssi;
}
