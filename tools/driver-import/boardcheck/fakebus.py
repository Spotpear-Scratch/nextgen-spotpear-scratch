# SPDX-License-Identifier: MIT
# Fake devices for the driver importer's board check (tools/driver-import/boardcheck/run.sh): a generated program
# runs on the board with the real fetched driver and our compatibility layer, against these instead of a sensor.
# setup() points the board's i2c(n) at a fake bus and the DHT driver at a fake reader; restore() undoes it. On the
# micro:bit (boardcheck/run-microbit.sh) setup_microbit() points spotpear_parts' I2C #1 at a fake bus with
# microbit.i2c's interface instead.


def _crc8(data):
    """Sensirion's CRC-8 (polynomial 0x31, start 0xFF)."""
    crc = 0xFF
    for b in data:
        crc ^= b
        for _ in range(8):
            crc = ((crc << 1) ^ 0x31) & 0xFF if crc & 0x80 else (crc << 1) & 0xFF
    return crc


class Registers:
    """A device with an auto-incrementing register pointer: the first byte written selects the register."""

    def __init__(self, regs=None, reads=None):
        self.regs = bytearray(256)
        for reg, value in (regs or {}).items():
            self.regs[reg] = value
        self.reads = reads or {}  # register -> value read whatever was written (status bits)
        self.pointer = 0
        self.writes = 0

    def write(self, data):
        if not data:
            return
        self.pointer = data[0]
        for i, b in enumerate(data[1:]):
            self.regs[(self.pointer + i) & 0xFF] = b
            self.writes += 1

    def read(self, n):
        out = bytearray(n)
        for i in range(n):
            reg = (self.pointer + i) & 0xFF
            out[i] = self.reads.get(reg, self.regs[reg])
        self.pointer = (self.pointer + n) & 0xFF
        return out


def _le16(regs, reg, value):
    regs[reg] = value & 0xFF
    regs[reg + 1] = (value >> 8) & 0xFF


def bme280():
    """A BME280 at 25.08 °C and 1006.53 hPa: the calibration and readings of the BMP280 datasheet's worked
    example (section 8.2), which the BME280 shares for temperature and pressure."""
    regs = {0xD0: 0x60}
    calib = {}
    for i, v in enumerate((27504, 26435, -1000, 36477, -10685, 3024, 2855, 140, -7, 15500, -14600, 6000)):
        _le16(calib, 0x88 + 2 * i, v)
    regs.update(calib)
    # humidity calibration of a real part, and a reading near 50 %
    regs.update({0xA1: 75, 0xE1: 0x6A, 0xE2: 0x01, 0xE3: 0x00, 0xE4: 0x14, 0xE5: 0x23, 0xE6: 0x03, 0xE7: 0x1E})
    adc_p, adc_t, adc_h = 415148, 519888, 0x6A00
    regs.update({0xF7: adc_p >> 12, 0xF8: (adc_p >> 4) & 0xFF, 0xF9: (adc_p & 0xF) << 4})
    regs.update({0xFA: adc_t >> 12, 0xFB: (adc_t >> 4) & 0xFF, 0xFC: (adc_t & 0xF) << 4})
    regs.update({0xFD: adc_h >> 8, 0xFE: adc_h & 0xFF})
    return Registers(regs, {0xF3: 0x00})  # status: never busy


def vl53l0x():
    """A VL53L0X that answers every wait at once and measures 150 mm."""
    regs = {0xC0: 0xEE, 0xC1: 0xAA, 0xC2: 0x10, 0x92: 0x85, 0x1E: 0x00, 0x1F: 150}
    # 0x83: SPAD info ready; 0x13: interrupt status "range ready"; 0x00: the start bit clears at once
    return Registers(regs, {0x83: 0x10, 0x13: 0x07, 0x00: 0x00})


class SHT3x:
    """An SHT31 at 25.0 °C and 50.0 %: single-shot and periodic measurements, the status word, the heater."""

    def __init__(self):
        self.heater = False
        self.reply = b""
        self.commands = []

    def write(self, data):
        if len(data) < 2:
            return
        cmd = (data[0] << 8) | data[1]
        self.commands.append(cmd)
        if cmd == 0x306D:
            self.heater = True
        elif cmd == 0x3066:
            self.heater = False
        elif cmd == 0xF32D:
            word = bytes(((0x20 if self.heater else 0x00), 0x10))
            self.reply = word + bytes((_crc8(word),))
        elif cmd >> 8 in (0x24, 0x2C, 0xE0) or cmd >> 8 in (0x20, 0x21, 0x22, 0x23, 0x27):
            t, h = bytes((0x66, 0x66)), bytes((0x80, 0x00))
            self.reply = t + bytes((_crc8(t),)) + h + bytes((_crc8(h),))

    def read(self, n):
        out = self.reply[:n]
        return bytearray(out + bytes(n - len(out)))


class SSD1306:
    """An SSD1306 that keeps the commands and the pixel bytes it is sent."""

    def __init__(self):
        self.commands = 0
        self.data = 0

    def write(self, data):
        if not data:
            return
        if data[0] == 0x40:
            self.data += len(data) - 1
        else:
            self.commands += 1

    def read(self, n):
        return bytearray(n)


class Bus:
    """machine.I2C's interface over the fake devices: {address: device}."""

    def __init__(self, devices):
        self.devices = devices

    def _dev(self, addr):
        dev = self.devices.get(addr)
        if dev is None:
            raise OSError(19)  # ENODEV, as the ESP32 port raises it
        return dev

    def scan(self):
        return sorted(self.devices)

    def writeto(self, addr, buf, stop=True):
        self._dev(addr).write(bytes(buf))
        return 1

    def writevto(self, addr, vector, stop=True):
        self._dev(addr).write(b"".join(bytes(v) for v in vector))
        return len(vector)

    def readfrom_into(self, addr, buf, stop=True):
        buf[:] = self._dev(addr).read(len(buf))

    def readfrom(self, addr, n, stop=True):
        return bytes(self._dev(addr).read(n))

    def writeto_mem(self, addr, reg, buf, addrsize=8):
        self._dev(addr).write(bytes((reg,)) + bytes(buf))

    def readfrom_mem(self, addr, reg, n, addrsize=8):
        dev = self._dev(addr)
        dev.write(bytes((reg,)))
        return bytes(dev.read(n))

    def readfrom_mem_into(self, addr, reg, buf, addrsize=8):
        buf[:] = self.readfrom_mem(addr, reg, len(buf))


class MicrobitBus:
    """microbit.i2c's interface over the fake devices: {address: device}."""

    def __init__(self, devices):
        self.devices = devices

    def _dev(self, addr):
        dev = self.devices.get(addr)
        if dev is None:
            raise OSError(19)  # ENODEV, as the micro:bit raises it
        return dev

    def scan(self):
        return sorted(self.devices)

    def write(self, addr, buf, repeat=False):
        self._dev(addr).write(bytes(buf))

    def read(self, addr, n, repeat=False):
        return bytes(self._dev(addr).read(n))


_saved = {}
DHT_READINGS = []  # 5-byte frames, one per measure; an Exception is raised instead


def _dht_readinto(pin, buf):
    item = DHT_READINGS.pop(0) if DHT_READINGS else OSError(110)
    if isinstance(item, Exception):
        raise item
    buf[:] = item


def setup(devices):
    """The board's i2c(n) gives one fake bus with these devices; the DHT driver reads DHT_READINGS."""
    import spotpear

    bus = Bus(devices)
    _saved["i2c"] = spotpear.i2c
    spotpear.i2c = lambda n=1: bus
    try:
        import dht

        _saved["dht"] = dht.dht_readinto
        dht.dht_readinto = _dht_readinto
    except ImportError:
        pass
    return bus


def setup_microbit(devices):
    """spotpear_parts' I2C #1 (microbit.i2c) is one fake bus with these devices; the real bus is not used."""
    import spotpear_parts

    bus = MicrobitBus(devices)
    _saved["engine_bus"] = spotpear_parts._engine_bus
    spotpear_parts._engine_bus = lambda n: bus
    return bus


def restore():
    if "i2c" in _saved:
        import spotpear

        spotpear.i2c = _saved.pop("i2c")
    if "engine_bus" in _saved:
        import spotpear_parts

        spotpear_parts._engine_bus = _saved.pop("engine_bus")
    if "dht" in _saved:
        import dht

        dht.dht_readinto = _saved.pop("dht")
