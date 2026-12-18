// SpotPear compatibility layer, the micro:bit: starting CODAL's Bluetooth for the shared Bluetooth API
// (include/spotpear_compat_ble.h) through the spotpear-ble firmware's on-demand start (spotpear_ble.cpp), so the
// stored security mode and the "radio or Bluetooth until reset" rule apply; and the wait the API's SYNC_SLEEP modes
// use. build.sh copies this file to src/codal_port.
// SPDX-License-Identifier: MIT
#include "py/runtime.h"
#include "py/mphal.h"

// spotpear_ble.cpp's (SPOTPEAR_BLE_OK 0, _RADIO_USED 1, _FAILED 2); the spotpear firmware has no Bluetooth.
__attribute__((weak)) int spotpear_ble_start(void) {
    return -1;
}

void spcompat_ble_start(void) {
    switch (spotpear_ble_start()) {
        case 0:
            return;
        case 1:
            mp_raise_msg(&mp_type_RuntimeError,
                MP_ERROR_TEXT("Bluetooth unavailable: the radio was turned on since reset; reset to use Bluetooth"));
        case -1:
            mp_raise_msg(&mp_type_RuntimeError, MP_ERROR_TEXT("Bluetooth is not in this firmware"));
        default:
            mp_raise_msg(&mp_type_RuntimeError, MP_ERROR_TEXT("Bluetooth did not start"));
    }
}

void spcompat_ble_wait(void) {
    mp_hal_delay_ms(5);
}
