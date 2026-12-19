# SPDX-License-Identifier: MIT
# busio for the micro:bit: CircuitPython's I2C, SPI and UART over microbit.i2c / microbit.spi / microbit.uart
# (SpotPear compatibility layer, docs/design-driver-import-microbit.md). The micro:bit has one bus of each: pass
# the bus (busio.I2C(microbit.i2c)) to use it as it is, or pins as CircuitPython does to move it there.
import microbit


def _pin(p):
    return getattr(microbit, "pin%d" % p) if isinstance(p, int) else p


def _view(buf, start, end):
    if start == 0 and (end is None or end == len(buf)):
        return buf
    return memoryview(buf)[start : len(buf) if end is None else end]


def _copy(data, buf, start):
    # The firmware has no slice assignment: copy byte by byte (I2C and SPI transfers are a few bytes).
    for i in range(len(data)):
        buf[start + i] = data[i]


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
        if sda is None and hasattr(scl, "scan"):
            self._i2c = scl
        else:
            microbit.i2c.init(freq=frequency, scl=_pin(scl), sda=_pin(sda))
            self._i2c = microbit.i2c
        self.frequency = frequency

    def scan(self):
        return self._i2c.scan()

    def readfrom_into(self, address, buffer, *, start=0, end=None):
        end = len(buffer) if end is None else end
        _copy(self._i2c.read(address, end - start), buffer, start)

    def writeto(self, address, buffer, *, start=0, end=None):
        self._i2c.write(address, _view(buffer, start, end))

    def writeto_then_readfrom(
        self, address, out_buffer, in_buffer, *, out_start=0, out_end=None, in_start=0, in_end=None
    ):
        self._i2c.write(address, _view(out_buffer, out_start, out_end), True)
        in_end = len(in_buffer) if in_end is None else in_end
        _copy(self._i2c.read(address, in_end - in_start), in_buffer, in_start)

    def deinit(self):
        self._locked = False


class SPI(_Lockable):
    def __init__(self, clock, MOSI=None, MISO=None, half_duplex=False):
        if MOSI is None and MISO is None and hasattr(clock, "write_readinto"):
            self._spi = clock
            self._pins = {}
        else:
            self._spi = microbit.spi
            self._pins = {"sclk": _pin(clock)}
            if MOSI is not None:
                self._pins["mosi"] = _pin(MOSI)
            if MISO is not None:
                self._pins["miso"] = _pin(MISO)
        self._config = None
        self.frequency = 0
        # microbit.spi refuses transfers before init(): set it up as configure() would by default.
        self.configure()

    def configure(self, *, baudrate=100000, polarity=0, phase=0, bits=8):
        config = (baudrate, polarity, phase, bits)
        if config != self._config:
            self._spi.init(baudrate=baudrate, bits=bits, mode=(polarity << 1) | phase, **self._pins)
            self._config = config
            self.frequency = baudrate

    def write(self, buffer, *, start=0, end=None):
        self._spi.write(_view(buffer, start, end))

    def readinto(self, buffer, *, start=0, end=None, write_value=0):
        end = len(buffer) if end is None else end
        _copy(self._spi.read(end - start, write_value), buffer, start)

    def write_readinto(self, out_buffer, in_buffer, *, out_start=0, out_end=None, in_start=0, in_end=None):
        self._spi.write_readinto(_view(out_buffer, out_start, out_end), _view(in_buffer, in_start, in_end))

    def deinit(self):
        self._locked = False


class UART:
    """The micro:bit's UART on two pins. It is the line the USB serial uses: while it is on other pins the editor's
    console hears nothing; deinit() gives it back to USB."""

    class Parity:
        ODD = microbit.uart.ODD
        EVEN = microbit.uart.EVEN

    def __init__(
        self, tx=None, rx=None, *, baudrate=9600, bits=8, parity=None, stop=1, timeout=1, receiver_buffer_size=64
    ):
        self._args = {"bits": bits, "parity": parity, "stop": stop, "tx": _pin(tx), "rx": _pin(rx)}
        self._buf = b""
        self.timeout = timeout
        self.baudrate = baudrate

    @property
    def baudrate(self):
        return self._baudrate

    @baudrate.setter
    def baudrate(self, value):
        microbit.uart.init(baudrate=value, **self._args)
        self._baudrate = value

    def _pull(self):
        """Move what microbit.uart has into our buffer: it says whether bytes are waiting, not how many, and
        CircuitPython drivers ask in_waiting for a count (a GPS parses nothing below 11)."""
        if microbit.uart.any():
            data = microbit.uart.read()
            if data:
                self._buf += data

    def _until(self, done):
        """Pull until done() or `timeout` seconds have gone."""
        start = microbit.running_time()
        self._pull()
        while not done() and microbit.running_time() - start < self.timeout * 1000:
            microbit.sleep(1)
            self._pull()

    def _take(self, n):
        out = self._buf[:n]
        self._buf = self._buf[n:]
        return out

    def read(self, nbytes=None):
        self._until(lambda: len(self._buf) >= (nbytes or 1))
        if not self._buf:
            return None
        return self._take(len(self._buf) if nbytes is None else nbytes)

    def readinto(self, buf):
        data = self.read(len(buf))
        if not data:
            return None
        _copy(data, buf, 0)
        return len(data)

    def readline(self):
        self._until(lambda: b"\n" in self._buf)
        i = self._buf.find(b"\n")
        return self._take(len(self._buf) if i < 0 else i + 1) or None

    def write(self, buf):
        return microbit.uart.write(buf)

    @property
    def in_waiting(self):
        self._pull()
        return len(self._buf)

    def reset_input_buffer(self):
        self._pull()
        self._buf = b""

    def deinit(self):
        microbit.uart.init(115200)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.deinit()
        return False
