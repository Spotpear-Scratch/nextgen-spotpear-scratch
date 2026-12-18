# power.py - sleep and restart for the SpotPear ESP32-S3 AI Dog (WORK IN PROGRESS).
#
# No power-hold line, codec rail or amplifier enable is known on this board (README.ESP32-S3-AI-Dog.md, open
# questions): the NS4168's CTRL pin may be wired to a GPIO that switches it off, which would go in amplifier().
# The leg servos are let go before any sleep, so a sleeping dog draws no holding current. Hardware access only
# through machine so the module runs against tests/fakes/machine.py.
import machine


def codec_power(on=True):
    """No codec on this board (the NS4168 takes I2S directly): always on. Kept for the shared API."""
    return True


def codec_powered():
    return True


def amplifier(on=True):
    """No amplifier enable line is known (TO VERIFY on the real dog: the NS4168's CTRL pin); reports on."""
    return True


def amplifier_on():
    return True


def all_off():
    """Let the legs go (the servos stop holding)."""
    try:
        import dog

        dog.relax(0)
    except Exception:
        pass


def lightsleep(ms=None):
    """Light sleep with the legs let go; the display keeps its picture."""
    all_off()
    if ms is None:
        machine.lightsleep()
    else:
        machine.lightsleep(int(ms))


def deepsleep(ms=None):
    """Deep sleep (a reset on wake-up) with the legs let go."""
    all_off()
    if ms is None:
        machine.deepsleep()
    else:
        machine.deepsleep(int(ms))


def reset():
    machine.reset()
