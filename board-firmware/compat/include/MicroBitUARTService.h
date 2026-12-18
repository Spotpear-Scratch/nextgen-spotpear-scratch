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

// SpotPear compatibility layer: CODAL's Bluetooth UART service (codal-microbit-v2 v0.2.43,
// inc/bluetooth/MicroBitUARTService.h) as one declaration for both board families. The public API and the event
// codes are CODAL's; the object is a handle on the board's one UART service, which the firmware owns and shares with
// Python (spotpear_compat_ble.h says how, and has the methods). The UUIDs on the air are CODAL's (Nordic's UART
// service, 6E400001-B5A3-F393-E0A9-E50E24DCCA9E).
//
// It comes before CODAL's header of the same name in both header bundles: on the micro:bit, CODAL's MicroBit.h
// includes this one.

#include "spotpear_compat_ble_port.h"

#ifndef MICROBIT_UART_SERVICE_H
#define MICROBIT_UART_SERVICE_H

#define MICROBIT_UART_S_DEFAULT_BUF_SIZE    20

#define MICROBIT_UART_S_EVT_DELIM_MATCH     1
#define MICROBIT_UART_S_EVT_HEAD_MATCH      2
#define MICROBIT_UART_S_EVT_RX_FULL         3

class MicroBitUARTService
{
    public:

    /**
     * Constructor for the UART service: starts Bluetooth and the board's UART service when they do not run (the
     * buffer sizes are the board's: 61 and 60 bytes, as MakeCode's bluetooth.startUartService() asks for).
     */
    MicroBitUARTService(BLEDevice &_ble, uint8_t rxBufferSize = MICROBIT_UART_S_DEFAULT_BUF_SIZE, uint8_t txBufferSize = MICROBIT_UART_S_DEFAULT_BUF_SIZE);

    /**
     * Retreives a single character from our RxBuffer: MICROBIT_NO_DATA in ASYNC mode when none was received,
     * MICROBIT_INVALID_PARAMETER for SYNC_SPINWAIT.
     */
    int getc(MicroBitSerialMode mode = SYNC_SLEEP);

    /**
     * Places a single character into our transmission buffer.
     */
    int putc(char c, MicroBitSerialMode mode = SYNC_SLEEP);

    /**
     * Copies characters into the buffer used for Transmitting to the central device: the number of characters
     * written, or MICROBIT_NOT_SUPPORTED when no central is connected and subscribed to TX.
     */
    int send(const uint8_t *buf, int length, MicroBitSerialMode mode = SYNC_SLEEP);

    /**
     * Copies characters into the buffer used for Transmitting to the central device.
     */
    int send(ManagedString s, MicroBitSerialMode mode = SYNC_SLEEP);

    /**
     * Reads a number of characters from the rxBuffer and fills user given buffer.
     */
    int read(uint8_t *buf, int len, MicroBitSerialMode mode = SYNC_SLEEP);

    /**
     * Reads a number of characters from the rxBuffer and returns them as a ManagedString.
     */
    ManagedString read(int len, MicroBitSerialMode mode = SYNC_SLEEP);

    /**
     * Reads characters until a character matches one of the given delimeters (which is consumed, not returned).
     */
    ManagedString readUntil(ManagedString delimeters, MicroBitSerialMode mode = SYNC_SLEEP);

    /**
     * Configures an event to be fired on a match with one of the delimeters
     * (MICROBIT_ID_BLE_UART, MICROBIT_UART_S_EVT_DELIM_MATCH).
     */
    int eventOn(ManagedString delimeters, MicroBitSerialMode mode = ASYNC);

    /**
     * Configures an event to be fired after "len" characters (MICROBIT_ID_BLE_UART, MICROBIT_UART_S_EVT_HEAD_MATCH).
     */
    int eventAfter(int len, MicroBitSerialMode mode = ASYNC);

    /**
     * Determines if we have space in our rxBuff.
     */
    int isReadable();

    /**
     * @return The currently buffered number of bytes in our rxBuff.
     */
    int rxBufferedSize();

    /**
     * @return The currently buffered number of bytes in our txBuff.
     */
    int txBufferedSize();

    /**
     * Whether a central is connected (MicroBitBLEService::getConnected()).
     */
    bool getConnected();
};

#endif
