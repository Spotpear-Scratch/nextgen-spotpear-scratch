/*
The MIT License (MIT)

Copyright (c) 2016 British Broadcasting Corporation.
This software is provided by Lancaster University by arrangement with the BBC.

Permission is hereby granted, free of charge, to any person obtaining a
copy of this software and associated documentation files (the "Software"),
to deal in the Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL
THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
*/

// SpotPear compatibility layer: the one declaration of CODAL's radio API for both board families, CODAL v0.2.43's
// MicroBitRadio.h, MicroBitRadioDatagram.h and MicroBitRadioEvent.h (codal-microbit-v2, MIT, above) in one file, the
// classes as CODAL declares them (doc comments left out) under CODAL's include guards. On the micro:bit it stands in
// for CODAL's own headers in the header bundle (build.sh checks that the declarations are the same), so uBit.radio has
// the firmware's layout. What the API does on each family, and the parts it does not have, are in
// spotpear_compat_radio.h, which defines the methods.
//
// SPDX-License-Identifier: MIT

// What the declarations need, from the family (before the guard: on the ESP32 boards MicroBit.h holds it all).
#include "spotpear_compat_radio_port.h"

#ifndef MICROBIT_RADIO_H
#define MICROBIT_RADIO_H

namespace codal
{
    class MicroBitRadio;
    struct FrameBuffer;
}

// Status Flags
#define MICROBIT_RADIO_STATUS_INITIALISED       0x0001
#define MICROBIT_RADIO_STATUS_DEEPSLEEP_IRQ     0x0002
#define MICROBIT_RADIO_STATUS_DEEPSLEEP_INIT    0x0004

// Default configuration values
#define MICROBIT_RADIO_BASE_ADDRESS             0x75626974
#define MICROBIT_RADIO_DEFAULT_GROUP            0
#define MICROBIT_RADIO_DEFAULT_TX_POWER         7
#define MICROBIT_RADIO_DEFAULT_FREQUENCY        7
#define MICROBIT_RADIO_MAX_PACKET_SIZE          32
#define MICROBIT_RADIO_HEADER_SIZE              4
#define MICROBIT_RADIO_MAXIMUM_RX_BUFFERS       4
#define MICROBIT_RADIO_POWER_LEVELS             10

// Known Protocol Numbers
#define MICROBIT_RADIO_PROTOCOL_DATAGRAM        1       // A simple, single frame datagram. a little like UDP but with smaller packets. :-)
#define MICROBIT_RADIO_PROTOCOL_EVENTBUS        2       // Transparent propogation of events from one micro:bit to another.

// Events
#define MICROBIT_RADIO_EVT_DATAGRAM             1       // Event to signal that a new datagram has been received.

#ifndef MICROBIT_RADIO_DATAGRAM_H
#define MICROBIT_RADIO_DATAGRAM_H
namespace codal
{
    class MicroBitRadioDatagram
    {
        MicroBitRadio   &radio;     // The underlying radio module used to send and receive data.
        FrameBuffer     *rxQueue;   // A linear list of incoming packets, queued awaiting processing.

        public:

        MicroBitRadioDatagram(MicroBitRadio &r);
        int recv(uint8_t *buf, int len);
        PacketBuffer recv();
        int send(uint8_t *buffer, int len);
        int send(PacketBuffer data);
        int send(ManagedString data);
        void packetReceived();
    };
}
#endif

#ifndef MICROBIT_RADIO_EVENT_H
#define MICROBIT_RADIO_EVENT_H
namespace codal
{
    class MicroBitRadioEvent
    {
        bool            suppressForwarding;     // A private flag used to prevent event forwarding loops.
        MicroBitRadio   &radio;                 // A reference to the underlying radio module to use.

        public:

        MicroBitRadioEvent(MicroBitRadio &r);
        int listen(uint16_t id, uint16_t value);
        int listen(uint16_t id, uint16_t value, EventModel &eventBus);
        int ignore(uint16_t id, uint16_t value);
        int ignore(uint16_t id, uint16_t value, EventModel &eventBus);
        void packetReceived();
        void eventReceived(Event e);
    };
}
#endif

namespace codal
{
    struct FrameBuffer
    {
        uint8_t         length;                             // The length of the remaining bytes in the packet. includes protocol/version/group fields, excluding the length field itself.
        uint8_t         version;                            // Protocol version code.
        uint8_t         group;                              // ID of the group to which this packet belongs.
        uint8_t         protocol;                           // Inner protocol number c.f. those issued by IANA for IP protocols
        uint8_t         payload[MICROBIT_RADIO_MAX_PACKET_SIZE];    // User / higher layer protocol data
        FrameBuffer     *next;                              // Linkage, to allow this and other protocols to queue packets pending processing.
        int             rssi;                               // Received signal strength of this frame.
    };

    class MicroBitRadio : CodalComponent
    {
        uint8_t                 group;      // The radio group to which this micro:bit belongs.
        uint8_t                 queueDepth; // The number of packets in the receiver queue.
        int                     rssi;
        FrameBuffer             *rxQueue;   // A linear list of incoming packets, queued awaiting processing.
        FrameBuffer             *rxBuf;     // A pointer to the buffer being actively used by the RADIO hardware.

        public:
        MicroBitRadioDatagram   datagram;   // A simple datagram service.
        MicroBitRadioEvent      event;      // A simple event handling service.
        static MicroBitRadio    *instance;  // A singleton reference, used purely by the interrupt service routine.

        MicroBitRadio(uint16_t id = DEVICE_ID_RADIO);
        int setTransmitPower(int power);
        int setFrequencyBand(int band);
        FrameBuffer * getRxBuf();
        int queueRxBuf();
        int setRSSI(int rssi);
        int getRSSI();
        int enable();
        int disable();
        int setGroup(uint8_t group);
        virtual void idleCallback();
        int dataReady();
        FrameBuffer* recv();
        int send(FrameBuffer *buffer);
        virtual int setSleep(bool doSleep) override;
    };
}

#endif
