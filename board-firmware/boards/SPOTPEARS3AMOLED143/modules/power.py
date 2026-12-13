# power.py - power rails and sleep for the SpotPear S3 AMOLED 1.43 board.
#
# GPIO18 (CODEC_EN) is the enable of the RT9193 LDO that makes the audio 3.3 V rail (A3V3) for the
# ES8311, the ES7210 and the mic bias; R18 10 kOhm pulls it up, so the codecs are powered from
# power-up and only a low level switches them off. GPIO46 (AUDIOCTR) is the NS4150B amplifier's
# CTRL pin; R32 10 kOhm pulls it down, so the speaker is muted until it is driven high. Both
# facts come from the schematic (README.ESP32-S3-Touch-AMOLED-1.43C.md); the vendor demos never
# touch GPIO18 and drive GPIO46 through esp_codec_dev's pa_pin. Hardware access only through
# machine.Pin so the module runs against tests/fakes/machine.py.
import machine
from micropython import const

LDO_EN_PIN = const(18)
PA_EN_PIN = const(46)

# Level the pull resistors give each pin before it is driven (schematic).
LDO_DEFAULT_ON = True
PA_DEFAULT_ON = False

_ldo = None
_pa = None
_codec_on = LDO_DEFAULT_ON
_pa_on = PA_DEFAULT_ON


def _out(num, level):
    return machine.Pin(num, machine.Pin.OUT, value=1 if level else 0)


def codec_power(on=True):
    """Switch the audio rail (codec LDO). Returns the new state. Waits 10 ms after a switch-on
    so the codecs' supplies settle before the first I2C access."""
    global _ldo, _codec_on
    on = bool(on)
    first = _ldo is None
    if first:
        # Take the pin over at its pulled-up level, then move it: no glitch on the rail.
        _ldo = _out(LDO_EN_PIN, LDO_DEFAULT_ON)
    _ldo.value(1 if on else 0)
    if on and (first or not _codec_on):
        # The first call cannot know the rail's history (a program before a soft reset may have
        # switched it off; the pin keeps its level), so it always waits.
        import time

        time.sleep_ms(10)
    _codec_on = on
    return on


def codec_powered():
    return _codec_on


def amplifier(on=True):
    """Enable (True) or mute (False) the NS4150B amplifier on GPIO46. Returns the new state."""
    global _pa, _pa_on
    on = bool(on)
    if _pa is None:
        _pa = _out(PA_EN_PIN, PA_DEFAULT_ON)
    _pa.value(1 if on else 0)
    _pa_on = on
    return on


def amplifier_on():
    return _pa_on


def all_off():
    amplifier(False)
    codec_power(False)


def lightsleep(ms=None):
    """Light sleep with the amplifier muted; the display and codec keep their state."""
    amplifier(False)
    if ms is None:
        machine.lightsleep()
    else:
        machine.lightsleep(ms)


def deepsleep(ms=None):
    """Deep sleep with everything off. The board restarts on wake-up."""
    all_off()
    if ms is None:
        machine.deepsleep()
    else:
        machine.deepsleep(ms)


def reset():
    machine.reset()


def soft_reset():
    machine.soft_reset()
