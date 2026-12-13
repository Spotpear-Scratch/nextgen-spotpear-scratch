# led.py - the WS2812 RGB LED on GPIO48 (xiaozhi BUILTIN_LED_GPIO, driven through led_strip there).
#
# Same set/on/off/toggle/value API as the other boards' single-colour LEDs, so set_led() behaves the
# same; color() sets any RGB. The strip has one pixel; neopixel (micropython-lib, frozen) writes it
# through machine.bitstream.
import machine

LED_PIN = 48
ON_COLOR = (32, 32, 32)  # a soft white: full brightness on a bare WS2812 is blinding
OFF_COLOR = (0, 0, 0)

_np = None
_state = False
_color = ON_COLOR


def _get():
    global _np
    if _np is None:
        import neopixel

        _np = neopixel.NeoPixel(machine.Pin(LED_PIN, machine.Pin.OUT), 1)
    return _np


def color(r, g, b):
    """Light the LED in an RGB colour (0..255 each); (0, 0, 0) switches it off."""
    global _state, _color
    np = _get()
    np[0] = (int(r) & 0xFF, int(g) & 0xFF, int(b) & 0xFF)
    np.write()
    _state = any(np[0])
    if _state:
        _color = np[0]
    return np[0]


def set(on):
    """Set the LED; accepts 0/1 or True/False. Returns the new state."""
    color(*(_color if on else OFF_COLOR))
    return _state


def on():
    return set(True)


def off():
    return set(False)


def toggle():
    return set(not _state)


def value():
    return _state
