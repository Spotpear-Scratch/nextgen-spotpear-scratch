# BMP280 (pressure, temperature) and AHT20 (humidity, temperature) on an I2C engine of the board
# (pack c3-header-bmp280-aht20, format 2): EnvSensor(i2c) takes the machine.I2C object of the program's
# "enable I2C #n" block (spotpear.i2c(n)); it never constructs a bus itself. Pure MicroPython, uploaded to
# /lib/envsensor.py.
import time
import struct

BMP280_ADDRS = (0x76, 0x77)
AHT20_ADDR = 0x38


class EnvSensor:
    def __init__(self, i2c):
        self.i2c = i2c
        self._bmp = None
        self._aht_ready = False

    def _bmp280(self):
        """Find and configure the BMP280 once; (addr, calibration)."""
        if self._bmp is not None:
            return self._bmp
        i2c = self.i2c
        found = i2c.scan()
        for addr in BMP280_ADDRS:
            if addr in found and i2c.readfrom_mem(addr, 0xD0, 1)[0] == 0x58:
                calib = struct.unpack("<HhhHhhhhhhhh", i2c.readfrom_mem(addr, 0x88, 24))
                i2c.writeto_mem(addr, 0xF4, b"\x27")  # temp x1, pressure x1, normal mode
                i2c.writeto_mem(addr, 0xF5, b"\xa0")  # standby 1000 ms, no filter
                self._bmp = (addr, calib)
                return self._bmp
        raise RuntimeError("BMP280 not found at 0x76 / 0x77 (I2C devices: %s)" % [hex(a) for a in found])

    def _bmp_measure(self):
        addr, c = self._bmp280()
        d = self.i2c.readfrom_mem(addr, 0xF7, 6)
        adc_p = (d[0] << 12) | (d[1] << 4) | (d[2] >> 4)
        adc_t = (d[3] << 12) | (d[4] << 4) | (d[5] >> 4)
        t1, t2, t3, p1, p2, p3, p4, p5, p6, p7, p8, p9 = c
        var1 = (adc_t / 16384.0 - t1 / 1024.0) * t2
        var2 = ((adc_t / 131072.0 - t1 / 8192.0) ** 2) * t3
        t_fine = var1 + var2
        temp = t_fine / 5120.0
        var1 = t_fine / 2.0 - 64000.0
        var2 = var1 * var1 * p6 / 32768.0
        var2 = var2 + var1 * p5 * 2.0
        var2 = var2 / 4.0 + p4 * 65536.0
        var1 = (p3 * var1 * var1 / 524288.0 + p2 * var1) / 524288.0
        var1 = (1.0 + var1 / 32768.0) * p1
        if var1 == 0:
            return temp, 0.0
        p = 1048576.0 - adc_p
        p = (p - var2 / 4096.0) * 6250.0 / var1
        var1 = p9 * p * p / 2147483648.0
        var2 = p * p8 / 32768.0
        p = p + (var1 + var2 + p7) / 16.0
        return temp, p

    def bmp_temperature(self):
        """°C from the BMP280."""
        return round(self._bmp_measure()[0], 2)

    def bmp_pressure(self):
        """Pressure in hPa."""
        return round(self._bmp_measure()[1] / 100.0, 2)

    def bmp_altitude(self, sea_level_hpa=1013.25):
        """Altitude in metres from the barometric formula."""
        return round(44330.0 * (1.0 - (self._bmp_measure()[1] / 100.0 / float(sea_level_hpa)) ** 0.1903), 1)

    def _aht20(self):
        i2c = self.i2c
        if not self._aht_ready:
            time.sleep_ms(40)
            status = i2c.readfrom(AHT20_ADDR, 1)[0]
            if not status & 0x08:
                i2c.writeto(AHT20_ADDR, b"\xbe\x08\x00")
                time.sleep_ms(10)
            self._aht_ready = True
        i2c.writeto(AHT20_ADDR, b"\xac\x33\x00")
        time.sleep_ms(80)
        for _ in range(10):
            d = i2c.readfrom(AHT20_ADDR, 7)
            if not d[0] & 0x80:
                break
            time.sleep_ms(10)
        hum = ((d[1] << 12) | (d[2] << 4) | (d[3] >> 4)) * 100.0 / 1048576.0
        temp = (((d[3] & 0x0F) << 16) | (d[4] << 8) | d[5]) * 200.0 / 1048576.0 - 50.0
        return temp, hum

    def aht_temperature(self):
        """°C from the AHT20."""
        return round(self._aht20()[0], 2)

    def aht_humidity(self):
        """Relative humidity in %."""
        return round(self._aht20()[1], 1)

    def devices(self):
        """The I2C addresses found on the bus, as hex strings."""
        return [hex(a) for a in self.i2c.scan()]
