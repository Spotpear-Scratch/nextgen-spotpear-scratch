// SpotPear compatibility layer, the micro:bit: CODAL's datagram event for the radio API (spotpear_radio.c), raised
// from MicroPython's radio interrupt (drv_radio.c) for each datagram queued while an extension has the radio enabled.
// build.sh copies this file to src/codal_app.
// SPDX-License-Identifier: MIT
#include "MicroBit.h"

extern "C" volatile bool spcompat_radio_events;

extern "C" void spotpear_radio_received(const uint8_t *frame) {
    if (spcompat_radio_events && frame[0] >= 3 && frame[1] == 1 && frame[3] == 1) {
        codal::Event(DEVICE_ID_RADIO, 1); // MICROBIT_RADIO_EVT_DATAGRAM
    }
}
