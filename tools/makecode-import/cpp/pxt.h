// pxt.h for MakeCode extension C++ built as a MicroPython native module (proof of concept).
//
// MakeCode's own pxt.h (microsoft/pxt-microbit libs/core/pxt.h) pulls in the micro:bit
// runtime (CODAL) and MakeCode's runtime types. Extension C++ is compiled against the real
// CODAL headers of our micro:bit firmware, and every CODAL symbol it uses is resolved to the
// firmware's own copy at link time (mpy_ld --externs), so `uBit` here is the firmware's
// `MicroBit uBit;` (micropython-microbit-v2 src/codal_app/main.cpp).
//
// MakeCode's runtime types (Buffer, String, Action, TNumber) are not provided yet: they
// are the "MakeCode helper layer" of README.MakeCode.md, section 5.3.
#pragma once

#include "MicroBit.h"

extern MicroBit uBit;
