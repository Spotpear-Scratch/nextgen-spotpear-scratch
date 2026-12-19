# board: SPOTPEARC3
# The driver importer's compatibility layer for the micro:bit (openblocks/packages/spotpear-boards/compat/microbit,
# docs/design-driver-import-microbit.md) against a hand-written fake `microbit` module: busio over microbit.i2c,
# microbit.spi and microbit.uart, digitalio over microbit.pinN, board's names, spotpear_parts.i2c(1).
import sys

COMPAT = [p for p in sys.path if p.endswith("spotpear-boards/compat")][0]
sys.path.insert(0, COMPAT + "/microbit")


class Pin:
    NO_PULL = 0
    PULL_UP = 1
    PULL_DOWN = 2

    def __init__(self, n):
        self.n = n
        self.mode = "unused"
        self.level = 0
        self.input = 1
        self.pull = None

    def read_digital(self):
        self.mode = "read"
        return self.input

    def write_digital(self, v):
        self.mode = "write"
        self.level = v

    def set_pull(self, p):
        if self.mode != "read":
            raise ValueError("set_pull on a pin that is not an input")
        self.pull = p


class I2CBus:
    """microbit.i2c over register devices: {address: bytearray of 256 registers}."""

    def __init__(self, devices):
        self.devices = devices
        self.pointer = {}
        self.log = []
        self.inits = []

    def init(self, freq=100000, sda=None, scl=None):
        self.inits.append((freq, sda.n, scl.n))

    def scan(self):
        return sorted(self.devices)

    def write(self, addr, buf, repeat=False):
        if addr not in self.devices:
            raise OSError(19)
        data = bytes(buf)
        self.log.append(("w", addr, data, repeat))
        if data:
            self.pointer[addr] = data[0]
            for i, b in enumerate(data[1:]):
                self.devices[addr][(data[0] + i) & 0xFF] = b

    def read(self, addr, n, repeat=False):
        if addr not in self.devices:
            raise OSError(19)
        p = self.pointer.get(addr, 0)
        self.log.append(("r", addr, n))
        return bytes(self.devices[addr][(p + i) & 0xFF] for i in range(n))


class SPIBus:
    def __init__(self):
        self.inits = []
        self.sent = []

    def init(self, baudrate=1000000, bits=8, mode=0, sclk=None, mosi=None, miso=None):
        pins = [(k, p.n) for k, p in (("sclk", sclk), ("mosi", mosi), ("miso", miso)) if p is not None]
        self.inits.append((baudrate, bits, mode, pins))

    def write(self, buf):
        self.sent.append(bytes(buf))

    def read(self, n, out=0):
        return bytes((out + i) & 0xFF for i in range(n))

    def write_readinto(self, out, into):
        self.sent.append(bytes(out))
        for i in range(len(into)):
            into[i] = out[i] ^ 0xFF


class UARTBus:
    ODD = 1
    EVEN = 0

    def __init__(self):
        self.inits = []
        self.rx = b""
        self.tx = b""

    def init(self, baudrate=9600, bits=8, parity=None, stop=1, tx=None, rx=None):
        self.inits.append((baudrate, bits, parity, stop, tx and tx.n, rx and rx.n))

    def any(self):
        return len(self.rx) > 0

    def read(self, n=None):
        n = len(self.rx) if n is None else n
        out, self.rx = self.rx[:n], self.rx[n:]
        return out or None

    def readinto(self, buf):
        n = min(len(buf), len(self.rx))
        for i in range(n):
            buf[i] = self.rx[i]
        self.rx = self.rx[n:]
        return n

    def readline(self):
        i = self.rx.find(b"\n")
        return self.read(len(self.rx) if i < 0 else i + 1)

    def write(self, buf):
        self.tx += bytes(buf)
        return len(buf)


class microbit:
    clock = 0
    i2c = I2CBus({0x77: bytearray(256), 0x44: bytearray(256)})
    spi = SPIBus()
    uart = UARTBus()

    @staticmethod
    def running_time():
        return microbit.clock

    @staticmethod
    def sleep(ms):
        microbit.clock += ms


for _n in tuple(range(17)) + (19, 20):
    setattr(microbit, "pin%d" % _n, Pin(_n))
sys.modules["microbit"] = microbit

print("-- the micro:bit layer is the one imported")
import busio
import digitalio

print(busio.__file__.endswith("compat/microbit/busio.py"), digitalio.__file__.endswith("compat/microbit/digitalio.py"))

print("-- busio.I2C over microbit.i2c")
regs = microbit.i2c.devices[0x77]
regs[0xD0] = 0x60
for i in range(8):
    regs[0x88 + i] = i + 1
i2c = busio.I2C(microbit.i2c)
print("no init for the bus as it is", microbit.i2c.inits)
print("lock", i2c.try_lock(), i2c.try_lock())
i2c.unlock()
print("scan", [hex(a) for a in i2c.scan()])
buf = bytearray(1)
i2c.writeto_then_readfrom(0x77, bytes([0xD0]), buf)
print("chip id", hex(buf[0]), "repeated start", microbit.i2c.log[-2][3] is True)
out = bytearray(6)
i2c.writeto_then_readfrom(0x77, bytearray([0, 0x88, 0]), out, out_start=1, out_end=2, in_start=2, in_end=5)
print("slices", list(out), microbit.i2c.log[-2][2])
i2c.writeto(0x77, bytes([0xF4, 0x27, 0xFF]), end=2)
print("write end", hex(regs[0xF4]), hex(regs[0xF5]))
r = bytearray(4)
i2c.readfrom_into(0x77, r, start=1)
print("read start", list(r))
i2c.writeto(0x77, b"")
print("zero-length write (the probe)", microbit.i2c.log[-1])
try:
    i2c.writeto(0x40, b"")
except OSError as e:
    print("absent device OSError", e.args[0])
moved = busio.I2C(microbit.pin1, microbit.pin2, frequency=400000)
print("pins move the bus", microbit.i2c.inits, moved.frequency)
busio.I2C(8, 12)
print("pin numbers", microbit.i2c.inits[-1])

print("-- spotpear_parts on the micro:bit")
import spotpear_parts

spotpear_parts._ON_MICROBIT = True
one = spotpear_parts.i2c(1)
print("I2C #1 is microbit.i2c", one._i2c is microbit.i2c, one is spotpear_parts.i2c(1))
print("address", hex(spotpear_parts.address(spotpear_parts.i2c(1), (0x45, 0x44), "SHT3x")))
try:
    spotpear_parts.i2c(2)
except ValueError as e:
    print(e)
import time

print("time.monotonic", hasattr(time, "monotonic"), "time.time counts from import", 0 <= time.time() < 5)

print("-- busio.SPI over microbit.spi")
spi = busio.SPI(microbit.spi)
print("set up at once", microbit.spi.inits)
spi.configure(baudrate=100000)
spi.configure(baudrate=1000000, polarity=1, phase=1, bits=8)
print("configure", len(microbit.spi.inits), microbit.spi.inits[-1], spi.frequency)
spi.write(b"\x01\x02\x03\x04", start=1, end=3)
print("write", microbit.spi.sent[-1])
rb = bytearray(4)
spi.readinto(rb, start=1, write_value=0x10)
print("readinto", list(rb))
ib = bytearray(4)
spi.write_readinto(b"\x0f\xf0\xaa\x55", ib, in_start=1, out_end=3)
print("write_readinto", list(ib))
busio.SPI(microbit.pin13, MOSI=15)
print("pins", microbit.spi.inits[-1])

print("-- busio.UART over microbit.uart")
uart = busio.UART(microbit.pin1, microbit.pin2, baudrate=115200, parity=busio.UART.Parity.EVEN, timeout=0.05)
print("init", microbit.uart.inits[-1])
print("nothing waiting", uart.in_waiting, uart.read(4), "waited", microbit.clock >= 50)
microbit.uart.rx = b"hello\nworld"
print("in_waiting counts bytes", uart.in_waiting, "left on microbit.uart", microbit.uart.any())
print("read", uart.read(3), "readline", uart.readline(), "in_waiting", uart.in_waiting)
rb = bytearray(8)
start = microbit.clock
print("readinto what came in time", uart.readinto(rb), bytes(rb[:5]), "waited", microbit.clock - start >= 50)
microbit.uart.rx = b"$GPGGA,1"
print("a line not finished", uart.readline(), "in_waiting", uart.in_waiting)
print("write", uart.write(b"abc"), microbit.uart.tx)
microbit.uart.rx = b"junk"
uart.reset_input_buffer()
print("reset", microbit.uart.any())
uart.baudrate = 9600
print("baudrate", microbit.uart.inits[-1][0], uart.baudrate)
uart.deinit()
print("back to USB", microbit.uart.inits[-1])

print("-- digitalio over microbit.pinN")
d = digitalio.DigitalInOut(microbit.pin5)
print("input", d.direction, d.value, microbit.pin5.mode)
d.switch_to_output(value=True)
print("output", d.direction, d.value, microbit.pin5.level, microbit.pin5.mode)
d.value = False
print("low", microbit.pin5.level, d.value)
d.direction = digitalio.Direction.INPUT
d.pull = digitalio.Pull.UP
print("pull", d.pull, microbit.pin5.pull == Pin.PULL_UP)
d.switch_to_input(digitalio.Pull.DOWN)
print("pull down", microbit.pin5.pull == Pin.PULL_DOWN)
d.switch_to_output(value=True, drive_mode=digitalio.DriveMode.OPEN_DRAIN)
print("open drain high lets go", microbit.pin5.mode, microbit.pin5.pull == Pin.NO_PULL, d.value)
d.value = False
print("open drain low drives", microbit.pin5.mode, microbit.pin5.level)
by_number = digitalio.DigitalInOut(12)
print("pin number", by_number._pin is microbit.pin12)

print("-- board")
import board

print("names", board.P0 is microbit.pin0, board.D16 is microbit.pin16, board.SCL is microbit.pin19)
print("SDA SCK MOSI MISO", board.SDA.n, board.SCK.n, board.MOSI.n, board.MISO.n)
print("board.I2C() is I2C #1", board.I2C() is spotpear_parts.i2c(1))
print("board.SPI()", type(board.SPI()) is busio.SPI)
for name in ("P17", "IO6", "LED"):
    try:
        getattr(board, name)
    except AttributeError as e:
        print("no", e)
