// SpotPear compatibility layer, the micro:bit: members of CODAL's mbed InterruptIn (inc/compat/InterruptIn.h) in the
// header bundle (codal-hooks.txt): mbed's read(), as the ESP32 runtime's InterruptIn has it.
// SPDX-License-Identifier: MIT
int read() { return p->getDigitalValue(); }
operator int() { return read(); }
