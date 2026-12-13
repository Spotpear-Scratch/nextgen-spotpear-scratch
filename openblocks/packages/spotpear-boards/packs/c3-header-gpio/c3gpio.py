# GPIO helpers for the SpotPear C3 MiniTV header (pack c3-header-gpio). Pins are the header's logical ids
# or silk names (spotpear.pin_gpio); uploaded to /lib/c3gpio.py with the program.
import machine
import time
from spotpear import pin_gpio

_state = {}


def _gpio(pin):
    return pin_gpio(pin)


def gpio_toggle(pin):
    gpio = _gpio(pin)
    level = 0 if _state.get(gpio, 0) else 1
    machine.Pin(gpio, machine.Pin.OUT).value(level)
    _state[gpio] = level
    return level


def gpio_pulse(pin, ms, level=1):
    gpio = _gpio(pin)
    p = machine.Pin(gpio, machine.Pin.OUT)
    p.value(int(level))
    time.sleep_ms(int(ms))
    p.value(0 if int(level) else 1)
    _state[gpio] = 0 if int(level) else 1


def gpio_read_pullup(pin):
    """0 when the pin is pulled to GND (a button pressed), 1 when released."""
    return machine.Pin(_gpio(pin), machine.Pin.IN, machine.Pin.PULL_UP).value()


def gpio_pressed(pin):
    return gpio_read_pullup(pin) == 0


def gpio_pulse_length(pin, level=1, timeout_ms=1000):
    """Length in microseconds of the next pulse at `level`, -1 when none came within the timeout."""
    p = machine.Pin(_gpio(pin), machine.Pin.IN)
    return machine.time_pulse_us(p, int(level), int(timeout_ms) * 1000)
