# SPDX-License-Identifier: MIT
import time


class I2CDevice:
    def __init__(self, i2c, device_address):
        self.i2c = i2c
