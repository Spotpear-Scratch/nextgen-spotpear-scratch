// SpotPear compatibility layer: a member of CODAL's PacketBuffer, included inside it (the micro:bit's codal-microbit-v2
// PacketBuffer in the header bundle, the ESP32 back end's PacketBuffer.h): the received signal strength in dBm, which
// CODAL's setRSSI(uint8_t) cannot hold. Inline and non-virtual: the object's layout stays CODAL's.
// SPDX-License-Identifier: MIT
void spcompatSetRSSI(int rssi) { ptr->rssi = rssi; }
