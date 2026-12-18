// SpotPear compatibility layer, the micro:bit: the firmware side of CODAL's radio API (include/spotpear_compat_radio.h)
// on MicroPython's `radio` module and its driver (drv_radio.c), so an extension and Python share one radio, one
// configuration and one receive queue. Settings go through radio.config() and radio.on()/off(), as from Python;
// datagrams through the driver's queue. Frames are CODAL's: [length][version 1][group 0][protocol 1][payload], as
// Python's radio.send() strings are. build.sh copies this file to src/codal_port.
// SPDX-License-Identifier: MIT
#include <string.h>
#include "py/runtime.h"
#include "py/mphal.h"
#include "drv_radio.h"

// Bluetooth's (spotpear_ble.cpp in the Bluetooth firmware): the radio or Bluetooth, whichever runs first.
__attribute__((weak)) bool spotpear_ble_running(void) {
    return false;
}

#define DEVICE_OK 0
#define DEVICE_NOT_SUPPORTED (-1002)
#define DEVICE_INVALID_PARAMETER (-1001)
// CODAL's frame length: 32 payload bytes and 3 of header.
#define FRAME_LEN (32 + 3)
// The frame length the driver runs with (its RADIO PCNF1 MAXLEN).
#define RADIO_ON (MP_STATE_PORT(radio_buf) != NULL)
#define RADIO_LEN (NRF_RADIO->PCNF1 & 0xff)

// Datagram events on (drv_radio.c's interrupt calls spotpear_radio_received()), and the last RSSI taken.
volatile bool spcompat_radio_events;
static int last_rssi;

// radio.<name>(**kw) of MicroPython's radio module (imported, and so on with its defaults, the first time): DEVICE_OK,
// or DEVICE_NOT_SUPPORTED when it raised.
static int radio_call(qstr name, size_t n_kw, const mp_obj_t *kw) {
    nlr_buf_t nlr;
    if (nlr_push(&nlr) == 0) {
        mp_obj_t radio = mp_import_name(MP_QSTR_radio, mp_const_none, MP_OBJ_NEW_SMALL_INT(0));
        mp_call_function_n_kw(mp_load_attr(radio, name), 0, n_kw, kw);
        nlr_pop();
        return DEVICE_OK;
    }
    return DEVICE_NOT_SUPPORTED;
}

int spcompat_radio_enable(void) {
    if (spotpear_ble_running()) {
        return DEVICE_NOT_SUPPORTED;
    }
    if (!RADIO_ON || RADIO_LEN < FRAME_LEN) {
        mp_obj_t kw[2] = {MP_OBJ_NEW_QSTR(MP_QSTR_length), MP_OBJ_NEW_SMALL_INT(FRAME_LEN)};
        radio_call(MP_QSTR_config, 1, kw);
        int r = radio_call(MP_QSTR_on, 0, NULL);
        if (r != DEVICE_OK) {
            return r;
        }
    }
    spcompat_radio_events = true;
    return DEVICE_OK;
}

int spcompat_radio_disable(void) {
    spcompat_radio_events = false;
    return radio_call(MP_QSTR_off, 0, NULL);
}

int spcompat_radio_config(int group, int power, int band) {
    // CODAL's power levels 0..9 (-40..+4 dBm) as radio.config(power=0..7) (-30..+4 dBm)
    static const uint8_t level[10] = {0, 0, 1, 2, 3, 4, 5, 6, 7, 7};
    mp_obj_t kw[2];
    kw[0] = MP_OBJ_NEW_QSTR(group >= 0 ? MP_QSTR_group : power >= 0 ? MP_QSTR_power : MP_QSTR_channel);
    kw[1] = MP_OBJ_NEW_SMALL_INT(group >= 0 ? group : power >= 0 ? level[power] : band);
    return radio_call(MP_QSTR_config, 1, kw);
}

int spcompat_radio_send(const uint8_t *data, int len) {
    int r = spcompat_radio_enable();
    if (r == DEVICE_OK && len + 3 > (int)RADIO_LEN) {
        r = DEVICE_INVALID_PARAMETER; // Python set a shorter length
    }
    if (r == DEVICE_OK) {
        microbit_radio_send("\x01\x00\x01", 3, data, len);
    }
    return r;
}

int spcompat_radio_recv(uint8_t *buf, int len) {
    if (MP_STATE_PORT(radio_buf) == NULL) {
        return -1;
    }
    const uint8_t *p;
    while ((p = microbit_radio_peek()) != NULL) {
        int n = p[0];
        if (n >= 3 && p[1] == 1 && p[3] == 1) {
            last_rssi = MICROBIT_RADIO_PACKET_RSSI(p, n);
            n -= 3;
            if (n > len) {
                n = len;
            }
            memcpy(buf, p + 4, n);
            microbit_radio_pop();
            return n;
        }
        microbit_radio_pop(); // not a datagram
    }
    return -1;
}

int spcompat_radio_rssi(void) {
    return last_rssi;
}
