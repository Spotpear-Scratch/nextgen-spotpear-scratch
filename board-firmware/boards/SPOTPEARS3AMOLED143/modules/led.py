# led.py - the user LED on GPIO5 (vendor name BAT_LED_GPIO_PIN, never driven by the vendor demos).
#
# Schematic (README.ESP32-S3-Touch-AMOLED-1.43C.md): LED1 anode on VCC3V3, cathode through R9 10 kOhm
# to GPIO5, so the LED lights when the pin is LOW. The pin is created already high (off): a plain
# Pin(5, OUT) would start low and switch the LED on at import. Flip ACTIVE_HIGH if the bench shows
# the opposite.
import machine
from micropython import const

LED_PIN = const(5)
ACTIVE_HIGH = False

_led = None
_state = False


def _level(on):
    """Pin level for an LED state under the board's polarity."""
    return 1 if (bool(on) == ACTIVE_HIGH) else 0


def _get():
    global _led
    if _led is None:
        _led = machine.Pin(LED_PIN, machine.Pin.OUT, value=_level(False))
    return _led


def set(on):
    """Set the LED; accepts 0/1 or True/False. Returns the new state."""
    global _state
    _state = bool(on)
    _get().value(_level(_state))
    return _state


def on():
    return set(True)


def off():
    return set(False)


def toggle():
    return set(not _state)


def value():
    return _state
