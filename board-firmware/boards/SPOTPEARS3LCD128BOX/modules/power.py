# power.py - power hold, the speaker amplifier and sleep for the SpotPear S3 LCD 1.28 BOX.
#
# GPIO3 is the power-hold line: the vendor firmware drives it high at boot to keep the battery power
# path latched (the PWR key only starts it) and low to switch the board off (README section 1 and
# 4). GPIO46 (PA_CTRL) enables the speaker amplifier, high = on; it is a strapping pin pulled down at
# reset, so the speaker starts muted. This board has no codec LDO enable: codec_power() is kept for
# spotpear.py's sake and always reports the rail on. Hardware access only through machine.Pin so the
# module runs against tests/fakes/machine.py.
import machine
from micropython import const

HOLD_PIN = const(3)
PA_EN_PIN = const(46)

PA_DEFAULT_ON = False

_hold = None
_pa = None
_hold_on = False
_pa_on = PA_DEFAULT_ON


def _out(num, level):
    return machine.Pin(num, machine.Pin.OUT, value=1 if level else 0)


def hold(on=True):
    """Keep the board powered (True) or let the power path drop (False: the board switches off when
    it runs on the battery). _boot.py calls hold(True) first thing."""
    global _hold, _hold_on
    on = bool(on)
    if _hold is None:
        _hold = _out(HOLD_PIN, on)
    _hold.value(1 if on else 0)
    _hold_on = on
    return on


def held():
    return _hold_on


def power_off():
    """Switch the board off (on battery); on USB power it stays up and this returns False."""
    amplifier(False)
    hold(False)
    return False


def codec_power(on=True):
    """No codec rail switch on this board: the ES8311 is always powered. Kept for the shared API."""
    return True


def codec_powered():
    return True


def amplifier(on=True):
    """Enable (True) or mute (False) the speaker amplifier on GPIO46. Returns the new state."""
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


def lightsleep(ms=None):
    """Light sleep with the amplifier muted; the display and the rest keep their state."""
    was_on = _pa_on
    amplifier(False)
    if ms is None:
        machine.lightsleep()
    else:
        machine.lightsleep(int(ms))
    if was_on:
        amplifier(True)


def deepsleep(ms=None):
    """Deep sleep (a reset on wake-up) with the amplifier muted."""
    all_off()
    if ms is None:
        machine.deepsleep()
    else:
        machine.deepsleep(int(ms))


def reset():
    machine.reset()
