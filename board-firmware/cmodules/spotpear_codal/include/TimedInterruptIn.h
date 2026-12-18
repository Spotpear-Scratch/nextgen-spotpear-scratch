// SpotPear ESP32 firmware: the DAL's TimedInterruptIn (microbit-dal, MIT, Copyright (c) 2016 Lancaster University),
// an mbed InterruptIn (mbed_compat.h) that keeps the time of the pin's last edge. The time is the edge's, taken in
// the pin's interrupt; it is known once MicroPython's thread has run the pin's listeners (the message bus).
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_TIMED_INTERRUPT_IN_H
#define SPOTPEAR_TIMED_INTERRUPT_IN_H

#include "mbed_compat.h"

namespace codal {

class TimedInterruptIn : public InterruptIn {
    uint64_t timestamp = 0;
    int source;

    static void stamp(void *handler, void *arg, int source, int value, uint64_t time) {
        (void)handler;
        (void)source;
        (void)value;
        ((TimedInterruptIn *)arg)->timestamp = time;
    }

  public:
    TimedInterruptIn(PinName name) : InterruptIn(name), source(DEVICE_ID_IO_P0 + name) {
        spcodal_listen(source, MICROBIT_PIN_EVT_RISE, stamp, this, this);
        spcodal_listen(source, MICROBIT_PIN_EVT_FALL, stamp, this, this);
    }
    ~TimedInterruptIn() {
        spcodal_ignore(source, MICROBIT_PIN_EVT_RISE, this);
        spcodal_ignore(source, MICROBIT_PIN_EVT_FALL, this);
    }
    TimedInterruptIn(const TimedInterruptIn &) = delete;
    TimedInterruptIn &operator=(const TimedInterruptIn &) = delete;

    void setTimestamp(uint64_t time) { timestamp = time; }
    uint64_t read_timestamp() { return timestamp; }
};

} // namespace codal

#endif // SPOTPEAR_TIMED_INTERRUPT_IN_H
