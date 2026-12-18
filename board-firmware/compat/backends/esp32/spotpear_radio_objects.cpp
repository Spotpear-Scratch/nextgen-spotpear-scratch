// SpotPear compatibility layer, the ESP32 boards: the firmware's part of CODAL's radio objects. uBit.radio is a
// CODAL-shaped MicroBitRadio (include/MicroBitRadio.h) whose methods are inline (include/spotpear_compat_radio.h,
// over spotpear_radio.c); the firmware constructs it with uBit, and holds PacketBuffer::EmptyPacket.
// SPDX-License-Identifier: MIT
#include "MicroBit.h"

namespace codal {

PacketBuffer PacketBuffer::EmptyPacket = PacketBuffer(1);
MicroBitRadio *MicroBitRadio::instance = NULL;

MicroBitRadio::MicroBitRadio(uint16_t id)
    : group(0), queueDepth(0), rssi(0), rxQueue(NULL), rxBuf(NULL), datagram(*this), event(*this) {
    this->id = id;
    instance = this;
}
void MicroBitRadio::idleCallback() {}
int MicroBitRadio::setSleep(bool doSleep) {
    (void)doSleep;
    return DEVICE_OK;
}
MicroBitRadioDatagram::MicroBitRadioDatagram(MicroBitRadio &r) : radio(r), rxQueue(NULL) {}
MicroBitRadioEvent::MicroBitRadioEvent(MicroBitRadio &r) : suppressForwarding(false), radio(r) {}

} // namespace codal
