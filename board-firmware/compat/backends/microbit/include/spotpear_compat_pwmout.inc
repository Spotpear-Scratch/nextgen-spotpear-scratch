// SpotPear compatibility layer, the micro:bit: members of CODAL's mbed PwmOut (inc/compat/PwmOut.h) in the header
// bundle (codal-hooks.txt): mbed's period() in seconds and period_ms(), as the ESP32 runtime's PwmOut has them.
// SPDX-License-Identifier: MIT
void period(float s) { p.setAnalogPeriodUs((uint32_t)(s * 1000000.0f)); }
void period_ms(int ms) { p.setAnalogPeriod(ms); }
