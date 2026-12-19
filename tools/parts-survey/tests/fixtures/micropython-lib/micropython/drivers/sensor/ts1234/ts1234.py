from machine import I2C

ADDR = 0x48


class TS1234:
    def __init__(self, i2c: I2C, addr=ADDR):
        self.i2c = i2c
