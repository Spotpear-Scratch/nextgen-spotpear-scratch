# Siyeenove Pybit robot car (M1C0001) on the BBC micro:bit: pack "pybit" of SpotPear Blocks.
# The register map and what each block does follow Siyeenove's MakeCode extension pxt_pybit 1.0.2
# (https://github.com/siyeenove/pxt_pybit, MIT licence, by the SIYEENOVE team).
# The Pybit's helper chip (STC8H1K08) answers at I2C 0x2A on P19/P20: wheels, headlights, servos, battery.
# The line sensors (P14 P15 P16), the sonar (trig P13, echo P12) and two NeoPixels (P8) are on the pins.
# On a micro:bit this file is written next to main.py.
from microbit import i2c, pin8, pin12, pin13, pin14, pin15, pin16
import machine
import utime


def _w(reg, value):
    i2c.write(0x2A, bytes((reg, min(255, max(0, int(value))))))


def _r(reg):
    i2c.write(0x2A, bytes((reg,)))
    return i2c.read(0x2A, 1)[0]


def _clamp(value, low, high):
    return min(high, max(low, int(value)))


# Wheels: register 5 is the left wheel, 6 the right. 0-100 turns one way, 101-201 the other; the two motors
# face each other, so forward is 101-201 on the left and 0-100 on the right. 0 stops.
def wheel(which, direction, speed):
    speed = _clamp(speed, 0, 100)
    back = direction != 'forward'
    if which != 'right':
        _w(5, speed + 101 if speed and not back else speed)
    if which != 'left':
        _w(6, speed + 101 if speed and back else speed)


def wheel_speeds(left, right):
    left = _clamp(left, -100, 100)
    right = _clamp(right, -100, 100)
    wheel('left', 'forward' if left > 0 else 'backward', abs(left))
    wheel('right', 'forward' if right > 0 else 'backward', abs(right))


def wheel_stop(which):
    wheel(which, 'forward', 0)


def wheel_brake(which, mode):
    # 1: the wheel brakes when it stops, 0: it coasts
    value = 1 if mode == 'brake' else 0
    if which != 'right':
        _w(0x11, value)
    if which != 'left':
        _w(0x12, value)


def wheels_offset(left, right):
    # -10..0 slows a wheel down to match the other; the chip keeps the setting
    _w(3, -_clamp(left, -10, 0))
    utime.sleep_ms(10)
    _w(4, -_clamp(right, -10, 0))
    utime.sleep_ms(10)


def car_go(direction, speed):
    wheel('all', direction, speed)


def car_turn(direction, rate, speed):
    speed = _clamp(speed, 0, 100)
    inner = speed - speed * _clamp(rate, 0, 100) // 100
    wheel('left', 'forward', inner if direction == 'left' else speed)
    wheel('right', 'forward', speed if direction == 'left' else inner)


def car_spin(direction, speed):
    wheel('left', 'backward' if direction == 'left' else 'forward', speed)
    wheel('right', 'forward' if direction == 'left' else 'backward', speed)


def car_stop():
    wheel('all', 'forward', 0)


# Headlights: red, green, blue at 7-9 (left) and 10-12 (right).
def headlights_rgb(which, r, g, b):
    for reg in (7, 10):
        if which == 'all' or which == ('left' if reg == 7 else 'right'):
            _w(reg, r)
            _w(reg + 1, g)
            _w(reg + 2, b)


def headlights(which, color):
    color = int(color)
    headlights_rgb(which, color >> 16 & 255, color >> 8 & 255, color & 255)


def headlights_off():
    headlights_rgb('all', 0, 0, 0)


# The two NeoPixels on P8, made on first use. Colours are scaled by the brightness when they are set.
_np = None
_bright = 100


def _pixels():
    global _np
    if _np is None:
        import neopixel
        _np = neopixel.NeoPixel(pin8, 2)
    return _np


def _rgb(color):
    color = int(color)
    return (
        (color >> 16 & 255) * _bright // 100,
        (color >> 8 & 255) * _bright // 100,
        (color & 255) * _bright // 100,
    )


def pixel(index, color):
    index = int(index)
    if 0 <= index < 2:
        _pixels()[index] = _rgb(color)


def pixels_fill(color):
    np = _pixels()
    np[0] = np[1] = _rgb(color)


def pixels_show():
    _pixels().show()


def pixels_clear():
    _pixels().clear()


def pixels_brightness(percent):
    global _bright
    _bright = _clamp(percent, 0, 100)


# Servos S1-S3 at registers 13-15: 50..250 is the pulse, 0.5 to 2.5 ms.
def servo(index, kind, angle):
    kind = int(kind)
    _w(12 + _clamp(index, 1, 3), 50 + _clamp(angle, 0, kind) * 200 // kind)


def servo_speed(index, speed):
    servo(index, 180, (_clamp(speed, -100, 100) + 100) * 180 // 200)


# Line sensors, left to right on P14 P15 P16, with pull-ups: bit 2 is the left one.
def tracking():
    value = 0
    for pin in (pin14, pin15, pin16):
        pin.set_pull(pin.PULL_UP)
        value = value << 1 | pin.read_digital()
    return value


def tracking_sensor(channel):
    return tracking() >> (2 if channel == 'left' else 1 if channel == 'centre' else 0) & 1


_ping = 0


def sonar(unit='cm'):
    global _ping
    # The sensor answers no ping that follows the last one at once (every other reading is lost): a few ms apart.
    wait = 10 - utime.ticks_diff(utime.ticks_ms(), _ping)
    if wait > 0:
        utime.sleep_ms(wait)
    pin12.read_digital()
    pin13.write_digital(0)
    utime.sleep_us(2)
    pin13.write_digital(1)
    utime.sleep_us(10)
    pin13.write_digital(0)
    # 25 ms: about 4 m there and back
    echo = machine.time_pulse_us(pin12, 1, 25000)
    _ping = utime.ticks_ms()
    if echo < 0:
        return 0
    return echo * 17 // 1000 if unit == 'cm' else echo * 17 * 3937 // 10000000


# Battery: a type register (1: 3 AA, 2: lithium, 0x14: 4 AAA) answers the level in percent; 0x13 the voltage in
# 50 mV steps.
def battery_level(kind='aa3'):
    return min(100, _r(0x14 if kind == 'aaa4' else 2 if kind == 'lithium' else 1))


def battery_voltage():
    return _r(0x13) * 50


def version():
    return 'V' + str(_r(0))
