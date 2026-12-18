// SpotPear ESP32 firmware: MakeCode's platform.h for the CODAL-shaped runtime.
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_PXT_PLATFORM_H
#define SPOTPEAR_PXT_PLATFORM_H

#include "spotpear_codal.h"

#define PXT_MICROBIT_TAGGED_INT 1
#define PXT_POWI 1
// No code of a module runs in an interrupt: events are queued (spotpear_codal.h).
#define PXT_IN_ISR() (0)

// pxt-microbit's platform.h includes nrf.h, so pxt.h reaches the nRF registers: so does a header bundle (make-esp.ts
// writes its spotpear_soc.h). The firmware's own build has no nRF register layer.
#if __has_include("spotpear_soc.h")
#include "nrf.h"
#endif

#endif
