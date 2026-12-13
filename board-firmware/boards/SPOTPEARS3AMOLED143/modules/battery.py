# battery.py - LiPo voltage / percentage and charger status.
#
# GPIO4 = ADC1 channel 3 behind a 1:2 divider (vendor: calibrated mV x 2, 12 dB attenuation);
# GPIO7 = ETA6098 STAT, open drain, low while charging (vendor bsp_batt_get_status).
import machine
from micropython import const

ADC_PIN = const(4)
STAT_PIN = const(7)
DIVIDER = const(2)

# Open-circuit LiPo curve (mV -> %), interpolated linearly between points.
CURVE = (
    (4200, 100),
    (4100, 90),
    (4000, 80),
    (3900, 60),
    (3800, 40),
    (3700, 20),
    (3600, 10),
    (3500, 5),
    (3300, 0),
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
        if stat is None:
            stat = machine.Pin(STAT_PIN, machine.Pin.IN, machine.Pin.PULL_UP)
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
