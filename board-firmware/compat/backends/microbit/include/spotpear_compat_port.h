// SpotPear compatibility layer (spotpear_compat.h), the micro:bit: what the shared code takes from this family.
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_COMPAT_PORT_H
#define SPOTPEAR_COMPAT_PORT_H

#include "MicroBit.h"

// mbed's classes that CODAL keeps for old extensions (codal-microbit-v2 inc/compat), reached from MicroBit.h as the
// DAL's MicroBit.h reached mbed's (and as the ESP32 runtime's MicroBit.h reaches its own): a V1 extension uses
// DigitalOut or InterruptIn with pxt.h alone. Not CODAL's mbed.h itself, whose `#define Timer MbedTimer` would rename
// every Timer of a module that never asked for mbed. They listen on uBit's message bus, which pxt.h declares after
// MicroBit.h; their #warning (mbed with CODAL "is not recommended") is for the author of a new extension, not for
// someone importing an old one, so it is not shown.
namespace pxt {
extern MicroBit uBit; // pxt.h's, a firmware entry
}
using pxt::uBit;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-W#warnings"
#include "DigitalIn.h"
#include "DigitalOut.h"
#include "InterruptIn.h"
#include "MbedTimer.h"
#include "PwmOut.h"
#include "Ticker.h"
#include "Timeout.h"
#pragma clang diagnostic pop

// Text for the console: MicroPython's stdout (the USB serial).
static inline void spcompat_vprint(const char *format, va_list args) {
    char buf[128];
    vsnprintf(buf, sizeof(buf), format, args);
    printf("%s", buf);
}

// MakeCode's pins::digitalWritePin, as C++ extensions declare it for themselves (the micro:bit's MicroPython has none
// of MakeCode's pins.cpp): a pin id (MICROBIT_ID_IO_P0 + n, MakeCode's DigitalPin) or a pin number n. MakeCode's SPI
// functions (pins::allocSPI, spiWrite, spiTransfer, spiFrequency, spiFormat, spiPins) are firmware entries
// (../spotpear_spi.cpp).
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

// The SPI class of the nRF52 targets, by the name pxt-common-packages' boards use (an extension that defines it too
// gives the same definition).
#ifndef CODAL_SPI
#define CODAL_SPI NRF52SPI
#endif
#include "NRF52SPI.h"

namespace codal {

// The system timer's components (the DAL's and older CODAL's calls; CODAL v0.2.43 has the flag only): periodicCallback()
// every system tick, as for CODAL's own components (the component registered itself when it was made).
inline int system_timer_add_component(CodalComponent *c) {
    c->status |= DEVICE_COMPONENT_STATUS_SYSTEM_TICK;
    return DEVICE_OK;
}
inline int system_timer_remove_component(CodalComponent *c) {
    c->status &= ~DEVICE_COMPONENT_STATUS_SYSTEM_TICK;
    return DEVICE_OK;
}

// uBit.serial.redirect(tx, rx) with pin numbers (the DAL's PinName, MicroBitPin::name), as on the ESP32 boards: the
// pins of uBit.io with those numbers (USBTX and USBRX are uBit.io.usbTx and usbRx). Declared in NRF52Serial by
// spotpear_compat_nrf52serial.inc.
inline int NRF52Serial::redirect(int tx, int rx) {
    NRF52Pin *t = NULL, *r = NULL;
    for (int i = 0; i < uBit.io.pins; i++) {
        if (uBit.io.pin[i].name == tx)
            t = &uBit.io.pin[i];
        if (uBit.io.pin[i].name == rx)
            r = &uBit.io.pin[i];
    }
    if (!t || !r)
        return DEVICE_INVALID_PARAMETER;
    return redirect(*t, *r);
}

} // namespace codal

// mbed's waits: wait_us() spins, wait_ms() and wait() sleep the fiber (MicroPython's, as uBit.sleep()), as on the
// ESP32 boards.
inline void wait_us(uint32_t us) { target_wait_us(us); }
inline void wait_ms(uint32_t ms) { fiber_sleep(ms); }
inline void wait(float s) { fiber_sleep((uint32_t)(s * 1000)); }

#endif // SPOTPEAR_COMPAT_PORT_H
