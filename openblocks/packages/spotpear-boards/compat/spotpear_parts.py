# SPDX-License-Identifier: MIT
# What the blocks of imported driver packs call (SpotPear compatibility layer, docs/design-driver-import.md).
# Importing it lets CircuitPython libraries run: `time` gains monotonic() (spotpear_time).
import sys
import time

if not hasattr(time, "monotonic"):
    import spotpear_time

    sys.modules["time"] = spotpear_time

_buses = []
_ON_MICROBIT = sys.platform == "microbit"


def _engine_bus(n):
    """The bus of I2C engine #n: the board's spotpear.i2c(n), or microbit.i2c (the micro:bit has one, #1)."""
    if _ON_MICROBIT:
        if n != 1:
            raise ValueError("the micro:bit has one I2C bus, I2C #1 (P19 SCL, P20 SDA), not #%d" % n)
        import microbit

        return microbit.i2c
    return __import__("spotpear").i2c(n)


def i2c(bus):
    """One busio.I2C per I2C bus, for CircuitPython drivers: the number of an engine (I2C #n) or its bus."""
    if isinstance(bus, int):
        bus = _engine_bus(bus)
    for machine_bus, wrapped in _buses:
        if machine_bus is bus:
            return wrapped
    import busio

    wrapped = busio.I2C(bus)
    _buses.append((bus, wrapped))
    return wrapped


def address(bus, choices, name="device"):
    """The first address of `choices` that answers on the bus; OSError naming what was found otherwise."""
    found = bus.scan()
    for a in choices:
        if a in found:
            return a
    raise OSError(
        "no %s at %s on this I2C bus (found: %s)"
        % (name, " or ".join("0x%02x" % a for a in choices), ", ".join("0x%02x" % a for a in found) or "nothing")
    )


_last = {}


def measured(sensor, ms=2000, name="sensor"):
    """The sensor after a measure() at most every `ms` milliseconds (a DHT answers once a second or two)."""
    now = time.ticks_ms()
    key = id(sensor)
    if key not in _last or time.ticks_diff(now, _last[key]) >= ms:
        try:
            sensor.measure()
        except OSError:
            raise OSError("no answer from the %s" % name)
        _last[key] = now
    return sensor
