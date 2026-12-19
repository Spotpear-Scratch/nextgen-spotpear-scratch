# board: SPOTPEARC3
# The driver importer's compatibility layer (openblocks/packages/spotpear-boards/compat, docs/design-driver-import.md)
# against hand-written fake buses: busio over machine.I2C/SPI, digitalio over machine.Pin, time.monotonic through
# spotpear_parts, the address finder and the throttled measure.
import sys


class FakeI2C:
    """machine.I2C's interface over register devices: {address: bytearray of 256 registers}."""

    def __init__(self, devices):
        self.devices = devices
        self.pointer = {}
        self.log = []

    def scan(self):
        return sorted(self.devices)

    def writeto(self, addr, buf, stop=True):
        if addr not in self.devices:
            raise OSError(19)
        data = bytes(buf)
        self.log.append(("w", addr, data, stop))
        if data:
            self.pointer[addr] = data[0]
            for i, b in enumerate(data[1:]):
                self.devices[addr][(data[0] + i) & 0xFF] = b
        return 1

    def readfrom_into(self, addr, buf, stop=True):
        if addr not in self.devices:
            raise OSError(19)
        p = self.pointer.get(addr, 0)
        for i in range(len(buf)):
            buf[i] = self.devices[addr][(p + i) & 0xFF]
        self.log.append(("r", addr, len(buf)))


class FakeSPI:
    def __init__(self):
        self.inits = []
        self.sent = []

    def init(self, **kw):
        self.inits.append(sorted(kw.items()))

    def write(self, buf):
        self.sent.append(bytes(buf))

    def readinto(self, buf, write=0):
        for i in range(len(buf)):
            buf[i] = (write + i) & 0xFF

    def write_readinto(self, out, into):
        self.sent.append(bytes(out))
        for i in range(len(into)):
            into[i] = out[i] ^ 0xFF


print("-- time")
import spotpear_parts
import time

print("monotonic", hasattr(time, "monotonic"), time is sys.modules["time"])
t0 = time.monotonic()
time.sleep_ms(0)
print("not negative", time.monotonic() >= t0 >= 0, "float", type(t0) is float)
from time import ticks_ms

print("rest of time kept", callable(ticks_ms))

print("-- busio.I2C")
import busio

regs = bytearray(256)
regs[0xD0] = 0x60
for i in range(8):
    regs[0x88 + i] = i + 1
bus = FakeI2C({0x77: regs})
i2c = busio.I2C(bus)
print("lock", i2c.try_lock(), i2c.try_lock())
i2c.unlock()
print("lock again", i2c.try_lock())
i2c.unlock()
print("scan", [hex(a) for a in i2c.scan()])
buf = bytearray(1)
i2c.writeto_then_readfrom(0x77, bytes([0xD0]), buf)
print("chip id", hex(buf[0]), "repeated start", bus.log[-2][3] is False)
out = bytearray(6)
i2c.writeto_then_readfrom(0x77, bytearray([0, 0x88, 0]), out, out_start=1, out_end=2, in_start=2, in_end=5)
print("slices", list(out), bus.log[-2][2])
i2c.writeto(0x77, bytes([0xF4, 0x27, 0xFF]), end=2)
print("write end", hex(regs[0xF4]), hex(regs[0xF5]))
r = bytearray(4)
i2c.readfrom_into(0x77, r, start=1)
print("read start", list(r))
try:
    i2c.writeto(0x40, b"")
except OSError as e:
    print("absent device OSError", e.args[0])
with busio.I2C(bus) as other:
    other.try_lock()
print("context unlocks", other.try_lock())

print("-- spotpear_parts")
print("one wrapper per bus", spotpear_parts.i2c(bus) is spotpear_parts.i2c(bus))
print("address", hex(spotpear_parts.address(bus, (0x76, 0x77), "BME280")))
try:
    spotpear_parts.address(bus, (0x3C, 0x3D), "OLED")
except OSError as e:
    print(e.args[0])
try:
    spotpear_parts.address(FakeI2C({}), (0x29,), "VL53L0X")
except OSError as e:
    print(e.args[0])


class Sensor:
    def __init__(self, fail=False):
        self.count = 0
        self.fail = fail

    def measure(self):
        self.count += 1
        if self.fail:
            raise OSError(116)


s = Sensor()
spotpear_parts.measured(s, 60000)
spotpear_parts.measured(s, 60000)
print("measured once", s.count)
spotpear_parts.measured(s, 0)
print("measured again", s.count)
try:
    spotpear_parts.measured(Sensor(True), name="DHT22")
except OSError as e:
    print(e.args[0])

print("-- spotpear_parts.i2c(n): an engine's number")


class FakeSpotpear:
    buses = {1: FakeI2C({0x76: bytearray(256)}), 2: FakeI2C({})}

    @staticmethod
    def i2c(n):
        return FakeSpotpear.buses[n]


sys.modules["spotpear"] = FakeSpotpear
one = spotpear_parts.i2c(1)
print("engine #1 is its bus", one is spotpear_parts.i2c(FakeSpotpear.buses[1]), one is spotpear_parts.i2c(1))
print("engine #2", spotpear_parts.i2c(2) is not one, spotpear_parts.i2c(2).scan())
print("address on #1", hex(spotpear_parts.address(spotpear_parts.i2c(1), (0x77, 0x76), "BME280")))
del sys.modules["spotpear"]

print("-- busio.SPI")
fs = FakeSPI()
spi = busio.SPI(fs)
spi.configure(baudrate=1000000, polarity=0, phase=0)
spi.configure(baudrate=1000000, polarity=0, phase=0)
spi.configure(baudrate=500000, polarity=1, phase=1)
print("inits", len(fs.inits), fs.inits[-1], spi.frequency)
spi.write(b"\x01\x02\x03\x04", start=1, end=3)
print("write", fs.sent[-1])
rb = bytearray(3)
spi.readinto(rb, write_value=0x10)
print("readinto", list(rb))
ib = bytearray(4)
spi.write_readinto(b"\x0f\xf0\xaa\x55", ib, in_start=1, out_end=3)
print("write_readinto", list(ib))

print("-- digitalio")
import digitalio
import machine

d = digitalio.DigitalInOut(5)
print("input", d.direction, d.value)
d.switch_to_output(value=True)
print("output", d.direction, d.value, machine.Pin.levels[5])
d.value = False
print("low", machine.Pin.levels[5])
d.direction = digitalio.Direction.INPUT
d.pull = digitalio.Pull.UP
print("pull", d.pull, d._pin.pull == machine.Pin.PULL_UP)
d.switch_to_output(drive_mode=digitalio.DriveMode.OPEN_DRAIN)
print("open drain", d._pin.mode == machine.Pin.OPEN_DRAIN)

print("-- board")
import board

print("names", board.IO6, board.D7, board.GPIO20)
try:
    board.SCL
except AttributeError as e:
    print("unknown name", e)
