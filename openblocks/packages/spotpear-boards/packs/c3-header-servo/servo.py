# Hobby servos on a header pin (pack c3-header-servo): 50 Hz PWM, 0.5..2.5 ms pulses for 0..180 degrees.
# Pins are the header's logical ids or silk names (spotpear.pin_gpio). Uploaded to /lib/servo.py.
import machine
from spotpear import pin_gpio

FREQ = 50
MIN_US = 500
MAX_US = 2500

_pwm = {}


def _gpio(pin):
    return pin_gpio(pin)


def _channel(pin):
    gpio = _gpio(pin)
    p = _pwm.get(gpio)
    if p is None:
        p = machine.PWM(machine.Pin(gpio), freq=FREQ)
        _pwm[gpio] = p
    return p


def servo_pulse(pin, us):
    """Drive a pulse width in microseconds (500..2500)."""
    us = min(MAX_US, max(MIN_US, int(us)))
    _channel(pin).duty_u16(int(us * 65535 // (1000000 // FREQ)))
    return us


def servo_angle(pin, angle):
    """Move to 0..180 degrees."""
    angle = min(180, max(0, float(angle)))
    return servo_pulse(pin, MIN_US + (MAX_US - MIN_US) * angle / 180.0)


def servo_off(pin):
    """Stop the pulses (the servo relaxes)."""
    gpio = _gpio(pin)
    p = _pwm.pop(gpio, None)
    if p is not None:
        p.deinit()
