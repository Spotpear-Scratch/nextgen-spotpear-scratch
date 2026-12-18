// SpotPear compatibility layer: CODAL's Bluetooth API on both board families, written once over seven firmware
// functions (spcompat_ble_*, entries of each family's function table) that each family's back end implements on the
// Bluetooth its MicroPython already has:
//
//   micro:bit     backends/microbit/: CODAL's own Bluetooth, started on demand by the spotpear-ble firmware
//                 (tools/makecode-import/firmware/spotpear/spotpear_ble.cpp), so the security mode stored with
//                 spotpear_ble.set_security() and the "radio or Bluetooth until reset" rule apply, and its one
//                 MicroBitUARTService, which Python's spotpear_ble.uart_read()/uart_write() use too. The `spotpear`
//                 firmware has no Bluetooth: starting it raises RuntimeError.
//   ESP32 boards  backends/esp32/: MicroPython's `bluetooth` (NimBLE, peripheral role) through the firmware's
//                 spotpear_gatt module, one GATT server that the board's Python (the BOX's and AMOLED's BLE REPL,
//                 ble_serial) and extensions share.
//
// What an extension gets, the same on both:
//   - MicroBitUARTService (MicroBitUARTService.h): `new MicroBitUARTService(*uBit.ble, 61, 60)` starts Bluetooth
//     and the UART service when they do not run (RuntimeError when they cannot) and gives a handle on the board's
//     one UART service, CODAL's UUIDs; getc, putc, send, read, readUntil, eventOn, eventAfter, isReadable,
//     rxBufferedSize, txBufferedSize, getConnected, with CODAL's modes and return codes. SYNC_SLEEP waits in steps
//     that let MicroPython run (Ctrl-C stops it). Received bytes go to whoever reads first: the extension or Python.
//   - The events on the message bus: (MICROBIT_ID_BLE, MICROBIT_BLE_EVT_CONNECTED / _DISCONNECTED) and
//     (MICROBIT_ID_BLE_UART, MICROBIT_UART_S_EVT_DELIM_MATCH / _HEAD_MATCH / _RX_FULL).
//   - ble_running(), and uBit.ble / uBit.bleManager: init() starts Bluetooth (its arguments are the board's own),
//     advertise() and stopAdvertising() too (the stack must run to advertise), getConnected().
//
// Per family (README.MakeCode.md, "The shared Bluetooth API"):
//   - micro:bit: the rest of CODAL's Bluetooth is the firmware's own code: MicroBitBLEService (an extension's own
//     GATT services), MicroBitBLEManager's other methods and the standard services (accelerometer, button, LED, IO
//     pin, magnetometer, temperature) link to it, and constructing any of them starts Bluetooth on demand.
//   - ESP32 boards: the UART service only. The other services, MicroBitBLEService and the micro:bit's pairing and
//     Eddystone calls compile and raise "...: not on this board". Security (spotpear_gatt.set_security()): 1 open
//     (the default), 2 the UART's characteristics need an encrypted link (pairing without a key), 3 they need an
//     authenticated one (the 6-digit key is printed on the console). Bluetooth and the radio (ESP-NOW) run
//     together.
//
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_COMPAT_BLE_H
#define SPOTPEAR_COMPAT_BLE_H

#include <string.h>

#include "MicroBitUARTService.h"

extern "C" {
// Each family's firmware.
// Starts Bluetooth and the UART service when they do not run; raises RuntimeError when they cannot.
void spcompat_ble_start(void);
// SPCOMPAT_BLE_*: whether Bluetooth runs, whether a central is connected, the UART's bytes received and not read,
// and the UART's bytes not yet sent.
int spcompat_ble_status(int what);
// Queues up to len bytes for the UART's TX characteristic: the number queued (0 when its buffer is full), or
// DEVICE_NOT_SUPPORTED when no central is connected (and, on the micro:bit, subscribed).
int spcompat_ble_uart_send(const uint8_t *buf, int len);
// Takes up to len received bytes without waiting: the number copied to buf. With delims (dlen bytes): when one of
// them was received, takes the text before it and the delimeter, and returns the text's length (at most len bytes
// copied); -1, taking nothing, when none was received.
int spcompat_ble_uart_read(uint8_t *buf, int len, const char *delims, int dlen);
// The UART's events: delims (len bytes, NULL to keep the current ones) for MICROBIT_UART_S_EVT_DELIM_MATCH, after
// (> 0) for MICROBIT_UART_S_EVT_HEAD_MATCH once that many more bytes are received.
int spcompat_ble_uart_event(const char *delims, int len, int after);
// Starts (on, which starts Bluetooth when it does not run) or stops advertising.
int spcompat_ble_advertise(int on);
// Waits a few milliseconds, running MicroPython's pending work (Ctrl-C raises KeyboardInterrupt).
void spcompat_ble_wait(void);
}

#define SPCOMPAT_BLE_RUNNING 0
#define SPCOMPAT_BLE_CONNECTED 1
#define SPCOMPAT_BLE_RX_BUFFERED 2
#define SPCOMPAT_BLE_TX_BUFFERED 3
// The UART service's receive buffer on both families (MakeCode's 61 bytes).
#define SPCOMPAT_BLE_UART_RX_SIZE 61

inline MicroBitUARTService::MicroBitUARTService(BLEDevice &_ble, uint8_t rxBufferSize, uint8_t txBufferSize) {
    (void)_ble, (void)rxBufferSize, (void)txBufferSize;
    spcompat_ble_start();
}

inline int MicroBitUARTService::isReadable() { return spcompat_ble_status(SPCOMPAT_BLE_RX_BUFFERED) > 0; }
inline int MicroBitUARTService::rxBufferedSize() { return spcompat_ble_status(SPCOMPAT_BLE_RX_BUFFERED); }
inline int MicroBitUARTService::txBufferedSize() { return spcompat_ble_status(SPCOMPAT_BLE_TX_BUFFERED); }
inline bool MicroBitUARTService::getConnected() { return spcompat_ble_status(SPCOMPAT_BLE_CONNECTED) > 0; }

inline int MicroBitUARTService::getc(MicroBitSerialMode mode) {
    if (mode == SYNC_SPINWAIT)
        return DEVICE_INVALID_PARAMETER;
    uint8_t c;
    while (spcompat_ble_uart_read(&c, 1, NULL, 0) < 1) {
        if (mode == ASYNC)
            return DEVICE_NO_DATA;
        spcompat_ble_wait();
    }
    return c;
}

inline int MicroBitUARTService::send(const uint8_t *buf, int length, MicroBitSerialMode mode) {
    if (length < 1 || mode == SYNC_SPINWAIT)
        return DEVICE_INVALID_PARAMETER;
    int done = 0;
    for (;;) {
        int n = spcompat_ble_uart_send(buf + done, length - done);
        if (n < 0)
            return done ? done : n;
        done += n;
        if (mode == ASYNC || (done == length && spcompat_ble_status(SPCOMPAT_BLE_TX_BUFFERED) == 0))
            return done;
        spcompat_ble_wait();
    }
}

inline int MicroBitUARTService::putc(char c, MicroBitSerialMode mode) { return send((const uint8_t *)&c, 1, mode); }

inline int MicroBitUARTService::send(ManagedString s, MicroBitSerialMode mode) {
    return send((const uint8_t *)s.toCharArray(), s.length(), mode);
}

inline int MicroBitUARTService::read(uint8_t *buf, int len, MicroBitSerialMode mode) {
    if (mode == SYNC_SPINWAIT)
        return DEVICE_INVALID_PARAMETER;
    int done = 0;
    for (;;) {
        if (len > done)
            done += spcompat_ble_uart_read(buf + done, len - done, NULL, 0);
        if (mode == ASYNC || done >= len)
            return done;
        spcompat_ble_wait();
    }
}

inline ManagedString MicroBitUARTService::read(int len, MicroBitSerialMode mode) {
    if (len < 1)
        return ManagedString();
    uint8_t *buf = (uint8_t *)malloc(len);
    int n = buf ? read(buf, len, mode) : 0;
    ManagedString s = n > 0 ? ManagedString((const char *)buf, n) : ManagedString();
    free(buf);
    return s;
}

inline ManagedString MicroBitUARTService::readUntil(ManagedString delimeters, MicroBitSerialMode mode) {
    if (mode == SYNC_SPINWAIT)
        return ManagedString();
    uint8_t buf[SPCOMPAT_BLE_UART_RX_SIZE];
    for (;;) {
        int n = spcompat_ble_uart_read(buf, sizeof(buf), delimeters.toCharArray(), delimeters.length());
        if (n >= 0)
            return ManagedString((const char *)buf, n);
        if (mode == ASYNC)
            return ManagedString();
        spcompat_ble_wait();
    }
}

inline int MicroBitUARTService::eventOn(ManagedString delimeters, MicroBitSerialMode mode) {
    if (mode == SYNC_SPINWAIT)
        return DEVICE_INVALID_PARAMETER;
    return spcompat_ble_uart_event(delimeters.toCharArray(), delimeters.length(), 0);
}

inline int MicroBitUARTService::eventAfter(int len, MicroBitSerialMode mode) {
    if (mode == SYNC_SPINWAIT)
        return DEVICE_INVALID_PARAMETER;
    return spcompat_ble_uart_event(NULL, 0, len);
}

#endif // SPOTPEAR_COMPAT_BLE_H
