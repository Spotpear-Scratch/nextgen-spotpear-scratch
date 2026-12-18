// SpotPear compatibility layer (spotpear_compat.h), the ESP32 boards: what the shared code takes from this family.
// mbed's classes that CODAL has of its own are the runtime's (mbed_compat.h, which MicroBit.h includes).
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_COMPAT_PORT_H
#define SPOTPEAR_COMPAT_PORT_H

#include "MicroBit.h"

// Text for the console (uBit.serial: the USB serial, or the UART it was redirected to).
static inline void spcompat_vprint(const char *format, va_list args) {
    spcodal_serial_vprintf(format, args);
}

#endif // SPOTPEAR_COMPAT_PORT_H
