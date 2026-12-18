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

// SpotPear compatibility layer, the ESP32 boards: CODAL's MicroBitBLEManager (codal-microbit-v2 v0.2.43,
// inc/bluetooth/MicroBitBLEManager.h), the public API, on MicroPython's Bluetooth (spotpear_compat_ble.h,
// backends/esp32/spotpear_ble.c). The object holds no state: uBit.bleManager and *uBit.ble are the board's Bluetooth.
// The micro:bit's pairing mode, bonds and Eddystone beacons are not here: they raise "...: not on this board".
//
// The runtime's MicroBit.h includes it before class MicroBit, where ManagedString is not complete yet: the two members
// that take one by value are defined after it, in MicroBit.h.
#ifndef MICROBIT_BLE_MANAGER_H
#define MICROBIT_BLE_MANAGER_H

#include "ExternalEvents.h"

extern "C" {
void spcompat_ble_start(void);
int spcompat_ble_status(int what);
int spcompat_ble_advertise(int on);
}

#define MICROBIT_BLE_PAIR_REQUEST 0x01
#define MICROBIT_BLE_PAIR_COMPLETE 0x02
#define MICROBIT_BLE_PAIR_PASSCODE 0x04
#define MICROBIT_BLE_PAIR_SUCCESSFUL 0x08
#define MICROBIT_BLE_PAIRING_TIMEOUT 90
#define MICROBIT_BLE_POWER_LEVELS 8
#define MICROBIT_BLE_MAXIMUM_BONDS 4
#define MICROBIT_BLE_ENABLE_BONDING true
#define MICROBIT_BLE_EDDYSTONE_ADV_INTERVAL     400
#define MICROBIT_BLE_EDDYSTONE_DEFAULT_POWER    0xF0
#define MICROBIT_BLE_STATUS_DISCONNECT          0x04
#define MICROBIT_BLE_STATUS_SHUTDOWN            0x08
#define MICROBIT_MODE_PAIRING                   0
#define MICROBIT_MODE_APPLICATION               1

namespace codal {
// Whether Bluetooth runs.
inline bool ble_running() { return spcompat_ble_status(0) > 0; }
} // namespace codal

class MicroBitBLEManager;
typedef MicroBitBLEManager BLEDevice;

class MicroBitBLEManager
{
    public:
    static MicroBitBLEManager *getInstance() { static MicroBitBLEManager manager; return &manager; }

    // Starts Bluetooth when it does not run (the arguments are the board's own: its name, no serial number).
    void init(codal::ManagedString deviceName, codal::ManagedString serialNumber, codal::EventModel &messageBus, codal::MicroBitStorage &keyValuestorage, bool enableBonding, uint16_t board = 0x9904);

    // The transmit power stays the board's: DEVICE_NOT_SUPPORTED for a level that CODAL takes (0..7).
    int setTransmitPower(int power)
    { return power < 0 || power >= MICROBIT_BLE_POWER_LEVELS ? DEVICE_INVALID_PARAMETER : DEVICE_NOT_SUPPORTED; }

    void pairingMode(codal::MicroBitDisplay &display, codal::MicroBitButton &authorisationButton)
    { (void)display, (void)authorisationButton; codal::Missing{"Bluetooth pairing mode"}.fail(); }

    // Starts Bluetooth (and its advertising) when it does not run.
    void advertise() { spcompat_ble_advertise(1); }

    // Bonds live in RAM until reset on these boards: none is counted.
    int getBondCount() { return 0; }

    void idleCallback() {}

    void stopAdvertising() { spcompat_ble_advertise(0); }

    void onDisconnect() {}

    bool getConnected() { return spcompat_ble_status(1) > 0; }

    int advertiseEddystoneUrl(const char *url, int8_t calibratedPower = MICROBIT_BLE_EDDYSTONE_DEFAULT_POWER, bool connectable = true, uint16_t interval = MICROBIT_BLE_EDDYSTONE_ADV_INTERVAL)
    { (void)url, (void)calibratedPower, (void)connectable, (void)interval; return codal::Missing{"Eddystone beacons"}.fail(); }
    int advertiseEddystoneUrl(codal::ManagedString url, int8_t calibratedPower = MICROBIT_BLE_EDDYSTONE_DEFAULT_POWER, bool connectable = true, uint16_t interval = MICROBIT_BLE_EDDYSTONE_ADV_INTERVAL);
    int advertiseEddystoneUid(const char* uid_namespace, const char* uid_instance, int8_t calibratedPower = MICROBIT_BLE_EDDYSTONE_DEFAULT_POWER, bool connectable = true, uint16_t interval = MICROBIT_BLE_EDDYSTONE_ADV_INTERVAL)
    { (void)uid_namespace, (void)uid_instance, (void)calibratedPower, (void)connectable, (void)interval; return codal::Missing{"Eddystone beacons"}.fail(); }

    void restartInBLEMode() { codal::Missing{"Bluetooth pairing mode"}.fail(); }

    uint8_t getCurrentMode() { return MICROBIT_MODE_APPLICATION; }

    // Advertising starts again after each disconnection on these boards.
    void setAdvertiseOnDisconnect(bool f) { (void)f; }

    bool prepareForShutdown() { return true; }

    int setSleep(bool doSleep) { (void)doSleep; return DEVICE_OK; }

    void servicesChanged() {}
};

// uBit.ble: CODAL's BLEDevice pointer, as a member with no state of its own (the object's layout stays ABI 1's).
struct SpcompatBLEDevicePointer
{
    MicroBitBLEManager *operator->() const { return MicroBitBLEManager::getInstance(); }
    MicroBitBLEManager &operator*() const { return *MicroBitBLEManager::getInstance(); }
    operator MicroBitBLEManager *() const { return MicroBitBLEManager::getInstance(); }
};

#endif
