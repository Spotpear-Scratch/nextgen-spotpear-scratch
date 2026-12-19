# SPDX-License-Identifier: MIT
"""
`adafruit_ts1234` - TS1234 temperature sensor
=============================================

Reads the temperature from a TS1234 sensor over I2C.

* Author(s): test fixture
"""
from micropython import const
from adafruit_bus_device import i2c_device

try:
    from typing import Optional
    import displayio
except ImportError:
    pass

_TS1234_ADDR = const(0x48)
_REG_ADDR_PTR = const(0x20)


class TS1234:
    def __init__(self, i2c, address: int = 0x48):
        self.i2c_device = i2c_device.I2CDevice(i2c, address)
