// SpotPear compatibility layer (spotpear_compat.h): members of CODAL's serial port, included inside it (NRF52Serial of
// the micro:bit's codal-nrf52 in the header bundle, the ESP32 runtime's Serial). Inline and non-virtual.
// SPDX-License-Identifier: MIT

// The DAL's and mbed's baud(): CODAL's setBaud().
void baud(int baudrate) { setBaud(baudrate); }
