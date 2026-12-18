// SpotPear compatibility layer (spotpear_compat.h): mbed's names that micro:bit V1 (DAL) extensions use and that
// neither CODAL nor the ESP32 runtime has of its own: DigitalInOut, AnalogIn, Stream, error(), the console's USBTX and
// USBRX. Written against CODAL's pin API (NRF52Pin: the real one on the micro:bit, the runtime's Pin on the ESP32
// boards). mbed's other classes (DigitalIn, DigitalOut, InterruptIn, PwmOut, Ticker, Timeout, Timer) are CODAL's own
// (codal-microbit-v2 inc/compat) on the micro:bit and the runtime's (mbed_compat.h) on the ESP32 boards.
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_COMPAT_MBED_H
#define SPOTPEAR_COMPAT_MBED_H

#include "spotpear_compat.h"

namespace codal {

// mbed's pin modes (PinMode: PullNone, PullDown, PullUp) as CODAL's PullMode; any other mode is up, as in CODAL's
// compat classes.
static inline PullMode spcompat_pull(int mode) {
    return mode == PullNone ? PullMode::None : mode == PullDown ? PullMode::Down : PullMode::Up;
}

// mbed's DigitalInOut: CODAL's pin turns itself into an input when read and an output when written.
class DigitalInOut : public NRF52Pin {
  public:
    DigitalInOut(PinName pin) : NRF52Pin(DEVICE_ID_IO_P0 + pin, pin, PIN_CAPABILITY_DIGITAL) {}
    void input() { getDigitalValue(); }
    void output() {}
    void mode(int pull) { setPull(spcompat_pull(pull)); }
    int read() { return getDigitalValue(); }
    void write(int value) { setDigitalValue(value); }
    DigitalInOut &operator=(int value) { write(value); return *this; }
    operator int() { return getDigitalValue(); }
};

// mbed's analog input: read() is 0..1, read_u16() 0..65535, from the pin's 0..1023 reading.
class AnalogIn {
    NRF52Pin p;

  public:
    AnalogIn(PinName pin) : p(DEVICE_ID_IO_P0 + pin, pin, PIN_CAPABILITY_ANALOG) {}
    float read() { return p.getAnalogValue() / 1023.0f; }
    unsigned short read_u16() {
        int v = p.getAnalogValue();
        return (unsigned short)((v << 6) | (v >> 4));
    }
    operator float() { return read(); }
};

} // namespace codal

// mbed's Stream (Adafruit's GFX library derives from it): putc/getc/puts/printf over the subclass's _putc/_getc.
class Stream {
  public:
    virtual ~Stream() {}
    int putc(int c) { return _putc(c); }
    int getc() { return _getc(); }
    int puts(const char *s) {
        while (*s)
            _putc(*s++);
        return 0;
    }
    int printf(const char *format, ...) {
        char buf[128];
        va_list args;
        va_start(args, format);
        int n = vsnprintf(buf, sizeof(buf), format, args);
        va_end(args);
        for (int i = 0; i < n && i < (int)sizeof(buf) - 1; i++)
            _putc(buf[i]);
        return n;
    }

  protected:
    virtual int _putc(int c) = 0;
    virtual int _getc() = 0;
};

// mbed's error(): the message goes to the console, then the extension stops with a RuntimeError (abort()).
inline void error(const char *format, ...) {
    va_list args;
    va_start(args, format);
    spcompat_vprint(format, args);
    va_end(args);
    abort();
}

// mbed's names of the console's pins (Serial pc(USBTX, USBRX)): the micro:bit's USB serial pins, or the family's own.
#ifndef USBTX
#define USBTX MICROBIT_PIN_UART_TX
#define USBRX MICROBIT_PIN_UART_RX
#endif

// Missing in codal-core's Pin (CODAL's mbed.h defines it).
#ifndef PIN_CAPABILITY_STANDARD
#define PIN_CAPABILITY_STANDARD (codal::PinCapability)(0x4 | 0x2 | 0x1)
#endif

#endif // SPOTPEAR_COMPAT_MBED_H
