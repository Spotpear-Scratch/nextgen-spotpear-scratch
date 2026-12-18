// SpotPear compatibility layer (spotpear_compat.h), the micro:bit: what the shared code takes from this family.
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_COMPAT_PORT_H
#define SPOTPEAR_COMPAT_PORT_H

#include "MicroBit.h"

// mbed's classes that CODAL keeps for old extensions (codal-microbit-v2 inc/compat), reached from MicroBit.h as the
// DAL's MicroBit.h reached mbed's (and as the ESP32 runtime's MicroBit.h reaches its own): a V1 extension uses
// DigitalOut or InterruptIn with pxt.h alone. Not CODAL's mbed.h itself, whose `#define Timer MbedTimer` would rename
// every Timer of a module that never asked for mbed.
#include "DigitalIn.h"
#include "DigitalOut.h"
#include "InterruptIn.h"
#include "MbedTimer.h"
#include "PwmOut.h"
#include "Ticker.h"
#include "Timeout.h"

// Text for the console: MicroPython's stdout (the USB serial).
static inline void spcompat_vprint(const char *format, va_list args) {
    char buf[128];
    vsnprintf(buf, sizeof(buf), format, args);
    printf("%s", buf);
}

// MakeCode's pins::digitalWritePin and pins::spiFormat, as C++ extensions declare them for themselves (the
// micro:bit's MicroPython has none of MakeCode's pins.cpp): a pin id (MICROBIT_ID_IO_P0 + n, MakeCode's DigitalPin)
// or a pin number n.
namespace pxt {
MicroBitPin *getPin(int id); // MakeCode's (pxt.h), a firmware entry
}
namespace pins {
inline void digitalWritePin(int name, int value) {
    MicroBitPin *p = pxt::getPin(name < MICROBIT_ID_IO_P0 ? MICROBIT_ID_IO_P0 + name : name);
    if (p)
        p->setDigitalValue(value);
}
} // namespace pins

#endif // SPOTPEAR_COMPAT_PORT_H
