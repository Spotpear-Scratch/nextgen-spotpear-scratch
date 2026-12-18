// SpotPear compatibility layer: CODAL's radio API (MicroBitRadio.h) on both board families, written once over six
// firmware functions (spcompat_radio_*, entries of each family's function table) that each family's back end
// implements on the radio its MicroPython already drives:
//
//   micro:bit     backends/microbit/spotpear_radio.c: MicroPython's radio driver (drv_radio.c), the queue Python's
//                 `radio` module reads. Frames are CODAL's on the air (MakeCode programs on other micro:bits hear
//                 them), and Python's radio.send() strings are datagrams too.
//   ESP32 boards  backends/esp32/spotpear_radio.c: the firmware's spotpear.radio_* (ESP-NOW broadcast), the queue
//                 spotpear.radio_receive() reads. ESP32 boards hear each other, not micro:bits.
//
// What an extension gets, the same on both:
//   - uBit.radio.enable(), disable(), setGroup(), setTransmitPower(0..9), setFrequencyBand(0..83), getRSSI();
//     uBit.radio.datagram.send(bytes, len | PacketBuffer | ManagedString), recv() (a PacketBuffer, EmptyPacket when
//     none) and recv(buf, len); the event (DEVICE_ID_RADIO, MICROBIT_RADIO_EVT_DATAGRAM) on the message bus for each
//     datagram received while the radio is enabled through this API.
//   - CODAL's return codes: DEVICE_OK; DEVICE_INVALID_PARAMETER for a power outside 0..9, a band outside 0..83, a
//     datagram over MICROBIT_RADIO_MAX_PACKET_SIZE (32) bytes or recv(buf, len) with nothing received;
//     DEVICE_NOT_SUPPORTED when the radio cannot run (the micro:bit's Bluetooth runs, see below).
//   - send() enables the radio when it is off (CODAL leaves that to the caller).
//   - One radio, one queue, shared with Python: the group, band and power set here are Python's too (and Python's
//     radio.config() / spotpear.radio_config() are the extension's), and both read one receive queue, each taking
//     what it reads: recv() takes the next datagram (frames of other protocols before it are dropped), Python's
//     receive takes the next message. Received datagrams over 32 bytes are cut to 32.
//   - Not here: event forwarding (uBit.radio.event): listen() and ignore() return DEVICE_NOT_SUPPORTED and raised
//     events are not sent; CODAL's frame-level calls (uBit.radio.send(FrameBuffer*), recv(), dataReady()) do not link.
//
// Per family (README.MakeCode.md, "The shared radio API"):
//   - micro:bit: the radio or Bluetooth, whichever runs first, until reset (enable() is DEVICE_NOT_SUPPORTED while
//     Bluetooth runs). Settings go through Python's radio.config(), which imports `radio` (and so turns the radio on)
//     the first time: group = radio.config(group=), band = channel (2400 + band MHz), power level = the nearest of
//     MicroPython's steps (-30..+4 dBm; CODAL's levels 0 and 1, -40 dBm, are -30). enable() raises the frame length
//     to CODAL's 35 bytes when Python's is shorter; send() fails with DEVICE_INVALID_PARAMETER when Python has set
//     it shorter since.
//   - ESP32 boards: group = the group byte of spotpear's frames; band picks the nearest Wi-Fi channel (2407 + 5n MHz,
//     1..13, the default band 7 being channel 1) and fails while the board is joined to an access point; power level
//     n is 2 + 2n dBm (2..20) for the whole Wi-Fi radio.
//
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_COMPAT_RADIO_H
#define SPOTPEAR_COMPAT_RADIO_H

#include <string.h>

#include "MicroBitRadio.h"

extern "C" {
// Each family's firmware.
int spcompat_radio_enable(void);
int spcompat_radio_disable(void);
// A negative value keeps that setting; power is CODAL's level (0..9), band CODAL's (0..83).
int spcompat_radio_config(int group, int power, int band);
// One datagram of len bytes (0..MICROBIT_RADIO_MAX_PACKET_SIZE); enables the radio when it is off.
int spcompat_radio_send(const uint8_t *data, int len);
// Takes the next datagram from the queue: its length (at most len bytes copied to buf), or -1 when there is none.
int spcompat_radio_recv(uint8_t *buf, int len);
// The signal strength of the last datagram taken, in dBm.
int spcompat_radio_rssi(void);
}

namespace codal {

inline int MicroBitRadio::enable() { return spcompat_radio_enable(); }
inline int MicroBitRadio::disable() { return spcompat_radio_disable(); }
inline int MicroBitRadio::setGroup(uint8_t group) { return spcompat_radio_config(group, -1, -1); }
inline int MicroBitRadio::setTransmitPower(int power) {
    if (power < 0 || power >= MICROBIT_RADIO_POWER_LEVELS)
        return DEVICE_INVALID_PARAMETER;
    return spcompat_radio_config(-1, power, -1);
}
inline int MicroBitRadio::setFrequencyBand(int band) {
    if (band < 0 || band > 83)
        return DEVICE_INVALID_PARAMETER;
    return spcompat_radio_config(-1, -1, band);
}
inline int MicroBitRadio::getRSSI() { return spcompat_radio_rssi(); }

inline int MicroBitRadioDatagram::send(uint8_t *buffer, int len) {
    if (buffer == NULL || len < 0 || len > MICROBIT_RADIO_MAX_PACKET_SIZE)
        return DEVICE_INVALID_PARAMETER;
    return spcompat_radio_send(buffer, len);
}
inline int MicroBitRadioDatagram::send(PacketBuffer data) { return send(data.getBytes(), data.length()); }
inline int MicroBitRadioDatagram::send(ManagedString data) {
    return send((uint8_t *)data.toCharArray(), data.length());
}
inline int MicroBitRadioDatagram::recv(uint8_t *buf, int len) {
    if (buf == NULL || len < 0)
        return DEVICE_INVALID_PARAMETER;
    int n = spcompat_radio_recv(buf, len);
    return n < 0 ? DEVICE_INVALID_PARAMETER : n;
}
inline PacketBuffer MicroBitRadioDatagram::recv() {
    uint8_t buf[MICROBIT_RADIO_MAX_PACKET_SIZE];
    int n = spcompat_radio_recv(buf, sizeof(buf));
    if (n < 0)
        return PacketBuffer::EmptyPacket;
    PacketBuffer p(n);
    memcpy(p.getBytes(), buf, n);
    p.spcompatSetRSSI(spcompat_radio_rssi());
    return p;
}

// Event forwarding (CODAL's protocol 2) is not carried.
inline int MicroBitRadioEvent::listen(uint16_t id, uint16_t value) {
    (void)id, (void)value;
    return DEVICE_NOT_SUPPORTED;
}
inline int MicroBitRadioEvent::listen(uint16_t id, uint16_t value, EventModel &eventBus) {
    (void)id, (void)value, (void)eventBus;
    return DEVICE_NOT_SUPPORTED;
}
inline int MicroBitRadioEvent::ignore(uint16_t id, uint16_t value) {
    (void)id, (void)value;
    return DEVICE_NOT_SUPPORTED;
}
inline int MicroBitRadioEvent::ignore(uint16_t id, uint16_t value, EventModel &eventBus) {
    (void)id, (void)value, (void)eventBus;
    return DEVICE_NOT_SUPPORTED;
}
inline void MicroBitRadioEvent::eventReceived(Event e) { (void)e; }
inline void MicroBitRadioEvent::packetReceived() {}

} // namespace codal

#endif // SPOTPEAR_COMPAT_RADIO_H
