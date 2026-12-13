# es7210.py - Everest ES7210 four-channel microphone ADC (I2C 0x40); this board wires MIC1/MIC2.
#
# Register sequence transcribed from esp_codec_dev 1.5.4 (device/es7210/es7210.c: es7210_open,
# es7210_set_fs, es7210_start, es7210_stop, es7210_mic_select, get_db) for the board's use: I2S
# slave (the ESP32 drives BCLK/LRCK/MCLK, so the internal clock dividers stay untouched), 16-bit,
# I2S format, MIC1+MIC2, analog gain 30 dB. The mute bits are from esp-adf's es7210 driver.
from micropython import const

ADDR = const(0x40)

REG00_RESET = const(0x00)
REG01_CLOCK_OFF = const(0x01)
REG02_MAINCLK = const(0x02)
REG03_MASTER_CLK = const(0x03)
REG04_LRCK_DIVH = const(0x04)
REG05_LRCK_DIVL = const(0x05)
REG06_POWER_DOWN = const(0x06)
REG07_OSR = const(0x07)
REG08_MODE = const(0x08)
REG09_TIME0 = const(0x09)
REG0A_TIME1 = const(0x0A)
REG11_SDP1 = const(0x11)
REG12_SDP2 = const(0x12)
REG13_AUTOMUTE = const(0x13)
REG14_ADC34_MUTE = const(0x14)
REG15_ADC12_MUTE = const(0x15)
REG20_ADC34_HPF2 = const(0x20)
REG21_ADC34_HPF1 = const(0x21)
REG22_ADC12_HPF1 = const(0x22)
REG23_ADC12_HPF2 = const(0x23)
REG40_ANALOG = const(0x40)
REG41_MIC12_BIAS = const(0x41)
REG42_MIC34_BIAS = const(0x42)
REG43_MIC1_GAIN = const(0x43)
REG44_MIC2_GAIN = const(0x44)
REG45_MIC3_GAIN = const(0x45)
REG46_MIC4_GAIN = const(0x46)
REG47_MIC1_POWER = const(0x47)
REG48_MIC2_POWER = const(0x48)
REG49_MIC3_POWER = const(0x49)
REG4A_MIC4_POWER = const(0x4A)
REG4B_MIC12_POWER = const(0x4B)
REG4C_MIC34_POWER = const(0x4C)
REGFD_CHIP_ID1 = const(0xFD)
REGFE_CHIP_ID2 = const(0xFE)

MIC1 = const(0x01)
MIC2 = const(0x02)
MIC3 = const(0x04)
MIC4 = const(0x08)

# Gain register codes (es7210_gain_value_t): 0..11 = 0..33 dB in 3 dB steps, then 34.5/36/37.5 dB.
GAIN_DB = (0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 34.5, 36, 37.5)


def gain_code(db):
    """esp_codec_dev get_db(): nearest register code for a gain in dB."""
    db += 0.5
    if db < 33:
        return 0 if db < 3 else int(db // 3)
    if db < 34.5:
        return 10
    if db < 36:
        return 12
    if db < 37:
        return 13
    return 14


class ES7210:
    def __init__(self, i2c, addr=ADDR, mics=MIC1 | MIC2, gain_db=30):
        self.i2c = i2c
        self.addr = addr
        self.mics = mics if mics else (MIC1 | MIC2)
        self.gain = gain_code(gain_db)
        self.off_reg = 0x3F
        self.rate = 0
        self.bits = 16
        self.running = False
        self._b1 = bytearray(1)

    # ---- register access -----------------------------------------------------------------------
    def _w(self, reg, val):
        self._b1[0] = val & 0xFF
        self.i2c.writeto_mem(self.addr, reg, self._b1)

    def _r(self, reg):
        return self.i2c.readfrom_mem(self.addr, reg, 1)[0]

    def _u(self, reg, mask, val):
        v = self._r(reg)
        v = (v & ~mask) | (val & mask)
        self._w(reg, v)

    def chip_id(self):
        return (self._r(REGFD_CHIP_ID1), self._r(REGFE_CHIP_ID2))  # expect (0x72, 0x10)

    def _tdm(self):
        n = 0
        for m in (MIC1, MIC2, MIC3, MIC4):
            if self.mics & m:
                n += 1
        return n >= 3

    def _mic_select(self):
        w, u = self._w, self._u
        for i in range(4):
            u(REG43_MIC1_GAIN + i, 0x10, 0x00)
        w(REG4B_MIC12_POWER, 0xFF)
        w(REG4C_MIC34_POWER, 0xFF)
        if self.mics & MIC1:
            u(REG01_CLOCK_OFF, 0x0B, 0x00)
            w(REG4B_MIC12_POWER, 0x00)
            u(REG43_MIC1_GAIN, 0x10, 0x10)
            u(REG43_MIC1_GAIN, 0x0F, self.gain)
        if self.mics & MIC2:
            u(REG01_CLOCK_OFF, 0x0B, 0x00)
            w(REG4B_MIC12_POWER, 0x00)
            u(REG44_MIC2_GAIN, 0x10, 0x10)
            u(REG44_MIC2_GAIN, 0x0F, self.gain)
        if self.mics & MIC3:
            u(REG01_CLOCK_OFF, 0x15, 0x00)
            w(REG4C_MIC34_POWER, 0x00)
            u(REG45_MIC3_GAIN, 0x10, 0x10)
            u(REG45_MIC3_GAIN, 0x0F, self.gain)
        if self.mics & MIC4:
            u(REG01_CLOCK_OFF, 0x15, 0x00)
            w(REG4C_MIC34_POWER, 0x00)
            u(REG46_MIC4_GAIN, 0x10, 0x10)
            u(REG46_MIC4_GAIN, 0x0F, self.gain)
        w(REG12_SDP2, 0x02 if self._tdm() else 0x00)

    # ---- bring-up ------------------------------------------------------------------------------
    def open(self):
        """es7210_open in slave mode: reset, timing, HPF quick setup, analog power, bias, mics."""
        w, u = self._w, self._u
        w(REG00_RESET, 0xFF)
        w(REG00_RESET, 0x41)
        w(REG01_CLOCK_OFF, 0x3F)
        w(REG09_TIME0, 0x30)
        w(REG0A_TIME1, 0x30)
        w(REG23_ADC12_HPF2, 0x2A)
        w(REG22_ADC12_HPF1, 0x0A)
        w(REG20_ADC34_HPF2, 0x0A)
        w(REG21_ADC34_HPF1, 0x2A)
        u(REG08_MODE, 0x01, 0x00)  # slave
        w(REG40_ANALOG, 0x43)  # vdda 3.3 V, VMID 5 kOhm start
        w(REG41_MIC12_BIAS, 0x70)  # 2.87 V
        w(REG42_MIC34_BIAS, 0x70)
        w(REG07_OSR, 0x20)
        w(REG02_MAINCLK, 0xC1)  # dll on, clear state
        self._mic_select()
        self.set_gain_code(self.gain)
        self.off_reg = self._r(REG01_CLOCK_OFF)

    def set_fs(self, rate=16000, bits=16):
        """es7210_set_fs: word length + I2S format. Clock dividers are the master's job (slave)."""
        w, r = self._w, self._r
        v = r(REG11_SDP1) & 0x1F
        if bits == 24:
            v |= 0x00
        elif bits == 32:
            v |= 0x80
        else:
            v |= 0x60
        w(REG11_SDP1, v)
        w(REG11_SDP1, r(REG11_SDP1) & 0xFC)  # I2S format
        self.rate = rate
        self.bits = bits

    def start(self):
        """es7210_start: clocks on, mic power, then release reset."""
        w = self._w
        w(REG01_CLOCK_OFF, self.off_reg)
        w(REG06_POWER_DOWN, 0x00)
        w(REG40_ANALOG, 0x43)
        w(REG47_MIC1_POWER, 0x08)
        w(REG48_MIC2_POWER, 0x08)
        w(REG49_MIC3_POWER, 0x08)
        w(REG4A_MIC4_POWER, 0x08)
        self._mic_select()
        w(REG40_ANALOG, 0x43)
        w(REG00_RESET, 0x71)
        w(REG00_RESET, 0x41)
        self.running = True

    def stop(self):
        w = self._w
        w(REG47_MIC1_POWER, 0xFF)
        w(REG48_MIC2_POWER, 0xFF)
        w(REG49_MIC3_POWER, 0xFF)
        w(REG4A_MIC4_POWER, 0xFF)
        w(REG4B_MIC12_POWER, 0xFF)
        w(REG4C_MIC34_POWER, 0xFF)
        w(REG40_ANALOG, 0xC0)
        w(REG01_CLOCK_OFF, 0x7F)
        w(REG06_POWER_DOWN, 0x07)
        self.running = False

    def init(self, rate=16000, bits=16):
        self.open()
        self.set_fs(rate, bits)
        self.start()
        return self

    # ---- controls ------------------------------------------------------------------------------
    def set_gain_code(self, code):
        self.gain = code & 0x0F
        for reg in (REG43_MIC1_GAIN, REG44_MIC2_GAIN, REG45_MIC3_GAIN, REG46_MIC4_GAIN):
            self._u(reg, 0x0F, self.gain)
        return GAIN_DB[self.gain]

    def set_gain(self, db):
        return self.set_gain_code(gain_code(db))

    def mute(self, on=True):
        v = 0x03 if on else 0x00
        self._u(REG14_ADC34_MUTE, 0x03, v)
        self._u(REG15_ADC12_MUTE, 0x03, v)
