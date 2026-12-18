// SpotPear compatibility layer (spotpear_compat.h): members of CODAL's pin class, included inside it (NRF52Pin of the
// micro:bit's codal-nrf52 in the header bundle, the ESP32 runtime's Pin). Inline and non-virtual: the object's layout
// and vtable stay as the firmware has them.
// SPDX-License-Identifier: MIT

// mbed's pin modes (PinMode: PullNone, PullDown, PullUp) where CODAL takes a PullMode (uBit.io.P0.setPull(PullUp)).
// A template, so CODAL's own setPull(PullMode) is chosen for a PullMode; any other mode is up.
template <typename Mode> int setPull(Mode pull) {
    return setPull((int)pull == 0 ? PullMode::None : (int)pull == 1 ? PullMode::Down : PullMode::Up);
}
