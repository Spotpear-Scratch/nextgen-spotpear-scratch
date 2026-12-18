// SpotPear compatibility layer, the micro:bit: the DAL's TimedInterruptIn (microbit-dal, MIT, Copyright (c) 2016
// Lancaster University), CODAL's mbed InterruptIn that keeps the time of the pin's last edge, as the ESP32 runtime's
// TimedInterruptIn.h. The time is the edge event's (taken in the pin's interrupt); like CODAL's InterruptIn, every
// InterruptIn's edges come from one event source.
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_TIMED_INTERRUPT_IN_H
#define SPOTPEAR_TIMED_INTERRUPT_IN_H

#include "spotpear_compat.h"

class TimedInterruptIn : public InterruptIn {
    uint64_t timestamp = 0;

    static void stamp(MicroBitEvent e, void *self) { ((TimedInterruptIn *)self)->timestamp = e.timestamp; }

  public:
    TimedInterruptIn(PinName name) : InterruptIn(name) {
        uBit.messageBus.listen(MICROBIT_ID_MBED_INTERRUPT_IN, MICROBIT_PIN_EVT_RISE, stamp, this,
                               MESSAGE_BUS_LISTENER_IMMEDIATE);
        uBit.messageBus.listen(MICROBIT_ID_MBED_INTERRUPT_IN, MICROBIT_PIN_EVT_FALL, stamp, this,
                               MESSAGE_BUS_LISTENER_IMMEDIATE);
    }
    ~TimedInterruptIn() {
        uBit.messageBus.ignore(MICROBIT_ID_MBED_INTERRUPT_IN, MICROBIT_PIN_EVT_RISE, stamp);
        uBit.messageBus.ignore(MICROBIT_ID_MBED_INTERRUPT_IN, MICROBIT_PIN_EVT_FALL, stamp);
    }
    TimedInterruptIn(const TimedInterruptIn &) = delete;
    TimedInterruptIn &operator=(const TimedInterruptIn &) = delete;

    void setTimestamp(uint64_t time) { timestamp = time; }
    uint64_t read_timestamp() { return timestamp; }
};

#endif // SPOTPEAR_TIMED_INTERRUPT_IN_H
