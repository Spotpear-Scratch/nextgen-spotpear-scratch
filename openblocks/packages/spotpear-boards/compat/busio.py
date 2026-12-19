# SPDX-License-Identifier: MIT
# busio for MicroPython: CircuitPython's I2C and SPI over machine.I2C / machine.SPI (SpotPear compatibility
# layer, docs/design-driver-import.md). Pass the bus of an engine (busio.I2C(spotpear.i2c(1))), or pins as
# CircuitPython does (busio.I2C(scl, sda)). Slices (start/end) are memoryviews, so nothing is copied.


def _pin(p):
    import machine

    return p if isinstance(p, machine.Pin) else machine.Pin(p)


def _view(buf, start, end):
    if start == 0 and (end is None or end == len(buf)):
        return buf
    return memoryview(buf)[start : len(buf) if end is None else end]


class _Lockable:
    _locked = False

    def try_lock(self):
        if self._locked:
            return False
        self._locked = True
        return True

    def unlock(self):
        self._locked = False

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.deinit()
        return False


class I2C(_Lockable):
    def __init__(self, scl, sda=None, *, frequency=100000, timeout=255):
        if sda is None and hasattr(scl, "readfrom_into"):
            self._i2c = scl
        else:
            import machine

            self._i2c = machine.SoftI2C(scl=_pin(scl), sda=_pin(sda), freq=frequency)

    def scan(self):
        return self._i2c.scan()

    def readfrom_into(self, address, buffer, *, start=0, end=None):
        self._i2c.readfrom_into(address, _view(buffer, start, end))

    def writeto(self, address, buffer, *, start=0, end=None):
        self._i2c.writeto(address, _view(buffer, start, end))

    def writeto_then_readfrom(
        self, address, out_buffer, in_buffer, *, out_start=0, out_end=None, in_start=0, in_end=None
    ):
        self._i2c.writeto(address, _view(out_buffer, out_start, out_end), False)
        self._i2c.readfrom_into(address, _view(in_buffer, in_start, in_end))

    def deinit(self):
        self._locked = False


class SPI(_Lockable):
    def __init__(self, clock, MOSI=None, MISO=None, half_duplex=False):
        if MOSI is None and MISO is None and hasattr(clock, "write_readinto"):
            self._spi = clock
        else:
            import machine

            self._spi = machine.SoftSPI(
                sck=_pin(clock),
                mosi=_pin(MOSI) if MOSI is not None else None,
                miso=_pin(MISO) if MISO is not None else None,
            )
        self._config = None
        self.frequency = 0

    def configure(self, *, baudrate=100000, polarity=0, phase=0, bits=8):
        config = (baudrate, polarity, phase, bits)
        if config != self._config:
            self._spi.init(baudrate=baudrate, polarity=polarity, phase=phase, bits=bits)
            self._config = config
            self.frequency = baudrate

    def write(self, buffer, *, start=0, end=None):
        self._spi.write(_view(buffer, start, end))

    def readinto(self, buffer, *, start=0, end=None, write_value=0):
        self._spi.readinto(_view(buffer, start, end), write_value)

    def write_readinto(self, out_buffer, in_buffer, *, out_start=0, out_end=None, in_start=0, in_end=None):
        self._spi.write_readinto(_view(out_buffer, out_start, out_end), _view(in_buffer, in_start, in_end))

    def deinit(self):
        self._locked = False
