# battery.py - Li-ion voltage / percentage for the SpotPear ESP32-S3 AI Dog (WORK IN PROGRESS).
#
# GPIO2 = ADC1 channel 1 behind a 100k / 100k divider with 100 nF to GND (from the pin list's picture), so the
# battery is twice the pin voltage. One Li-ion cell, 3.0..4.2 V. No charger status pin is known on this board:
# is_charging() answers False. The S3 BOX's curve and code otherwise.
import machine
from micropython import const

ADC_PIN = const(2)
STAT_PIN = None
DIVIDER = const(2)  # TO VERIFY on the real dog: against a multimeter on the cell

# Open-circuit LiPo curve (mV -> %), interpolated linearly between points (same as the AMOLED's).
CURVE = (
    (4200, 100),
    (4100, 90),
    (4000, 80),
    (3900, 60),
    (3800, 40),
    (3700, 20),
    (3600, 10),
    (3500, 5),
    (3300, 2),
    (3000, 0),
)


def percent_from_mv(mv):
    """Map a battery voltage in mV to 0..100 using CURVE."""
    if mv >= CURVE[0][0]:
        return 100
    if mv <= CURVE[-1][0]:
        return 0
    for i in range(len(CURVE) - 1):
        v_hi, p_hi = CURVE[i]
        v_lo, p_lo = CURVE[i + 1]
        if v_lo <= mv <= v_hi:
            return p_lo + (mv - v_lo) * (p_hi - p_lo) // (v_hi - v_lo)
    return 0


class Battery:
    def __init__(self, adc=None, stat=None):
        if adc is None:
            adc = machine.ADC(machine.Pin(ADC_PIN), atten=machine.ADC.ATTN_11DB)
        self._adc = adc
        self._stat = stat

    def voltage_mv(self, samples=8):
        total = 0
        for _ in range(samples):
            total += self._adc.read_uv()
        return (total // samples) * DIVIDER // 1000

    def voltage(self, samples=8):
        return self.voltage_mv(samples) / 1000

    def percent(self, samples=8):
        return percent_from_mv(self.voltage_mv(samples))

    def is_charging(self):
        """No STAT line on this board: unknown, reported as not charging."""
        if self._stat is None:
            return False
        return self._stat.value() == 0


_bat = None


def _get():
    global _bat
    if _bat is None:
        _bat = Battery()
    return _bat


def voltage_mv():
    return _get().voltage_mv()


def voltage():
    return _get().voltage()


def percent():
    return _get().percent()


def is_charging():
    return _get().is_charging()
