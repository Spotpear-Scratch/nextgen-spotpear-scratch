# LED strip driver of the example-led-strip pack: a WS2812 / NeoPixel chain on one GPIO pin.
# Uploaded to /lib/ledstrip.py with the program; the blocks call the functions below.
import machine
import neopixel

_strip = None


def strip_init(pin, count):
    global _strip
    _strip = neopixel.NeoPixel(machine.Pin(int(pin), machine.Pin.OUT), int(count))
    strip_clear()


def _rgb(color):
    color = int(color)
    return ((color >> 16) & 0xFF, (color >> 8) & 0xFF, color & 0xFF)


def strip_set(index, color):
    if _strip is not None and 0 <= int(index) < len(_strip):
        _strip[int(index)] = _rgb(color)


def strip_fill(color):
    if _strip is not None:
        _strip.fill(_rgb(color))


def strip_show():
    if _strip is not None:
        _strip.write()


def strip_clear():
    if _strip is not None:
        _strip.fill((0, 0, 0))
        _strip.write()


def strip_count():
    return 0 if _strip is None else len(_strip)
