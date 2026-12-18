// SpotPear ESP32 firmware: the mbed classes CODAL keeps for old micro:bit extensions (codal-microbit-v2
// inc/compat: InterruptIn, Ticker, Timeout, MbedTimer, PwmOut, DigitalIn, DigitalOut, MbedMemberFunctionCallback;
// MIT, Copyright (c) 2017 Lancaster University), and mbed's NC, error() and AnalogIn that micro:bit V1 (DAL)
// extensions use, on the CODAL-shaped runtime (MicroBit.h). MicroBit.h includes this header, so pxt.h reaches it
// as the DAL's MicroBit.h reached mbed. As in CODAL they are
// built on pin events, system timer events and the message bus. Differences: each Ticker, Timeout and InterruptIn
// uses an event value of its own (CODAL's share one, so a second one replaced the first), and plain functions may be
// attached as well as methods (mbed's API).
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_MBED_COMPAT_H
#define SPOTPEAR_MBED_COMPAT_H

#include "MicroBit.h"

namespace codal {

// A method or a plain function to call later.
class MbedMemberFunctionCallback {
    void *object;
    uint32_t method[4];
    void (*invoke)(void *object, uint32_t *method);

    template <typename T> static void methodCall(void *object, uint32_t *method) {
        T *o = (T *)object;
        void (T::*m)();
        memcpy(&m, method, sizeof(m));
        (o->*m)();
    }
    static void functionCall(void *object, uint32_t *method) {
        (void)method;
        ((void (*)())object)();
    }

  public:
    template <typename T> MbedMemberFunctionCallback(T *object, void (T::*method)()) {
        this->object = object;
        memset(this->method, 0, sizeof(this->method));
        memcpy(this->method, &method, sizeof(method));
        invoke = &MbedMemberFunctionCallback::methodCall<T>;
    }
    MbedMemberFunctionCallback(void (*fn)()) {
        object = (void *)fn;
        memset(method, 0, sizeof(method));
        invoke = &MbedMemberFunctionCallback::functionCall;
    }
    bool operator==(const MbedMemberFunctionCallback &mfc) {
        return object == mfc.object && memcmp(method, mfc.method, sizeof(method)) == 0;
    }
    void fire() { invoke(object, method); }
};

// The event value an mbed object uses: its own, from its address.
static inline uint16_t spcodal_mbed_value(const void *self) {
    uint16_t v = (uint16_t)((uintptr_t)self >> 2);
    return v ? v : 1;
}
static inline void spcodal_mbed_fire(Event e, void *callback) {
    (void)e;
    ((MbedMemberFunctionCallback *)callback)->fire();
}

class MbedTimer {
    uint32_t _start = 0;
    uint32_t _stop = 0;

  public:
    void start() { _start = system_timer_current_time_us(); _stop = 0; }
    void stop() { _stop = system_timer_current_time_us(); }
    void reset() { _start = system_timer_current_time_us(); }
    int read_us() { return (_stop ? _stop : (uint32_t)system_timer_current_time_us()) - _start; }
    float read() { return read_us() / 1000000.0f; }
    int read_ms() { return read_us() / 1000; }
    operator float() { return read(); }
    int read_high_resolution_us() { return read_us(); }
    int elapsed_time() { return read_ms(); }
};

// Calls a function every period (Ticker) or once after it (Timeout).
template <uint16_t ID, int REPEAT>
class MbedTimerEvent {
    MbedMemberFunctionCallback *func = NULL;

    void start(MbedMemberFunctionCallback *f, uint64_t us) {
        detach();
        func = f;
        EventModel().listen(ID, spcodal_mbed_value(this), spcodal_mbed_fire, func);
        spcodal_timer_event(ID, spcodal_mbed_value(this), us, REPEAT);
    }

  public:
    ~MbedTimerEvent() { detach(); }
    template <typename T> void attach(T *tptr, void (T::*mptr)(void), float s) {
        start(new MbedMemberFunctionCallback(tptr, mptr), (uint64_t)(s * 1000000.0f));
    }
    template <typename T> void attach_us(T *tptr, void (T::*mptr)(void), int us) {
        start(new MbedMemberFunctionCallback(tptr, mptr), us);
    }
    void attach(void (*fn)(), float s) { start(new MbedMemberFunctionCallback(fn), (uint64_t)(s * 1000000.0f)); }
    void attach_us(void (*fn)(), int us) { start(new MbedMemberFunctionCallback(fn), us); }
    void detach() {
        if (!func)
            return;
        spcodal_timer_cancel(ID, spcodal_mbed_value(this));
        EventModel().ignore(ID, spcodal_mbed_value(this), spcodal_mbed_fire);
        delete func;
        func = NULL;
    }
};
typedef MbedTimerEvent<MICROBIT_ID_MBED_TICKER, 1> Ticker;
typedef MbedTimerEvent<MICROBIT_ID_MBED_TIMEOUT, 0> Timeout;

class InterruptIn {
    Pin p;
    MbedMemberFunctionCallback *_rise = NULL;
    MbedMemberFunctionCallback *_fall = NULL;

    void on(int event, MbedMemberFunctionCallback *&slot, MbedMemberFunctionCallback *f) {
        if (slot) {
            EventModel().ignore(p.id, event, spcodal_mbed_fire);
            delete slot;
        }
        slot = f;
        if (f)
            EventModel().listen(p.id, event, spcodal_mbed_fire, slot);
    }

  public:
    InterruptIn(PinName pin) : p(MICROBIT_ID_MBED_INTERRUPT_IN + 0, pin, PIN_CAPABILITY_DIGITAL) {
        // Each InterruptIn its own event source: the pin's (CODAL used one source for all).
        p.id = DEVICE_ID_IO_P0 + pin;
        p.eventOn(MICROBIT_PIN_EVENT_ON_EDGE);
    }
    // Its callbacks gone and the pin's interrupt off, as mbed's.
    ~InterruptIn() {
        on(MICROBIT_PIN_EVT_RISE, _rise, NULL);
        on(MICROBIT_PIN_EVT_FALL, _fall, NULL);
        p.eventOn(MICROBIT_PIN_EVENT_NONE);
    }
    InterruptIn(const InterruptIn &) = delete;
    InterruptIn &operator=(const InterruptIn &) = delete;
    void mode(int pull) {
        p.setPull(pull == PullNone ? PullMode::None : pull == PullDown ? PullMode::Down : PullMode::Up);
    }
    int read() { return p.getDigitalValue(); }
    operator int() { return read(); }
    template <typename T> void fall(T *tptr, void (T::*mptr)(void)) {
        on(MICROBIT_PIN_EVT_FALL, _fall, new MbedMemberFunctionCallback(tptr, mptr));
    }
    template <typename T> void rise(T *tptr, void (T::*mptr)(void)) {
        on(MICROBIT_PIN_EVT_RISE, _rise, new MbedMemberFunctionCallback(tptr, mptr));
    }
    void fall(void (*fn)()) { on(MICROBIT_PIN_EVT_FALL, _fall, new MbedMemberFunctionCallback(fn)); }
    void rise(void (*fn)()) { on(MICROBIT_PIN_EVT_RISE, _rise, new MbedMemberFunctionCallback(fn)); }
};

// mbed's analog input: read() is 0..1, read_u16() 0..65535, from the pin's 0..1023 reading.
class AnalogIn {
    Pin p;

  public:
    AnalogIn(PinName pin) : p(DEVICE_ID_IO_P0 + pin, pin, PIN_CAPABILITY_ANALOG) {}
    float read() { return p.getAnalogValue() / 1023.0f; }
    unsigned short read_u16() {
        int v = p.getAnalogValue();
        return (unsigned short)((v << 6) | (v >> 4));
    }
    operator float() { return read(); }
};

class PwmOut {
    Pin p;

  public:
    PwmOut(PinName pin) : p(MICROBIT_ID_MBED_PWM, pin, PIN_CAPABILITY_ANALOG) {}
    void write(float width) { p.setAnalogValue(width * 1023.0f); }
    void period_us(float period) { p.setAnalogPeriodUs(period); }
    void period_ms(int period) { p.setAnalogPeriod(period); }
    void period(float s) { p.setAnalogPeriodUs(s * 1000000.0f); }
    void pulsewidth_us(int us) { p.setServoPulseUs(us); }
    PwmOut &operator=(float width) { write(width); return *this; }
};

class DigitalIn : public Pin {
  public:
    DigitalIn(PinName pin) : Pin(DEVICE_ID_IO_P0 + pin, pin, PIN_CAPABILITY_DIGITAL) {}
    DigitalIn(PinName pin, PinMode pull) : DigitalIn(pin) { mode((int)pull); }
    void mode(PullMode pull) { setPull(pull); }
    void mode(int pull) { setPull(pull == PullNone ? PullMode::None : pull == PullDown ? PullMode::Down : PullMode::Up); }
    int read() { return getDigitalValue(); }
    operator int() { return getDigitalValue(); }
};

class DigitalOut : public Pin {
  public:
    DigitalOut(PinName pin) : Pin(DEVICE_ID_IO_P0 + pin, pin, PIN_CAPABILITY_DIGITAL) {}
    DigitalOut(PinName pin, int value) : DigitalOut(pin) { write(value); }
    int read() { return getDigitalValue(); }
    void write(int value) { setDigitalValue(value); }
    DigitalOut &operator=(int value) { write(value); return *this; }
    operator int() { return getDigitalValue(); }
};

class DigitalInOut : public Pin {
  public:
    DigitalInOut(PinName pin) : Pin(DEVICE_ID_IO_P0 + pin, pin, PIN_CAPABILITY_DIGITAL) {}
    void input() { getDigitalValue(); }
    void output() {}
    void mode(int pull) { setPull(pull == PullNone ? PullMode::None : pull == PullDown ? PullMode::Down : PullMode::Up); }
    int read() { return getDigitalValue(); }
    void write(int value) { setDigitalValue(value); }
    DigitalInOut &operator=(int value) { write(value); return *this; }
    operator int() { return getDigitalValue(); }
};

} // namespace codal

// mbed's "not connected" pin name.
const PinName NC = (PinName)-1;

// mbed's error(): the message goes to uBit.serial, then the extension stops with a RuntimeError (abort()).
inline void error(const char *format, ...) {
    va_list args;
    va_start(args, format);
    spcodal_serial_vprintf(format, args);
    va_end(args);
    abort();
}

// Missing in codal-core::Pin
#define PIN_CAPABILITY_STANDARD (codal::PinCapability)(0x4 | 0x2 | 0x1)

#endif // SPOTPEAR_MBED_COMPAT_H
