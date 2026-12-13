# WS2812 / NeoPixel chains on a header pin (pack c3-header-neopixel), over the frozen `neopixel` module.
# Pins are the header's logical ids or silk names (spotpear.pin_gpio). Uploaded to /lib/pixels.py.
import machine
import neopixel
from spotpear import pin_gpio

_np = None
_brightness = 255


def _gpio(pin):
    return pin_gpio(pin)


def _rgb(color):
    color = int(color)
    return ((color >> 16) & 0xFF, (color >> 8) & 0xFF, color & 0xFF)


def _scaled(rgb):
    return tuple(c * _brightness // 255 for c in rgb)


def px_init(pin, count):
    global _np
    _np = neopixel.NeoPixel(machine.Pin(_gpio(pin), machine.Pin.OUT), int(count))
    px_clear()


def _strip():
    if _np is None:
        raise RuntimeError("use the 'NeoPixels on pin' block first")
    return _np


def px_set(index, color):
    np = _strip()
    index = int(index)
    if 0 <= index < len(np):
        np[index] = _scaled(_rgb(color))


def px_fill(color):
    _strip().fill(_scaled(_rgb(color)))


def px_show():
    _strip().write()


def px_clear():
    np = _strip()
    np.fill((0, 0, 0))
    np.write()


def px_brightness(percent):
    global _brightness
    _brightness = min(255, max(0, int(float(percent) * 255 / 100)))


def px_count():
    return 0 if _np is None else len(_np)


def px_wheel(pos):
    """A colour of the rainbow, pos 0..255, as 0xRRGGBB."""
    pos = int(pos) & 0xFF
    if pos < 85:
        r, g, b = 255 - pos * 3, pos * 3, 0
    elif pos < 170:
        pos -= 85
        r, g, b = 0, 255 - pos * 3, pos * 3
    else:
        pos -= 170
        r, g, b = pos * 3, 0, 255 - pos * 3
    return (r << 16) | (g << 8) | b


def px_rainbow(offset=0):
    np = _strip()
    n = len(np)
    for i in range(n):
        np[i] = _scaled(_rgb(px_wheel((i * 256 // max(1, n) + int(offset)) & 0xFF)))
    np.write()


def px_shift(steps=1):
    np = _strip()
    n = len(np)
    if n == 0:
        return
    steps = int(steps) % n
    pixels = [np[i] for i in range(n)]
    for i in range(n):
        np[(i + steps) % n] = pixels[i]
    np.write()
