# es8311.py - Everest ES8311 mono codec (I2C 0x18) for playback through the NS4150 amplifier.
#
# Register sequence transcribed from esp_codec_dev 1.5.4 (device/es8311/es8311.c: es8311_open,
# es8311_set_fs, es8311_start, es8311_suspend, es8311_set_vol, es8311_set_mute) for the board's
# configuration: I2S slave, MCLK from the ESP32 (256 x fs), no clock inversion, analog mic input,
# internal DAC reference on. The codec LDO (power.codec_power) must be on before init().
#
# Hardware access only through the machine.I2C object passed in (readfrom_mem / writeto_mem) and an
# optional pa(bool) callable for the amplifier enable, so the driver runs against fakes.
from micropython import const

ADDR = const(0x18)

REG00_RESET = const(0x00)
REG01_CLK = const(0x01)
REG02_CLK = const(0x02)
REG03_CLK = const(0x03)
REG04_CLK = const(0x04)
REG05_CLK = const(0x05)
REG06_CLK = const(0x06)
REG07_CLK = const(0x07)
REG08_CLK = const(0x08)
REG09_SDPIN = const(0x09)
REG0A_SDPOUT = const(0x0A)
REG0B_SYS = const(0x0B)
REG0C_SYS = const(0x0C)
REG0D_SYS = const(0x0D)
REG0E_SYS = const(0x0E)
REG10_SYS = const(0x10)
REG11_SYS = const(0x11)
REG12_SYS = const(0x12)
REG13_SYS = const(0x13)
REG14_SYS = const(0x14)
REG15_ADC = const(0x15)
REG16_ADC = const(0x16)
REG17_ADC = const(0x17)
REG1B_ADC = const(0x1B)
REG1C_ADC = const(0x1C)
REG31_DAC = const(0x31)
REG32_DAC = const(0x32)
REG37_DAC = const(0x37)
REG44_GPIO = const(0x44)
REG45_GP = const(0x45)
REGFD_CHIP_ID1 = const(0xFD)
REGFE_CHIP_ID2 = const(0xFE)

# Volume range of the DAC register 0x32 (esp_codec_dev vol_range): 0x00 = -95.5 dB, 0xFF = +32 dB,
# i.e. 2 steps per dB. esp_codec_dev's default percent curve is linear 0% -> -50 dB, 100% -> 0 dB
# and the driver subtracts the hardware gain (pa_gain 6 dB on this board) before writing.
VOL_MIN_DB = -95.5
VOL_MAX_DB = 32.0
DEFAULT_HW_GAIN_DB = 6.0

# Clock coefficients (esp_codec_dev coeff_div), keyed by (mclk, rate):
# (pre_div, pre_multi, adc_div, dac_div, fs_mode, lrck_h, lrck_l, bclk_div, adc_osr, dac_osr)
COEFF = {
    (2048000, 8000): (1, 1, 1, 1, 0, 0x00, 0xFF, 4, 0x10, 0x20),
    (2822400, 11025): (1, 1, 1, 1, 0, 0x00, 0xFF, 4, 0x10, 0x20),
    (3072000, 12000): (1, 1, 1, 1, 0, 0x00, 0xFF, 4, 0x10, 0x20),
    (4096000, 16000): (1, 1, 1, 1, 0, 0x00, 0xFF, 4, 0x10, 0x20),
    (5644800, 22050): (1, 1, 1, 1, 0, 0x00, 0xFF, 4, 0x10, 0x10),
    (6144000, 24000): (1, 1, 1, 1, 0, 0x00, 0xFF, 4, 0x10, 0x10),
    (8192000, 32000): (1, 1, 1, 1, 0, 0x00, 0xFF, 4, 0x10, 0x10),
    (11289600, 44100): (1, 1, 1, 1, 0, 0x00, 0xFF, 4, 0x10, 0x10),
    (12288000, 48000): (1, 1, 1, 1, 0, 0x00, 0xFF, 4, 0x10, 0x10),
    (12288000, 8000): (6, 1, 1, 1, 0, 0x00, 0xFF, 4, 0x10, 0x20),
    (12288000, 16000): (3, 1, 1, 1, 0, 0x00, 0xFF, 4, 0x10, 0x20),
    (12288000, 32000): (3, 2, 1, 1, 0, 0x00, 0xFF, 4, 0x10, 0x10),
}

_PRE_MULTI_CODE = {1: 0, 2: 1, 4: 2, 8: 3}

MIC_GAIN_STEPS = (0, 6, 12, 18, 24, 30, 36, 42)  # register 0x16 index


def volume_db_to_reg(db):
    """DAC volume register for a dB value (esp_codec_dev_vol_calc_reg with the ES8311 range)."""
    if db >= VOL_MAX_DB:
        return 0xFF
    if db <= VOL_MIN_DB:
        return 0x00
    ratio = (0xFF - 0x00) / (VOL_MAX_DB - VOL_MIN_DB)
    return int((db - VOL_MIN_DB) * ratio)


def volume_percent_to_db(percent):
    """esp_codec_dev default curve: 0 -> -50 dB, 100 -> 0 dB, linear."""
    if percent <= 0:
        return -50.0
    if percent >= 100:
        return 0.0
    return -50.0 + percent * 0.5


def volume_reg(percent, hw_gain_db=DEFAULT_HW_GAIN_DB):
    """Register value for a 0..100 volume. 0 always maps to the -95.5 dB floor (silence)."""
    if percent <= 0:
        return 0
    return volume_db_to_reg(volume_percent_to_db(percent) - hw_gain_db)


class ES8311:
    def __init__(self, i2c, addr=ADDR, pa=None, hw_gain_db=DEFAULT_HW_GAIN_DB, mclk_div=256):
        self.i2c = i2c
        self.addr = addr
        self._pa = pa
        self.hw_gain_db = hw_gain_db
        self.mclk_div = mclk_div
        self.rate = 0
        self.bits = 16
        self.volume = 0
        self.muted = False
        self.running = False
        self._b1 = bytearray(1)

    # ---- register access -----------------------------------------------------------------------
    def _w(self, reg, val):
        self._b1[0] = val & 0xFF
        self.i2c.writeto_mem(self.addr, reg, self._b1)

    def _r(self, reg):
        return self.i2c.readfrom_mem(self.addr, reg, 1)[0]

    def _pa_set(self, on):
        if self._pa is not None:
            self._pa(bool(on))

    def chip_id(self):
        return (self._r(REGFD_CHIP_ID1), self._r(REGFE_CHIP_ID2))  # expect (0x83, 0x11)

    # ---- bring-up ------------------------------------------------------------------------------
    def open(self):
        """es8311_open: slave mode, MCLK from pad, no inversion, DAC reference on, PA enabled."""
        w = self._w
        w(REG44_GPIO, 0x08)  # I2C noise immunity, written twice on purpose (first write may fail)
        w(REG44_GPIO, 0x08)
        w(REG01_CLK, 0x30)
        w(REG02_CLK, 0x00)
        w(REG03_CLK, 0x10)
        w(REG16_ADC, 0x24)
        w(REG04_CLK, 0x10)
        w(REG05_CLK, 0x00)
        w(REG0B_SYS, 0x00)
        w(REG0C_SYS, 0x00)
        w(REG10_SYS, 0x1F)
        w(REG11_SYS, 0x7F)
        w(REG00_RESET, 0x80)
        w(REG00_RESET, self._r(REG00_RESET) & 0xBF)  # slave mode
        w(REG01_CLK, 0x3F)  # MCLK from pad (bit7 clear), not inverted (bit6 clear)
        w(REG06_CLK, self._r(REG06_CLK) & ~0x20)  # SCLK not inverted
        w(REG13_SYS, 0x10)
        w(REG1B_ADC, 0x0A)
        w(REG1C_ADC, 0x6A)
        w(REG44_GPIO, 0x58)  # internal reference (ADCL + DACR)
        self._pa_set(True)

    def set_fs(self, rate=16000, bits=16):
        """es8311_set_fs: word length, I2S format, clock dividers for MCLK = rate * mclk_div."""
        mclk = rate * self.mclk_div
        c = COEFF.get((mclk, rate))
        if c is None:
            raise ValueError("unsupported sample rate %d (mclk %d)" % (rate, mclk))
        w, r = self._w, self._r
        # bits per sample
        dac = r(REG09_SDPIN)
        adc = r(REG0A_SDPOUT)
        if bits == 24:
            dac &= ~0x1C
            adc &= ~0x1C
        elif bits == 32:
            dac |= 0x10
            adc |= 0x10
        else:
            dac |= 0x0C
            adc |= 0x0C
        w(REG09_SDPIN, dac)
        w(REG0A_SDPOUT, adc)
        # I2S (Philips) format
        w(REG09_SDPIN, r(REG09_SDPIN) & 0xFC)
        w(REG0A_SDPOUT, r(REG0A_SDPOUT) & 0xFC)
        # clocks
        pre_div, pre_multi, adc_div, dac_div, fs_mode, lrck_h, lrck_l, bclk_div, adc_osr, dac_osr = c
        v = r(REG02_CLK) & 0x07
        v |= (pre_div - 1) << 5
        v |= _PRE_MULTI_CODE[pre_multi] << 3
        w(REG02_CLK, v)
        w(REG05_CLK, ((adc_div - 1) << 4) | (dac_div - 1))
        w(REG03_CLK, (r(REG03_CLK) & 0x80) | (fs_mode << 6) | adc_osr)
        w(REG04_CLK, (r(REG04_CLK) & 0x80) | dac_osr)
        w(REG07_CLK, (r(REG07_CLK) & 0xC0) | lrck_h)
        w(REG08_CLK, lrck_l)
        v = r(REG06_CLK) & 0xE0
        v |= (bclk_div - 1) if bclk_div < 19 else bclk_div
        w(REG06_CLK, v)
        self.rate = rate
        self.bits = bits

    def start(self):
        """es8311_start for DAC+ADC ("both") mode, analog microphone."""
        w, r = self._w, self._r
        w(REG00_RESET, 0x80)
        w(REG01_CLK, 0x3F)
        dac = r(REG09_SDPIN) & 0xBF
        adc = r(REG0A_SDPOUT) & 0xBF
        w(REG09_SDPIN, dac)  # bit6 clear: DAC serial port on
        w(REG0A_SDPOUT, adc)  # bit6 clear: ADC serial port on
        w(REG17_ADC, 0xBF)
        w(REG0E_SYS, 0x02)
        w(REG12_SYS, 0x00)
        w(REG14_SYS, 0x1A)
        w(REG14_SYS, r(REG14_SYS) & ~0x40)  # analog mic (not DMIC)
        w(REG0D_SYS, 0x01)
        w(REG15_ADC, 0x40)
        w(REG37_DAC, 0x08)
        w(REG45_GP, 0x00)
        self._pa_set(True)
        self.running = True

    def suspend(self):
        """es8311_suspend: power everything down and mute the amplifier."""
        w = self._w
        self._pa_set(False)
        w(REG32_DAC, 0x00)
        w(REG17_ADC, 0x00)
        w(REG0E_SYS, 0xFF)
        w(REG12_SYS, 0x02)
        w(REG14_SYS, 0x00)
        w(REG0D_SYS, 0xFA)
        w(REG15_ADC, 0x00)
        w(REG02_CLK, 0x10)
        w(REG00_RESET, 0x00)
        w(REG00_RESET, 0x1F)
        w(REG01_CLK, 0x30)
        w(REG01_CLK, 0x00)
        w(REG45_GP, 0x00)
        w(REG0D_SYS, 0xFC)
        w(REG02_CLK, 0x00)
        self.running = False

    stop = suspend

    def init(self, rate=16000, bits=16, volume=None):
        """open + set_fs + start, then apply the volume (default: keep the last one, or 60)."""
        self.open()
        self.set_fs(rate, bits)
        self.start()
        self.set_volume(self.volume if volume is None and self.volume else (60 if volume is None else volume))
        return self

    # ---- controls ------------------------------------------------------------------------------
    def set_volume(self, percent):
        percent = max(0, min(100, int(percent)))
        self.volume = percent
        self._w(REG32_DAC, volume_reg(percent, self.hw_gain_db))
        return percent

    def set_volume_db(self, db):
        self._w(REG32_DAC, volume_db_to_reg(db - self.hw_gain_db))

    def mute(self, on=True):
        v = self._r(REG31_DAC)
        if on:
            v |= 0x60
        else:
            v &= ~0x60
        self._w(REG31_DAC, v)
        self.muted = bool(on)

    def set_mic_gain(self, db):
        """ES8311's own analog mic input (unused on this board; the ES7210 does the mics)."""
        idx = 0
        for i, step in enumerate(MIC_GAIN_STEPS):
            if db >= step:
                idx = i
        self._w(REG16_ADC, idx)
        return MIC_GAIN_STEPS[idx]

    def dump(self):
        return {r: self._r(r) for r in range(0x00, 0x46)}
