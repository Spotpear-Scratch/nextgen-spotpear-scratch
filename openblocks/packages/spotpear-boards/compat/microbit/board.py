# SPDX-License-Identifier: MIT
# board for the micro:bit: CircuitPython's board.I2C() / board.SPI() as the micro:bit's buses, and its edge pins
# by name (board.P0, board.D0, board.SCL ...) as microbit.pinN (SpotPear compatibility layer,
# docs/design-driver-import-microbit.md).
import busio
import microbit

_NAMED = {"SCL": 19, "SDA": 20, "SCK": 13, "MOSI": 15, "MISO": 14}


def I2C():
    import spotpear_parts

    return spotpear_parts.i2c(1)


def SPI():
    return busio.SPI(microbit.spi)


def __getattr__(name):
    n = _NAMED.get(name)
    if n is None:
        for prefix in ("P", "D"):
            if name.startswith(prefix) and name[len(prefix) :].isdigit():
                n = int(name[len(prefix) :])
    if n is not None and hasattr(microbit, "pin%d" % n):
        return getattr(microbit, "pin%d" % n)
    raise AttributeError(name)
