// SpotPear compatibility layer, the micro:bit: members of CODAL's NRF52Serial (uBit.serial) in the header bundle
// (codal-hooks.txt). redirect() with pin numbers, as the ESP32 runtime's Serial has it; spotpear_compat_port.h defines
// it, once uBit is declared. Non-virtual: the object's layout and vtable stay CODAL's.
// SPDX-License-Identifier: MIT
using codal::Serial::redirect;
int redirect(int tx, int rx);
