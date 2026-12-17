// SpotPear ESP32 firmware: MakeCode's platform.h for the CODAL-shaped runtime (pxt-microbit's includes nrf.h).
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_PXT_PLATFORM_H
#define SPOTPEAR_PXT_PLATFORM_H

#include "spotpear_codal.h"

#define PXT_MICROBIT_TAGGED_INT 1
#define PXT_POWI 1
// No code of a module runs in an interrupt: events are queued (spotpear_codal.h).
#define PXT_IN_ISR() (0)

#endif
