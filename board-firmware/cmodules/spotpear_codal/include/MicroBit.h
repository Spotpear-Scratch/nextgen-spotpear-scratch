// SpotPear ESP32 firmware: CODAL's micro:bit API, shaped for MakeCode extension modules on the ESP32 boards.
//
// The classes and methods have CODAL's names and signatures (codal-core, codal-microbit-v2) so that an extension's
// C++ compiles unchanged; their bodies are inline and call the firmware's C interface (spotpear_codal.h). The object
// layouts are not CODAL's: modules are compiled for this firmware with these headers. What an ESP32 board does not
// have (the LED matrix, the motion sensor, the radio, Bluetooth, the buttons) still compiles and raises
// "... is not on this board" when used.
//
// Copyright (c) 2017 Lancaster University for the API it reproduces (MIT); the rest SPDX-License-Identifier: MIT.
#ifndef SPOTPEAR_MICROBIT_H
#define SPOTPEAR_MICROBIT_H

#include <math.h>
#include <stdarg.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// CODAL's headers reach these through mbed and libstdc++; extensions use std::numeric_limits without including it.
#include <limits>

#include "MicroBitConfig.h"
#include "codal_constants.h"
#include "spotpear_codal.h"

#define CODAL_TIMESTAMP uint64_t

// codal-core CodalCompat.h
#ifndef PI
#define PI 3.14159265359
#endif
#undef min
#undef max
namespace codal {
inline int min(int a, int b) { return a < b ? a : b; }
inline int max(int a, int b) { return a > b ? a : b; }
}

#ifndef DMESG
#define DMESG(...) ((void)0)
#endif

// CODAL's target HAL (codal_target_hal.h): entries of the function table, so an extension may declare them itself.
extern "C" {
void target_panic(int statusCode);
void target_reset();
void target_wait_us(uint32_t us);
void target_wait(uint32_t milliseconds);
int target_random(int max);
void target_disable_irq();
void target_enable_irq();
}

// mbed's pin modes (MicroBitCompat.h).
typedef enum { PullNone = 0, PullDown = 1, PullUp = 3, PullDefault = PullUp } PinMode;
// CMSIS (nRF) names extensions use around timing-critical code.
static inline void __disable_irq() { spcodal_irq_off(); }
static inline void __enable_irq() { spcodal_irq_on(); }
static inline uint32_t __get_PRIMASK() { return spcodal_irq_is_off(); }
static inline void __set_PRIMASK(uint32_t off) { if (off) spcodal_irq_off(); else spcodal_irq_on(); }

namespace codal {

enum PinCapability : uint8_t {
    PIN_CAPABILITY_DIGITAL = 0x01,
    PIN_CAPABILITY_ANALOG = 0x02,
    PIN_CAPABILITY_AD = PIN_CAPABILITY_DIGITAL | PIN_CAPABILITY_ANALOG,
    PIN_CAPABILITY_ALL = PIN_CAPABILITY_DIGITAL | PIN_CAPABILITY_ANALOG
};

typedef uint8_t PinNumber;

enum class PullMode : uint8_t { None = 0, Down, Up };

enum EventLaunchMode { CREATE_ONLY, CREATE_AND_FIRE };

enum SerialMode { ASYNC, SYNC_SPINWAIT, SYNC_SLEEP };

static inline CODAL_TIMESTAMP system_timer_current_time() { return spcodal_time_us() / 1000; }
static inline CODAL_TIMESTAMP system_timer_current_time_us() { return spcodal_time_us(); }
static inline int system_timer_wait_us(uint32_t period) { spcodal_wait_us(period); return DEVICE_OK; }
static inline int system_timer_wait_ms(uint32_t period) { spcodal_sleep_ms(period); return DEVICE_OK; }
// CODAL's busy loop (subs/bne) takes about 6 of the micro:bit V2's 64 MHz cycles per iteration: 10.7 per microsecond,
// as extensions that time protocols with it calibrated (dstemp's 1-wire: 10 * 500 * us / 470). Here the same time,
// rounded up to whole microseconds, so the shortest wait is 1 us.
static inline int system_timer_wait_cycles(uint32_t cycles) {
    spcodal_wait_us((uint32_t)(((uint64_t)cycles * 3 + 31) / 32));
    return DEVICE_OK;
}
static inline int system_timer_calibrate_cycles() { return DEVICE_OK; }
static inline int system_timer_event_every_us(CODAL_TIMESTAMP period, uint16_t id, uint16_t value, uint32_t flags = 0) {
    (void)flags;
    return spcodal_timer_event(id, value, period, 1);
}
static inline int system_timer_event_after_us(CODAL_TIMESTAMP period, uint16_t id, uint16_t value, uint32_t flags = 0) {
    (void)flags;
    return spcodal_timer_event(id, value, period, 0);
}
static inline int system_timer_event_every(CODAL_TIMESTAMP period, uint16_t id, uint16_t value, uint32_t flags = 0) {
    return system_timer_event_every_us(period * 1000, id, value, flags);
}
static inline int system_timer_event_after(CODAL_TIMESTAMP period, uint16_t id, uint16_t value, uint32_t flags = 0) {
    return system_timer_event_after_us(period * 1000, id, value, flags);
}
static inline int system_timer_cancel_event(uint16_t id, uint16_t value) { return spcodal_timer_cancel(id, value); }
static inline void fiber_sleep(unsigned long t) { spcodal_sleep_ms(t); }
static inline void schedule() { spcodal_sleep_ms(0); }
static inline void release_fiber() {}
static inline void release_fiber(void *) {}
static inline int fiber_scheduler_running() { return 1; }

struct Fiber;
static inline Fiber *create_fiber(void (*entry_fn)(void), void (*completion_fn)(void) = NULL) {
    (void)completion_fn;
    spcodal_create_fiber((void (*)(void *))entry_fn, NULL, 0);
    return NULL;
}
static inline Fiber *create_fiber(void (*entry_fn)(void *), void *param, void (*completion_fn)(void *) = NULL) {
    (void)completion_fn;
    spcodal_create_fiber(entry_fn, param, 1);
    return NULL;
}
template <typename T>
static inline int invoke(void (*entry_fn)(T *), T *param) {
    spcodal_create_fiber((void (*)(void *))entry_fn, (void *)param, 1);
    return DEVICE_OK;
}
static inline int invoke(void (*entry_fn)(void)) {
    spcodal_create_fiber((void (*)(void *))entry_fn, NULL, 0);
    return DEVICE_OK;
}

class Event {
  public:
    uint16_t source;
    uint16_t value;
    CODAL_TIMESTAMP timestamp;

    Event(uint16_t source, uint16_t value, EventLaunchMode mode = CREATE_AND_FIRE)
        : source(source), value(value), timestamp(spcodal_time_us()) {
        if (mode == CREATE_AND_FIRE)
            fire();
    }
    Event(uint16_t source, uint16_t value, CODAL_TIMESTAMP currentTimeUs, EventLaunchMode mode = CREATE_AND_FIRE)
        : source(source), value(value), timestamp(currentTimeUs) {
        if (mode == CREATE_AND_FIRE)
            fire();
    }
    Event() : source(0), value(0), timestamp(spcodal_time_us()) {}
    void fire() { spcodal_event_fire(source, value); }
};

// The listeners' calls (spcodal_call_t): the module's own code builds the Event.
static inline void spcodal_call_plain(void *handler, void *arg, int source, int value, uint64_t timestamp) {
    (void)arg;
    ((void (*)(Event))handler)(Event(source, value, timestamp, CREATE_ONLY));
}
static inline void spcodal_call_with_arg(void *handler, void *arg, int source, int value, uint64_t timestamp) {
    ((void (*)(Event, void *))handler)(Event(source, value, timestamp, CREATE_ONLY), arg);
}

// A listener that is a member function: kept for good (CODAL frees it with ignore()).
template <typename T>
struct MemberListener {
    T *object;
    void (T::*method)(Event);
    static void call(void *handler, void *self, int source, int value, uint64_t timestamp) {
        (void)handler;
        MemberListener *l = (MemberListener *)self;
        (l->object->*l->method)(Event(source, value, timestamp, CREATE_ONLY));
    }
};

class EventModel {
  public:
    int listen(uint16_t id, uint16_t value, void (*handler)(Event), uint16_t flags = EVENT_LISTENER_DEFAULT_FLAGS) {
        (void)flags;
        return spcodal_listen(id, value, spcodal_call_plain, (void *)handler, NULL);
    }
    int listen(uint16_t id, uint16_t value, void (*handler)(Event, void *), void *arg,
               uint16_t flags = EVENT_LISTENER_DEFAULT_FLAGS) {
        (void)flags;
        return spcodal_listen(id, value, spcodal_call_with_arg, (void *)handler, arg);
    }
    template <typename T>
    int listen(uint16_t id, uint16_t value, T *object, void (T::*handler)(Event),
               uint16_t flags = EVENT_LISTENER_DEFAULT_FLAGS) {
        (void)flags;
        MemberListener<T> *l = new MemberListener<T>;
        l->object = object;
        l->method = handler;
        return spcodal_listen(id, value, &MemberListener<T>::call, (void *)&MemberListener<T>::call, l);
    }
    int ignore(uint16_t id, uint16_t value, void (*handler)(Event)) {
        return spcodal_ignore(id, value, (void *)handler);
    }
    int ignore(uint16_t id, uint16_t value, void (*handler)(Event, void *)) {
        return spcodal_ignore(id, value, (void *)handler);
    }
    template <typename T>
    int ignore(uint16_t id, uint16_t value, T *object, void (T::*handler)(Event)) {
        (void)id; (void)value; (void)object; (void)handler;
        return DEVICE_NOT_SUPPORTED;
    }
    int send(Event e) { e.fire(); return DEVICE_OK; }
};
typedef EventModel MessageBus;

static inline int fiber_wait_for_event(uint16_t id, uint16_t value) {
    (void)id; (void)value;
    spcodal_unsupported("fiber_wait_for_event");
    return DEVICE_NOT_SUPPORTED;
}

class Pin {
  public:
    uint16_t id;
    PinNumber name;
    PinCapability capability;
    PullMode pullMode;

    Pin() : id(0), name(0), capability(PIN_CAPABILITY_DIGITAL), pullMode(PullMode::Down) {}
    Pin(int id, PinNumber name, PinCapability capability)
        : id(id), name(name), capability(capability), pullMode(PullMode::Down) {}
    // The micro:bit pin number this pin stands for (MICROBIT_PIN_Pn is n); id is the source of its events.
    int number() const { return name; }

    int setDigitalValue(int value) { return spcodal_pin_set_digital(number(), value); }
    int getDigitalValue() { return spcodal_pin_get_digital(number()); }
    int getDigitalValue(PullMode pull) { setPull(pull); return getDigitalValue(); }
    int setAnalogValue(int value) { return spcodal_pin_set_analog(number(), value); }
    int getAnalogValue() { return spcodal_pin_get_analog(number()); }
    int setServoValue(int value, int range = DEVICE_PIN_DEFAULT_SERVO_RANGE,
                      int center = DEVICE_PIN_DEFAULT_SERVO_CENTER) {
        return spcodal_pin_set_servo(number(), value, range, center);
    }
    int setServoPulseUs(uint32_t pulseWidth) { return spcodal_pin_set_servo_pulse_us(number(), pulseWidth); }
    int setAnalogPeriod(int period) { return spcodal_pin_set_analog_period_us(number(), period * 1000); }
    int setAnalogPeriodUs(uint32_t period) { return spcodal_pin_set_analog_period_us(number(), period); }
    uint32_t getAnalogPeriodUs() { return spcodal_pin_get_analog_period_us(number()); }
    int getAnalogPeriod() { return getAnalogPeriodUs() / 1000; }
    int setPull(PullMode pull) {
        pullMode = pull;
        return spcodal_pin_set_pull(number(), pull == PullMode::Up ? 2 : pull == PullMode::Down ? 1 : 0);
    }
    int setPull(PinMode pull) {
        return setPull(pull == PullNone ? PullMode::None : pull == PullDown ? PullMode::Down : PullMode::Up);
    }
    int eventOn(int eventType) { return spcodal_pin_event_on(number(), eventType, id); }
    int isDigital() { return 1; }
    int isAnalog() { return 0; }
    int isInput() { return 1; }
    int isOutput() { return 0; }
    int isTouched() { spcodal_unsupported("touch pins"); return 0; }
    int setHighDrive(bool value) { (void)value; return DEVICE_OK; }
    int getPulseUs(int timeout) {
        int start = getDigitalValue();
        uint64_t t0 = spcodal_time_us();
        while (getDigitalValue() == start)
            if ((int)(spcodal_time_us() - t0) > timeout)
                return DEVICE_CANCELLED;
        uint64_t t1 = spcodal_time_us();
        while (getDigitalValue() != start)
            if ((int)(spcodal_time_us() - t1) > timeout)
                return DEVICE_CANCELLED;
        return (int)(spcodal_time_us() - t1);
    }
    int drainLow() { return setDigitalValue(0); }
    int drainHigh() { return setDigitalValue(1); }
    int disconnect() { return DEVICE_OK; }
};
typedef Pin NRF52Pin;
typedef Pin MicroBitPin;
typedef Pin DevicePin;

#define MICROBIT_PIN_P0 0
#define MICROBIT_PIN_P1 1
#define MICROBIT_PIN_P2 2
#define MICROBIT_PIN_P3 3
#define MICROBIT_PIN_P4 4
#define MICROBIT_PIN_P5 5
#define MICROBIT_PIN_P6 6
#define MICROBIT_PIN_P7 7
#define MICROBIT_PIN_P8 8
#define MICROBIT_PIN_P9 9
#define MICROBIT_PIN_P10 10
#define MICROBIT_PIN_P11 11
#define MICROBIT_PIN_P12 12
#define MICROBIT_PIN_P13 13
#define MICROBIT_PIN_P14 14
#define MICROBIT_PIN_P15 15
#define MICROBIT_PIN_P16 16
#define MICROBIT_PIN_P19 19
#define MICROBIT_PIN_P20 20

class MicroBitIO {
  public:
    Pin pin[0];
    Pin P0{DEVICE_ID_IO_P0 + 0, 0, PIN_CAPABILITY_ALL};
    Pin P1{DEVICE_ID_IO_P0 + 1, 1, PIN_CAPABILITY_ALL};
    Pin P2{DEVICE_ID_IO_P0 + 2, 2, PIN_CAPABILITY_ALL};
    Pin P3{DEVICE_ID_IO_P0 + 3, 3, PIN_CAPABILITY_ALL};
    Pin P4{DEVICE_ID_IO_P0 + 4, 4, PIN_CAPABILITY_ALL};
    Pin P5{DEVICE_ID_IO_P0 + 5, 5, PIN_CAPABILITY_ALL};
    Pin P6{DEVICE_ID_IO_P0 + 6, 6, PIN_CAPABILITY_ALL};
    Pin P7{DEVICE_ID_IO_P0 + 7, 7, PIN_CAPABILITY_ALL};
    Pin P8{DEVICE_ID_IO_P0 + 8, 8, PIN_CAPABILITY_ALL};
    Pin P9{DEVICE_ID_IO_P0 + 9, 9, PIN_CAPABILITY_ALL};
    Pin P10{DEVICE_ID_IO_P0 + 10, 10, PIN_CAPABILITY_ALL};
    Pin P11{DEVICE_ID_IO_P0 + 11, 11, PIN_CAPABILITY_ALL};
    Pin P12{DEVICE_ID_IO_P0 + 12, 12, PIN_CAPABILITY_ALL};
    Pin P13{DEVICE_ID_IO_P0 + 13, 13, PIN_CAPABILITY_ALL};
    Pin P14{DEVICE_ID_IO_P0 + 14, 14, PIN_CAPABILITY_ALL};
    Pin P15{DEVICE_ID_IO_P0 + 15, 15, PIN_CAPABILITY_ALL};
    Pin P16{DEVICE_ID_IO_P0 + 16, 16, PIN_CAPABILITY_ALL};
    Pin P17{DEVICE_ID_IO_P0 + 17, 17, PIN_CAPABILITY_ALL};
    Pin P18{DEVICE_ID_IO_P0 + 18, 18, PIN_CAPABILITY_ALL};
    Pin P19{DEVICE_ID_IO_P0 + 19, 19, PIN_CAPABILITY_ALL};
    Pin P20{DEVICE_ID_IO_P0 + 20, 20, PIN_CAPABILITY_ALL};
};

// The DAL's and mbed's byte-level I2C (start(), write(byte), read(ack), stop()) on the firmware's whole-transaction
// I2C: the bytes written after start() are kept here and sent as one write at stop(), or at a repeated start(). One
// such transaction is open at a time in a module, whatever I2C object it goes through. (A module's state lives here,
// not in the I2C object: uBit.i2c is the firmware's, and its layout is fixed by ABI 1.)
struct SpcodalI2CBytes {
    int address = -1; // the first byte after start(): the 8-bit address with the read bit
    int len = 0;
    uint8_t data[64];

    static SpcodalI2CBytes &get() {
        static SpcodalI2CBytes t;
        return t;
    }
    // Sends the bytes written so far; repeated keeps the bus for a repeated start.
    int flush(bool repeated) {
        int r = DEVICE_OK;
        if (address >= 0 && !(address & 1))
            r = spcodal_i2c_write(address, data, len, repeated);
        address = -1;
        len = 0;
        return r;
    }
};

class I2C {
  public:
    I2C() {}
    I2C(Pin &sda, Pin &scl) { redirect(sda, scl); }
    I2C(int sda, int scl) { spcodal_i2c_redirect(sda, scl); }
    int setFrequency(uint32_t frequency) { return spcodal_i2c_set_frequency(frequency); }
    int frequency(int hz) { return setFrequency(hz); }
    int redirect(Pin &sda, Pin &scl) { return spcodal_i2c_redirect(sda.number(), scl.number()); }
    int write(uint16_t address, const uint8_t *data, int len, bool repeated = false) {
        return spcodal_i2c_write(address, data, len, repeated);
    }
    int write(uint16_t address, const char *data, int len, bool repeated = false) {
        return spcodal_i2c_write(address, (const uint8_t *)data, len, repeated);
    }
    int write(int address, char value) { return spcodal_i2c_write(address, (const uint8_t *)&value, 1, false); }
    int read(uint16_t address, uint8_t *data, int len, bool repeated = false) {
        return spcodal_i2c_read(address, data, len, repeated);
    }
    int read(uint16_t address, char *data, int len, bool repeated = false) {
        return spcodal_i2c_read(address, (uint8_t *)data, len, repeated);
    }
    // DAL and mbed: a transaction byte by byte. write() returns 1 (acknowledged), read() the byte; a read() is a
    // transaction of its own, one byte long.
    void start() { SpcodalI2CBytes::get().flush(true); }
    void stop() { SpcodalI2CBytes::get().flush(false); }
    int write(int data) {
        SpcodalI2CBytes &t = SpcodalI2CBytes::get();
        if (t.address < 0) {
            t.address = data & 0xff;
        } else {
            if (t.len == (int)sizeof(t.data)) {
                int address = t.address;
                if (t.flush(true) != DEVICE_OK)
                    return 0;
                t.address = address;
            }
            t.data[t.len++] = (uint8_t)data;
        }
        return 1;
    }
    int read(int ack) {
        SpcodalI2CBytes &t = SpcodalI2CBytes::get();
        uint8_t value = 0;
        if (t.address >= 0 && (t.address & 1) && spcodal_i2c_read(t.address & ~1, &value, 1, ack != 0) != DEVICE_OK)
            return 0xff;
        return value;
    }
    // The DAL's one-byte readRegister: the byte, or an error code (negative).
    int readRegister(uint16_t address, uint8_t reg) {
        uint8_t value;
        int r = readRegister(address, reg, &value, 1);
        return r != DEVICE_OK ? r : value;
    }
    int writeRegister(uint16_t address, uint8_t reg, uint8_t value) {
        uint8_t data[2] = {reg, value};
        return write(address, data, 2);
    }
    int readRegister(uint16_t address, uint8_t reg, uint8_t *data, int length, bool repeated = true) {
        int r = write(address, &reg, 1, repeated);
        return r != DEVICE_OK ? r : read(address, data, length);
    }
};
typedef I2C NRF52I2C;
typedef I2C MicroBitI2C;

class ManagedString;

class Serial {
  public:
    Serial() {}
    // A serial port on two pins (CODAL's NRF52Serial / MicroBitSerial): the board has one such UART, shared.
    Serial(Pin &tx, Pin &rx, uint8_t rxBufferSize = CODAL_SERIAL_DEFAULT_BUFFER_SIZE,
           uint8_t txBufferSize = CODAL_SERIAL_DEFAULT_BUFFER_SIZE, uint16_t id = 0) {
        (void)rxBufferSize; (void)txBufferSize; (void)id;
        redirect(tx, rx);
    }
    Serial(int tx, int rx, uint8_t rxBufferSize = CODAL_SERIAL_DEFAULT_BUFFER_SIZE,
           uint8_t txBufferSize = CODAL_SERIAL_DEFAULT_BUFFER_SIZE, uint16_t id = 0) {
        (void)rxBufferSize; (void)txBufferSize; (void)id;
        redirect(tx, rx);
    }
    int send(const uint8_t *buffer, int bufferLen, SerialMode mode = SYNC_SLEEP) {
        (void)mode;
        return spcodal_serial_write(buffer, bufferLen);
    }
    int send(const char *s, SerialMode mode = SYNC_SLEEP) { return send((const uint8_t *)s, strlen(s), mode); }
    inline int send(ManagedString s, SerialMode mode = SYNC_SLEEP);
    int sendChar(char c, SerialMode mode = SYNC_SLEEP) { return send((const uint8_t *)&c, 1, mode); }
    int putc(char c) { return sendChar(c); }
    int printf(const char *format, ...) {
        va_list args;
        va_start(args, format);
        int r = spcodal_serial_vprintf(format, args);
        va_end(args);
        return r;
    }
    int read(SerialMode mode = SYNC_SLEEP) {
        uint8_t c;
        int r = spcodal_serial_read(&c, 1, mode);
        return r == 1 ? c : r < 0 ? r : DEVICE_NO_DATA;
    }
    int read(uint8_t *buffer, int bufferLen, SerialMode mode = SYNC_SLEEP) {
        return spcodal_serial_read(buffer, bufferLen, mode);
    }
    inline ManagedString read(int size, SerialMode mode = SYNC_SLEEP);
    inline ManagedString readUntil(ManagedString delimeters, SerialMode mode = SYNC_SLEEP);
    int getChar(SerialMode mode = SYNC_SLEEP) { return read(mode); }
    int isReadable() { return spcodal_serial_readable(); }
    int rxBufferedSize() { return spcodal_serial_readable(); }
    int txBufferedSize() { return 0; }
    int setRxBufferSize(uint8_t size) { (void)size; return DEVICE_OK; }
    int setTxBufferSize(uint8_t size) { (void)size; return DEVICE_OK; }
    int getRxBufferSize() { return CODAL_SERIAL_DEFAULT_BUFFER_SIZE; }
    int getTxBufferSize() { return CODAL_SERIAL_DEFAULT_BUFFER_SIZE; }
    int clearRxBuffer() { uint8_t c; while (spcodal_serial_read(&c, 1, ASYNC) == 1) {} return DEVICE_OK; }
    int clearTxBuffer() { return DEVICE_OK; }
    int setBaud(int baudrate) { return spcodal_serial_baud(baudrate); }
    void baud(int baudrate) { spcodal_serial_baud(baudrate); }
    int redirect(Pin &tx, Pin &rx) { return spcodal_serial_redirect(tx.number(), rx.number()); }
    // USBTX and USBRX: back to the console.
    int redirect(int tx, int rx) { return spcodal_serial_redirect(tx, rx); }
    inline int eventOn(ManagedString delimeters, SerialMode mode = ASYNC);
    int eventAfter(int len, SerialMode mode = ASYNC) { (void)len; (void)mode; spcodal_unsupported("serial events"); return DEVICE_NOT_SUPPORTED; }
    int isWriteable() { return 1; }
    int txInUse() { return 0; }
    int rxInUse() { return 0; }
};
typedef Serial NRF52Serial;
typedef Serial MicroBitSerial;

// What the boards do not have: the methods compile and raise when called.
struct Missing {
    const char *what;
    int fail() const { spcodal_unsupported(what); return DEVICE_NOT_SUPPORTED; }
};

// Settings of what the boards do not have that an extension may set and read back without using it (a sensor's
// sample period, the display's rotation): kept in the module, since the objects in uBit are the firmware's and
// their layout is fixed by ABI 1. Each is a module's own, starting at CODAL's default.
template <int WHICH, int DEFAULT> struct KeptSetting {
    static int &value() {
        static int v = DEFAULT;
        return v;
    }
};

enum DisplayRotation {
    MATRIX_DISPLAY_ROTATION_0,
    MATRIX_DISPLAY_ROTATION_90,
    MATRIX_DISPLAY_ROTATION_180,
    MATRIX_DISPLAY_ROTATION_270
};

struct ImageData {
    uint16_t ptr;
    uint8_t width;
    uint8_t height;
    uint8_t data[0];
};

class Image {
  public:
    Image() {}
    Image(const int16_t x, const int16_t y) { (void)x; (void)y; }
    Image(const char *s) { (void)s; }
    Image(const int16_t x, const int16_t y, const uint8_t *bitmap) { (void)x; (void)y; (void)bitmap; }
    Image(ImageData *p) { (void)p; }
    int setPixelValue(int16_t x, int16_t y, uint8_t value) { (void)x; (void)y; (void)value; return Missing{"the LED matrix"}.fail(); }
    int getPixelValue(int16_t x, int16_t y) { (void)x; (void)y; return Missing{"the LED matrix"}.fail(); }
    void clear() { Missing{"the LED matrix"}.fail(); }
    int getWidth() const { return 5; }
    int getHeight() const { return 5; }
    uint8_t *getBitmap() { Missing{"the LED matrix"}.fail(); return NULL; }
    ImageData *leakData() { Missing{"the LED matrix"}.fail(); return NULL; }
};
typedef Image MicroBitImage;

class MicroBitDisplay {
    Missing missing{"the LED matrix"};

  public:
    Image image;
    int scroll(ManagedString s, int delay = 120);
    int scroll(int n, int delay = 120) { (void)n; (void)delay; return missing.fail(); }
    int scrollAsync(ManagedString s, int delay = 120);
    int print(ManagedString s, int delay = 400);
    int print(char c, int delay = 0) { (void)c; (void)delay; return missing.fail(); }
    int print(Image i, int x = 0, int y = 0, int alpha = 0, int delay = 0) { (void)i; (void)x; (void)y; (void)alpha; (void)delay; return missing.fail(); }
    int printAsync(ManagedString s, int delay = 400);
    void clear() { missing.fail(); }
    int setBrightness(int b) { (void)b; return missing.fail(); }
    int getBrightness() { return missing.fail(); }
    void enable() { missing.fail(); }
    void disable() { missing.fail(); }
    int readLightLevel() { return missing.fail(); }
    void stopAnimation() { missing.fail(); }
    // Kept for getRotation(); nothing is drawn.
    void rotateTo(DisplayRotation position) { KeptSetting<0, MATRIX_DISPLAY_ROTATION_0>::value() = position; }
    DisplayRotation getRotation() { return (DisplayRotation)KeptSetting<0, MATRIX_DISPLAY_ROTATION_0>::value(); }
    int animate(Image image, int delay, int stride, int startingPosition = 0, int autoClear = 0) {
        (void)image; (void)delay; (void)stride; (void)startingPosition; (void)autoClear;
        return missing.fail();
    }
};

enum ButtonEventConfiguration { DEVICE_BUTTON_SIMPLE_EVENTS, DEVICE_BUTTON_ALL_EVENTS };
enum ButtonPolarity { ACTIVE_LOW = 0, ACTIVE_HIGH = 1 };

class MicroBitButton {
    Missing missing{"the micro:bit's buttons"};

  public:
    MicroBitButton() {}
    // A button on a pin: not in this runtime yet (raises when made).
    MicroBitButton(int pin, uint16_t id, ButtonEventConfiguration config = DEVICE_BUTTON_ALL_EVENTS,
                   PullMode mode = PullMode::Down) {
        (void)pin; (void)id; (void)config; (void)mode;
        Missing{"buttons on pins (MicroBitButton)"}.fail();
    }
    MicroBitButton(int pin, uint16_t id, ButtonEventConfiguration config, PinMode mode) {
        (void)pin; (void)id; (void)config; (void)mode;
        Missing{"buttons on pins (MicroBitButton)"}.fail();
    }
    int isPressed() { return missing.fail(); }
    int wasPressed() { return missing.fail(); }
    void enable() { missing.fail(); }
    void disable() { missing.fail(); }
    int setEventConfiguration(int config) { (void)config; return missing.fail(); }
};

class MicroBitAccelerometer {
    Missing missing{"the motion sensor"};

  public:
    int getX() { return missing.fail(); }
    int getY() { return missing.fail(); }
    int getZ() { return missing.fail(); }
    int getPitch() { return missing.fail(); }
    int getRoll() { return missing.fail(); }
    int getStrength() { return missing.fail(); }
    int getGesture() { return missing.fail(); }
    // The sample period in ms: kept for getPeriod() (CODAL's default 20 ms).
    int setPeriod(int period) { KeptSetting<1, 20>::value() = period; return DEVICE_OK; }
    int getPeriod() { return KeptSetting<1, 20>::value(); }
    int setRange(int range) { (void)range; return missing.fail(); }
};

class MicroBitCompass {
    Missing missing{"the compass"};

  public:
    int heading() { return missing.fail(); }
    int getX() { return missing.fail(); }
    int getY() { return missing.fail(); }
    int getZ() { return missing.fail(); }
    int getFieldStrength() { return missing.fail(); }
    int calibrate() { return missing.fail(); }
    int isCalibrated() { return missing.fail(); }
    // The sample period in ms: kept for getPeriod() (CODAL's default 20 ms).
    int setPeriod(int period) { KeptSetting<2, 20>::value() = period; return DEVICE_OK; }
    int getPeriod() { return KeptSetting<2, 20>::value(); }
};

class MicroBitThermometer {
  public:
    int getTemperature() { return Missing{"the thermometer"}.fail(); }
};

class MicroBitRadio {
  public:
    int enable() { return Missing{"the micro:bit radio"}.fail(); }
    int disable() { return Missing{"the micro:bit radio"}.fail(); }
    int setGroup(uint8_t group) { (void)group; return Missing{"the micro:bit radio"}.fail(); }
    int setTransmitPower(int power) { (void)power; return Missing{"the micro:bit radio"}.fail(); }
    int setFrequencyBand(int band) { (void)band; return Missing{"the micro:bit radio"}.fail(); }
};

// CODAL's data logger (codal-microbit-v2 MicroBitLog), on two files of the board's filesystem: MicroBitLog.h.
enum DataFormat { HTMLHeader, HTML, CSV };
enum class TimeStampFormat { None = 0, Milliseconds = 1, Seconds = 10, Minutes = 600, Hours = 36000, Days = 864000 };

class MicroBitLog {
  public:
    int beginRow();
    int endRow();
    int logData(const char *key, const char *value);
    int logData(ManagedString key, ManagedString value);
    int logString(const char *s);
    int logString(ManagedString s);
    void setTimeStamp(TimeStampFormat format);
    void setVisibility(bool visible) { (void)visible; }
    void setSerialMirroring(bool enable);
    int clear(bool fullErase = false);
    bool isFull();
    void invalidate() { clear(); }
    int getDataLength(DataFormat format);
    int readData(void *data, uint32_t index, uint32_t len, DataFormat format, uint32_t length);
    int getNumberOfRows(uint32_t fromRowIndex = 0);
    ManagedString getRow(int rowIndex);
    ManagedString getRows(uint32_t fromRowIndex, int nRows);
};

// CODAL's key-value storage (codal-microbit-v2 MicroBitStorage), on a file of the board's filesystem:
// MicroBitStorage.h.
#define MICROBIT_STORAGE_KEY_SIZE 16
#define MICROBIT_STORAGE_VALUE_SIZE 32
#define MICROBIT_STORAGE_MAX_PAIRS 21

struct KeyValuePair {
    uint8_t key[MICROBIT_STORAGE_KEY_SIZE];
    uint8_t value[MICROBIT_STORAGE_VALUE_SIZE];
};

class MicroBitStorage {
  public:
    int put(const char *key, uint8_t *data, int dataSize);
    int put(ManagedString key, uint8_t *data, int dataSize);
    // A copy, made with new (the caller deletes it), or NULL.
    KeyValuePair *get(const char *key);
    KeyValuePair *get(ManagedString key);
    int remove(const char *key);
    int remove(ManagedString key);
    int size();
};

class MicroBit {
  public:
    MessageBus messageBus;
    MicroBitIO io;
    MicroBitI2C i2c;
    MicroBitSerial serial;
    MicroBitDisplay display;
    MicroBitButton buttonA;
    MicroBitButton buttonB;
    MicroBitButton buttonAB;
    MicroBitAccelerometer accelerometer;
    MicroBitCompass compass;
    MicroBitThermometer thermometer;
    MicroBitRadio radio;
    // Last: no state of their own, so the firmware's uBit keeps its layout for the members above.
    MicroBitLog log;
    MicroBitStorage storage;

    void sleep(uint32_t milliseconds) { spcodal_sleep_ms(milliseconds); }
    CODAL_TIMESTAMP systemTime() { return system_timer_current_time(); }
    int random(int max) { return spcodal_random(max); }
    void seedRandom() {}
    void seedRandom(uint32_t seed) { (void)seed; }
    void reset() { target_reset(); }
    void panic(int statusCode = 0) { target_panic(statusCode); }
    int init() { return DEVICE_OK; }
};

} // namespace codal

using namespace codal;

// The board as a micro:bit: the firmware's (pxt_esp.cpp), which pxt.h declares too; for the files that include
// MicroBit.h without pxt.h.
namespace pxt {
extern codal::MicroBit uBit;
}
using namespace pxt;

typedef codal::Event MicroBitEvent;

// mbed's Stream (Adafruit's GFX library derives from it): putc/getc/printf over _putc/_getc.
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
typedef codal::SerialMode MicroBitSerialMode;
typedef codal::EventLaunchMode MicroBitEventLaunchMode;
typedef codal::Image MicroBitImage;

// mbed's and the nRF's pin names: on these boards the micro:bit pin number (MICROBIT_PIN_Pn is n).
typedef int PinName;
#define I2C_SDA0 MICROBIT_PIN_P20
#define I2C_SCL0 MICROBIT_PIN_P19
#define MICROBIT_PIN_SDA MICROBIT_PIN_P20
#define MICROBIT_PIN_SCL MICROBIT_PIN_P19
#define MICROBIT_PIN_BUTTON_A MICROBIT_PIN_P5
#define MICROBIT_PIN_BUTTON_B MICROBIT_PIN_P11
// The console (uBit.serial's pins on the micro:bit, the USB serial here).
#define USBTX (-1)
#define USBRX (-1)
#define MICROBIT_PIN_UART_TX USBTX
#define MICROBIT_PIN_UART_RX USBRX

static inline int microbit_random(int max) { return spcodal_random(max); }
static inline void wait_us(uint32_t us) { spcodal_wait_us(us); }
static inline void wait_ms(uint32_t ms) { spcodal_sleep_ms(ms); }
static inline void wait(float s) { spcodal_sleep_ms((uint32_t)(s * 1000)); }

#include "ManagedString.h"

namespace codal {
inline int Serial::send(ManagedString s, SerialMode mode) { return send((const uint8_t *)s.toCharArray(), s.length(), mode); }
inline ManagedString Serial::read(int size, SerialMode mode) {
    char *buf = (char *)malloc(size + 1);
    int n = buf ? read((uint8_t *)buf, size, mode) : 0;
    ManagedString s(buf ? buf : "", n > 0 ? n : 0);
    free(buf);
    return s;
}
inline ManagedString Serial::readUntil(ManagedString delimeters, SerialMode mode) {
    ManagedString s;
    for (;;) {
        int c = read(mode);
        if (c < 0)
            break;
        bool stop = false;
        for (int i = 0; i < delimeters.length(); i++)
            stop |= delimeters.charAt(i) == c;
        if (stop)
            break;
        s = s + ManagedString((char)c);
    }
    return s;
}
inline int Serial::eventOn(ManagedString delimeters, SerialMode mode) {
    (void)delimeters; (void)mode;
    spcodal_unsupported("serial events");
    return DEVICE_NOT_SUPPORTED;
}
inline int MicroBitDisplay::scroll(ManagedString s, int delay) { (void)s; (void)delay; return missing.fail(); }
inline int MicroBitDisplay::scrollAsync(ManagedString s, int delay) { (void)s; (void)delay; return missing.fail(); }
inline int MicroBitDisplay::print(ManagedString s, int delay) { (void)s; (void)delay; return missing.fail(); }
inline int MicroBitDisplay::printAsync(ManagedString s, int delay) { (void)s; (void)delay; return missing.fail(); }

// CODAL's CodalComponent and the DAL's MicroBitComponent: an object the scheduler calls back. Here every component
// a module adds is called from one timer event of that module, every SYSTEM_TICK_PERIOD_US (CODAL's 6 ms system
// tick), in MicroPython's thread: periodicCallback() for those added with system_timer_add_component, idleCallback()
// for those added with fiber_add_idle_component (CODAL calls it when the fibers are idle). The default
// periodicCallback() and idleCallback() call the DAL's systemTick() and idleTick(), so DAL components tick too.
#ifndef SYSTEM_TICK_PERIOD_US
#define SYSTEM_TICK_PERIOD_US 6000
#endif
class CodalComponent;
struct SpcodalComponents {
    enum { MAX = 16 };
    CodalComponent *list[MAX];
    int count;

    static SpcodalComponents &get() {
        static SpcodalComponents c;
        return c;
    }
    // The module's own event value, so modules do not share (and cancel) each other's timer.
    uint16_t value() const {
        uint16_t v = (uint16_t)((uintptr_t)this >> 2);
        return v ? v : 1;
    }
    static inline void tick(Event e, void *self);
    inline int add(CodalComponent *c, uint16_t flag);
    inline int remove(CodalComponent *c, uint16_t flag);
};

class CodalComponent {
  public:
    uint16_t id;
    uint16_t status;

    CodalComponent() : id(0), status(0) {}
    CodalComponent(uint16_t id, uint16_t status) : id(id), status(status) {}
    virtual ~CodalComponent() {
        SpcodalComponents::get().remove(this, DEVICE_COMPONENT_STATUS_SYSTEM_TICK | DEVICE_COMPONENT_STATUS_IDLE_TICK);
    }
    virtual int init() { return DEVICE_OK; }
    virtual void periodicCallback() { systemTick(); }
    virtual void idleCallback() { idleTick(); }
    // The DAL's names.
    virtual void systemTick() {}
    virtual void idleTick() {}
    virtual int setSleep(bool doSleep) { (void)doSleep; return DEVICE_OK; }
};
typedef CodalComponent MicroBitComponent;

inline int SpcodalComponents::add(CodalComponent *c, uint16_t flag) {
    int free = -1;
    for (int i = 0; i < count; i++) {
        if (list[i] == c) {
            c->status |= flag;
            return DEVICE_OK;
        }
        if (!list[i])
            free = i;
    }
    if (free < 0) {
        if (count == MAX)
            return DEVICE_NO_RESOURCES;
        free = count++;
    }
    if (free == 0 && count == 1) {
        EventModel().listen(SPCODAL_ID_COMPONENT_TICK, value(), &SpcodalComponents::tick, this);
        spcodal_timer_event(SPCODAL_ID_COMPONENT_TICK, value(), SYSTEM_TICK_PERIOD_US, 1);
    }
    list[free] = c;
    c->status |= flag;
    return DEVICE_OK;
}
inline int SpcodalComponents::remove(CodalComponent *c, uint16_t flag) {
    int live = 0;
    for (int i = 0; i < count; i++) {
        if (list[i] == c) {
            c->status &= ~flag;
            if (!(c->status & (DEVICE_COMPONENT_STATUS_SYSTEM_TICK | DEVICE_COMPONENT_STATUS_IDLE_TICK)))
                list[i] = NULL;
        }
        live += list[i] != NULL;
    }
    if (count && !live) {
        count = 0;
        spcodal_timer_cancel(SPCODAL_ID_COMPONENT_TICK, value());
        EventModel().ignore(SPCODAL_ID_COMPONENT_TICK, value(), &SpcodalComponents::tick);
    }
    return DEVICE_OK;
}
inline void SpcodalComponents::tick(Event e, void *self) {
    (void)e;
    SpcodalComponents *s = (SpcodalComponents *)self;
    for (int i = 0; i < s->count; i++) {
        CodalComponent *c = s->list[i];
        if (c && (c->status & DEVICE_COMPONENT_STATUS_SYSTEM_TICK))
            c->periodicCallback();
        c = s->list[i];
        if (c && (c->status & DEVICE_COMPONENT_STATUS_IDLE_TICK))
            c->idleCallback();
    }
}

inline int system_timer_add_component(CodalComponent *c) {
    return SpcodalComponents::get().add(c, DEVICE_COMPONENT_STATUS_SYSTEM_TICK);
}
inline int system_timer_remove_component(CodalComponent *c) {
    return SpcodalComponents::get().remove(c, DEVICE_COMPONENT_STATUS_SYSTEM_TICK);
}
inline int fiber_add_idle_component(CodalComponent *c) {
    return SpcodalComponents::get().add(c, DEVICE_COMPONENT_STATUS_IDLE_TICK);
}
inline int fiber_remove_idle_component(CodalComponent *c) {
    return SpcodalComponents::get().remove(c, DEVICE_COMPONENT_STATUS_IDLE_TICK);
}
} // namespace codal

// mbed's classes, as the DAL's MicroBit.h reached them (V1 extensions use DigitalOut or AnalogIn with pxt.h alone).
#include "mbed_compat.h"
// CODAL's SPI (MakeCode's pins::allocSPI() returns one), data logger and storage.
#include "NRF52SPI.h"
#include "MicroBitLog.h"
#include "MicroBitStorage.h"

// MakeCode's pins::digitalWritePin as C++ extensions declare it for themselves (an int for the DigitalPin): a pin id
// (MICROBIT_ID_IO_P0 + n) or a pin number.
namespace pins {
inline void digitalWritePin(int name, int value) {
    spcodal_pin_set_digital(name, value);
}
} // namespace pins
// CODAL's 5x5 font, which pxt.h reaches on the micro:bit.
#include "BitmapFont.h"

#endif // SPOTPEAR_MICROBIT_H
