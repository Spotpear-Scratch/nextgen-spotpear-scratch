// SpotPear compatibility layer, the ESP32 boards: CODAL's standard Bluetooth services (codal-microbit-v2 v0.2.43,
// inc/bluetooth/MicroBit*Service.h) and MicroBitBLEService, the base of an extension's own GATT services. They
// compile, and constructing one raises "...: not on this board": the boards serve CODAL's UART service only
// (MicroBitUARTService.h).
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_BLE_SERVICES_H
#define SPOTPEAR_BLE_SERVICES_H

#include "MicroBit.h"

class MicroBitLEDService {
  public:
    MicroBitLEDService(BLEDevice &_ble, MicroBitDisplay &_display) { (void)_ble, (void)_display; Missing{"the Bluetooth LED service"}.fail(); }
};
class MicroBitAccelerometerService {
  public:
    MicroBitAccelerometerService(BLEDevice &_ble, MicroBitAccelerometer &_accelerometer) { (void)_ble, (void)_accelerometer; Missing{"the Bluetooth accelerometer service"}.fail(); }
};
class MicroBitMagnetometerService {
  public:
    MicroBitMagnetometerService(BLEDevice &_ble, MicroBitCompass &_compass) { (void)_ble, (void)_compass; Missing{"the Bluetooth magnetometer service"}.fail(); }
};
class MicroBitButtonService {
  public:
    MicroBitButtonService(BLEDevice &_ble) { (void)_ble; Missing{"the Bluetooth button service"}.fail(); }
};
class MicroBitIOPinService {
  public:
    MicroBitIOPinService(BLEDevice &_ble, MicroBitIO &_io) { (void)_ble, (void)_io; Missing{"the Bluetooth IO pin service"}.fail(); }
};
class MicroBitTemperatureService {
  public:
    MicroBitTemperatureService(BLEDevice &_ble, MicroBitThermometer &_thermometer) { (void)_ble, (void)_thermometer; Missing{"the Bluetooth temperature service"}.fail(); }
};
class MicroBitEventService {
  public:
    MicroBitEventService(BLEDevice &_ble, EventModel &_messageBus) { (void)_ble, (void)_messageBus; Missing{"the Bluetooth event service"}.fail(); }
};

#endif
