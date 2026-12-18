// SpotPear compatibility layer for MakeCode extension C++: what both board families give an extension beyond the
// CODAL they run on, written once against CODAL's own API (README.MakeCode.md, "The shared compatibility layer").
//
// The families: the BBC micro:bit V2 runs the real CODAL (v0.2.43, under MicroPython); the SpotPear ESP32 boards run a
// CODAL-shaped runtime (board-firmware/cmodules/spotpear_codal). Old micro:bit V1 (DAL) and mbed code expects more than
// either has, and this folder is where that "more" lives:
//
//   board-firmware/compat/include/                 header-only, compiled into the extension's module on both
//                                                  families: this header and what it includes, the *.inc members
//                                                  CODAL's classes get (pin, I2C, serial), MicroBitRadio.h and
//                                                  MicroBitUARTService.h (the one declaration of CODAL's radio API and
//                                                  of its Bluetooth UART service) and V1 header names
//   board-firmware/compat/backends/<family>/       what needs that family's firmware: include/spotpear_compat_port.h
//                                                  (the few names the shared code takes from the family) and the
//                                                  firmware side of the shared APIs (the radio, Bluetooth)
//
// Each family's MicroBit.h reaches this header: the ESP32 runtime's includes it at its end, and on the micro:bit
// backends/microbit/include/MicroBit.h (and mbed.h) wrap CODAL's own. On the micro:bit the bundle's copies of CODAL's
// NRF52Pin, NRF52I2C and NRF52Serial get the *.inc members (make-headers.ts, backends/microbit/codal-hooks.txt);
// they add inline, non-virtual methods only, so the objects' layout and the firmware's code stay CODAL's.
//
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_COMPAT_H
#define SPOTPEAR_COMPAT_H

// The DAL's MicroBit.h reached <stdio.h> (sprintf, snprintf) through mbed; CODAL's does not.
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>

#include "MicroBit.h"
#include "spotpear_compat_port.h"
#include "spotpear_compat_mbed.h"
#include "spotpear_compat_radio.h"
#include "spotpear_compat_ble.h"

#endif // SPOTPEAR_COMPAT_H
