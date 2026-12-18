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

// SpotPear compatibility layer, the ESP32 boards: CODAL's PacketBuffer (codal-microbit-v2 v0.2.43, MIT, above), the
// radio's reference-counted packet, inline here (on the micro:bit it is the firmware's). Its bytes are on the module's
// heap; PacketBuffer::EmptyPacket is the firmware's (backends/esp32/spotpear_radio_objects.cpp), never freed.
// SPDX-License-Identifier: MIT
#ifndef MICROBIT_PACKET_BUFFER_H
#define MICROBIT_PACKET_BUFFER_H

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

namespace codal
{
    struct PacketData
    {
        uint16_t        refs;               // References to this packet
        int             rssi;               // The radio signal strength this packet was received.
        uint8_t         length;             // The length of the payload in bytes
        uint8_t         payload[0];         // User / higher layer protocol data
    };

    class PacketBuffer
    {
        PacketData      *ptr;     // Pointer to payload data

        void release() {
            if (--ptr->refs == 0)
                free(ptr);
        }

        public:
#include "spotpear_compat_packetbuffer.inc"

        uint8_t *getBytes() { return ptr->payload; }
        PacketBuffer() { init(NULL, 0, 0); }
        PacketBuffer(int length) { init(NULL, length, 0); }
        PacketBuffer(uint8_t *data, int length, int rssi = 0) { init(data, length, rssi); }
        PacketBuffer(const PacketBuffer &buffer) : ptr(buffer.ptr) { ptr->refs++; }
        void init(uint8_t *data, int length, int rssi) {
            if (length < 0)
                length = 0;
            if (length > 255)
                length = 255;
            ptr = (PacketData *)malloc(sizeof(PacketData) + length);
            ptr->refs = 1;
            ptr->length = length;
            ptr->rssi = rssi;
            if (data)
                memcpy(ptr->payload, data, length);
            else
                memset(ptr->payload, 0, length);
        }
        ~PacketBuffer() { release(); }
        PacketBuffer& operator = (const PacketBuffer& p) {
            if (ptr == p.ptr)
                return *this;
            release();
            ptr = p.ptr;
            ptr->refs++;
            return *this;
        }
        uint8_t operator [] (int i) const { return ptr->payload[i]; }
        uint8_t& operator [] (int i) { return ptr->payload[i]; }
        bool operator== (const PacketBuffer& p) {
            if (ptr == p.ptr)
                return true;
            return ptr->length == p.ptr->length && memcmp(ptr->payload, p.ptr->payload, ptr->length) == 0;
        }
        int setByte(int position, uint8_t value) {
            if (position < 0 || position >= ptr->length)
                return DEVICE_INVALID_PARAMETER;
            ptr->payload[position] = value;
            return DEVICE_OK;
        }
        int getByte(int position) {
            if (position < 0 || position >= ptr->length)
                return DEVICE_INVALID_PARAMETER;
            return ptr->payload[position];
        }
        int length() { return ptr->length; }
        int getRSSI() { return ptr->rssi; }
        void setRSSI(uint8_t rssi) { ptr->rssi = rssi; }

        static PacketBuffer EmptyPacket;
    };
}

#endif
