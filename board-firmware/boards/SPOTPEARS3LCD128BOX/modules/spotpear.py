name = "spotpear"

# SpotPear block API for the ESP32-S3-LCD-1.28-BOX board (docs/design-lcd-128-box.md).
#
# The AMOLED board's spotpear.py with this board's wiring: the same public functions (every call
# the OpenBlock Python generator emits), so programs move between the S3 boards unchanged.
# Hardware goes through the frozen drivers: lcd128 (GC9A01 display + backlight), cst820 (touch on
# its own I2C bus), button, led (WS2812), battery, power (power hold, amplifier), es8311 (the one
# codec: speaker and microphones) and machine.I2S. Pin map: README.ESP32-S3-LCD-1.28-BOX.md.

# System/General imports
import os
import gc
import time
import utime

# HW Specific imports
import micropython
import machine

import random
import math

# Graphics imports
import lvgl as lv
import spotpear_draw

# The GC9A01 (MADCTL BGR, lcd128.py) shows 0xRRGGBB block colours as sent: the shared module's
# green/blue exchange made green blue and blue green here (the R G B W Y C M
# strip test, session 16). The manifest's display.swapGB is false to match, so costumes and
# backdrops converted by the editor need no exchange either.
spotpear_draw.SWAP_GB = False
import spotpear_sprites
import spotpear_engines
import spotpear_sound

BOARD = "spotpear-s3-lcd-128-box"
SCREEN_WIDTH = 240
SCREEN_HEIGHT = 240
# MakeCode extensions (spotpear_microbit.py): the micro:bit's button A on this GPIO (active low), the BOOT button;
# B and the logo are the touch screen. The screen is round: the LED grid stays inside the circle.
_CODAL_BUTTONS = (0,)
_SCREEN_ROUND = True

# The legacy generator always passes 128x128 to draw_grid (the C3 panel size). When True, a grid
# requested at exactly that size is scaled to the whole 240x240 canvas instead of a small corner.
SCALE_LEGACY_GRID = True
LEGACY_GRID_SIZE = 128

# Buses: I2C0 is the codec bus (ES8311 0x18), I2C1 the touch bus (CST816 0x15, reset and interrupt
# lines); I2S0 carries playback to the ES8311 DAC on DOUT and the microphones from its ADC on DIN.
I2C_ID = 0
I2C_SCL = 14
I2C_SDA = 15
I2C_FREQ = 400000
TOUCH_I2C_ID = 1
TOUCH_I2C_SCL = 7
TOUCH_I2C_SDA = 11
TOUCH_RST = 6
TOUCH_INT = 12
I2S_ID = 0
I2S_SCK = 9
I2S_WS = 45
I2S_SDOUT = 8
I2S_SDIN = 10
I2S_MCK = 16

# Lazily created singletons
_i2c = None
_touch_i2c = None
_display = None
_touch = None
_button = None
_codec = None
_mic = None
_i2s_tx = None
_i2s_rx = None
_i2s_tx_rate = 0
_i2s_tx_channels = 0
_i2s_rx_rate = 0
_volume = 60
MIC_GAIN_DB = 30  # ES8311 analog microphone gain (0..42 dB in 6 dB steps)


##############################################################################
##############################################################################
#
# API version (docs/design-packs-and-capabilities.md section 1)
#
# Semantic version of the block API exposed by this module. Bump rules: a new function or a new
# parameter (always with a default) bumps MINOR, a behaviour fix bumps PATCH, MAJOR never changes
# in normal operation (the API is append-only). tools/gen_api.py copies the value into api.json
# and spotpear_api.py; generated programs start with require_api("<major>.<minor>").

API_VERSION = "1.9.0"


def _version_parts(text, what):
    parts = str(text).strip().split(".")
    if not 2 <= len(parts) <= 3 or not all(p.isdigit() for p in parts):
        raise ValueError("%s: expected MAJOR.MINOR[.PATCH], got %r" % (what, text))
    parts = [int(p) for p in parts]
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts)


def api_version():
    """(major, minor, patch) of API_VERSION."""
    return _version_parts(API_VERSION, "API_VERSION")


def require_api(spec):
    """Check that this board's API satisfies spec ("1.2" or "1.2.0"): same major and at least the
    requested minor.patch. Returns True, or raises RuntimeError with a message for the user."""
    need = _version_parts(spec, "require_api")
    have = api_version()
    if have[0] == need[0] and have[1:] >= need[1:]:
        return True
    n = len(str(spec).strip().split("."))
    need_text = ".".join(str(x) for x in need[:n])
    have_text = ".".join(str(x) for x in have[:n])
    if have[0] > need[0]:
        raise RuntimeError("This program needs firmware API %s, this board has %s: "
                           "regenerate the program for this board" % (need_text, have_text))
    raise RuntimeError("This program needs firmware API %s, this board has %s: "
                       "update the firmware from the editor" % (need_text, have_text))


##############################################################################
##############################################################################
#
# System initialization
#

def board_setup():
    # As on the C3: a soft reset leaves the SPI bus and LVGL initialised, so force a hard reset
    # instead of fighting the state.
    if machine.reset_cause() == machine.SOFT_RESET:
        machine.reset()
    try:
        import ota

        ota.mark_valid()  # confirm this image if it was just installed by ota.py
    except Exception:
        pass
    init_display()
    clear_screen(0x0000ff)
    button_setup_event_handler()
    set_led(0)


def i2c(n=1):
    """I2C #1 is the board's internal codec bus (ES8311); other numbers need enable_i2c."""
    global _i2c
    if int(n) != 1:
        return spotpear_engines.i2c(n)
    if _i2c is None:
        _i2c = machine.I2C(I2C_ID, scl=machine.Pin(I2C_SCL), sda=machine.Pin(I2C_SDA), freq=I2C_FREQ)
    return _i2c


def touch_i2c():
    """The touch controller's own bus (I2C1: SDA 11, SCL 7)."""
    global _touch_i2c
    if _touch_i2c is None:
        _touch_i2c = machine.I2C(TOUCH_I2C_ID, scl=machine.Pin(TOUCH_I2C_SCL), sda=machine.Pin(TOUCH_I2C_SDA),
                                 freq=I2C_FREQ)
    return _touch_i2c


##############################################################################
##############################################################################
#
# Timer/sleep related functions
#

# Timers in use for various tasks
timer1 = machine.Timer(-1)
timer2 = machine.Timer(-1)
timer3 = machine.Timer(-1)
timer4 = machine.Timer(-1)
timer5 = machine.Timer(-1)


# Expects global timers 1..5
def set_timer(timer=1, _period=5000, callback_fn=None):
    # Create a one-shot timer that triggers after _period milliseconds
    if timer == 1:
        timer1.init(mode=machine.Timer.ONE_SHOT, period=_px(_period), callback=callback_fn)
    elif timer == 2:
        timer2.init(mode=machine.Timer.ONE_SHOT, period=_px(_period), callback=callback_fn)
    elif timer == 3:
        timer3.init(mode=machine.Timer.ONE_SHOT, period=_px(_period), callback=callback_fn)
    elif timer == 4:
        timer4.init(mode=machine.Timer.ONE_SHOT, period=_px(_period), callback=callback_fn)
    elif timer == 5:
        timer5.init(mode=machine.Timer.ONE_SHOT, period=_px(_period), callback=callback_fn)


def _px(v):
    """LVGL sizes/positions and machine periods are integers; block arithmetic such as (90 / 2) yields floats."""
    return int(round(v))


def sleep(ms):
    time.sleep_ms(_px(ms))


##############################################################################
##############################################################################
#
# Display related functions
#

def init_display():
    """Bring up the LCD (once), attach touch, and load a fresh screen with its canvas.

    Drawing follows docs/design-display-drawing.md, shared with the other boards through
    spotpear_draw: one full-screen canvas (240x240 RGB565 = 115 KB) that every drawing block paints into.
    """
    global _display, _touch
    # Like the C3: after a soft reset (the last step of every upload from the editor) LVGL cannot be
    # brought up again -- patch 0001 zeroes its globals, lv.init() runs a second time, and
    # lv.display_create() then dies with a garbage-sized MemoryError (measured on the AMOLED,
    # image b5ba9f6f59, session 12; TODO 50). A generated program calls init_display() and never
    # board_setup(), so the guard lives here: machine.reset() reports HARD_RESET and main.py runs
    # normally on the second boot.
    if machine.reset_cause() == machine.SOFT_RESET:
        machine.reset()
    if _display is None:
        import lcd128

        _display = lcd128.get()
        try:
            import cst820

            # The panel's MADCTL mirrors X; the touch coordinates need no mirror (bench 2026-12-13: the dot
            # lands under the finger across the whole panel).
            _touch = cst820.CST820(touch_i2c(), rst=TOUCH_RST, irq=TOUCH_INT, width=SCREEN_WIDTH,
                                   height=SCREEN_HEIGHT, mirror=False)
            _display.attach_touch(_touch)
        except OSError as e:
            print("touch init failed:", e)
    spotpear_draw.guard_event_loop()  # Ctrl-C never unwinds LVGL (docs/design-sprites-and-sound.md)
    _new_screen()


_canvas = None


def _new_screen():
    """A fresh screen with the canvas as its first child, cleared to the boot colour."""
    global _canvas
    scr = lv.obj()
    lv.screen_load(scr)
    _canvas = None
    gc.collect()  # the canvas is the largest single allocation: take it from a compacted heap
    _canvas = spotpear_draw.Canvas(scr, SCREEN_WIDTH, SCREEN_HEIGHT)
    spotpear_sprites.configure(SCREEN_WIDTH, SCREEN_HEIGHT, sleep)
    clear_screen(0x0000ff)


def _surface():
    if _canvas is None:
        init_display()
    return _canvas


def rbg_to_rgb(hexcolor):
    """Block colour -> LVGL 0xRRGGBB. The one conversion (spotpear_draw.to_rgb decides the order, TODO 49)."""
    return spotpear_draw.to_rgb(hexcolor)


def rgb(r, g, b):
    """Block colour 0xRRGGBB from three 0..255 components."""
    return spotpear_draw.rgb(r, g, b)


def clear_screen(color=0x003a57):
    """Fill the canvas with a colour and remove every widget above it."""
    c = _surface()
    spotpear_sprites.clear()
    screen = lv.screen_active()
    while screen.get_child_count() > 1:  # child 0 is the canvas
        screen.get_child(screen.get_child_count() - 1).delete()
    c.fill(color)
    spotpear_sprites.backdrop_repaint(c)  # "erase all" keeps the backdrop
    screen.set_style_bg_color(lv.color_hex(rbg_to_rgb(color)), lv.PART.MAIN)


def set_screen_background_color(color):
    """The "fill screen with" block: paints the whole canvas, covering everything drawn so far."""
    _surface().fill(color)
    spotpear_sprites.backdrop_forget()  # covered for good
    lv.screen_active().set_style_bg_color(lv.color_hex(rbg_to_rgb(color)), lv.PART.MAIN)


# Drawing a pixel at a given position with a given color
def draw_pixel(x=0, y=0, _color=0xff0000):
    _surface().pixel(x, y, _color)


# Drawing a rectangle at a given position with a given width, height and color
def draw_rectangle(x=10, y=10, width=20, height=20, _color=0x00ff00):
    _surface().rect(x, y, width, height, _color)


# Drawing a line between two points with a given color and width
def draw_line(x1=10, y1=10, x2=50, y2=50, _color=0x0000ff, width=2):
    _surface().line(x1, y1, x2, y2, _color, width)


# Draws a filled circle at a given position with a given radius and color
def draw_circle(x=10, y=10, radius=10, _color=0xff0000):
    _surface().circle(x, y, radius, _color)


def draw_rectangle_outline(x=10, y=10, width=20, height=20, _color=0x00ff00, thickness=1):
    """Rectangle border only, `thickness` pixels wide inside the given size."""
    _surface().rect_outline(x, y, width, height, _color, thickness)


def draw_circle_outline(x=10, y=10, radius=10, _color=0xff0000, thickness=1):
    """Circle border only, `thickness` pixels wide inside `radius`."""
    _surface().circle_outline(x, y, radius, _color, thickness)


def draw_rounded_rectangle(x=10, y=10, width=20, height=20, radius=4, _color=0x00ff00):
    """Filled rectangle with rounded corners of `radius` pixels."""
    _surface().rounded_rect(x, y, width, height, radius, _color)


def draw_arc(x=10, y=10, radius=10, start=0, end=90, _color=0xff0000, thickness=4):
    """Arc centred on (x, y): degrees clockwise from 3 o'clock, stroke `thickness` inside `radius`."""
    _surface().arc(x, y, radius, start, end, _color, thickness)


# Draws text at a given position with a given color and size (14, 16 or 24)
def display_text_at_position(label_text="Hello World!", x=10, y=10, color=0xffffff, size=14, font="Montserrat"):
    """Text in one of the compiled-in fonts (fonts()); an unknown family/size pair draws in Unscii-8."""
    _surface().text(label_text, x, y, color, size, font)


def fonts():
    """The font names a program can use: ("Montserrat-12", ..., "Unscii-8", "Unscii-16")."""
    return spotpear_draw.font_names()


# For matrix displaying we need to parse the string into a 2D array
def parse_matrix(input_str):
    """
    Converts a colon-separated string of digits into an NxN matrix of integers.

    Example:
        '09090:90909:90009:09090:00900' ->
        [[0,9,0,9,0],
         [9,0,9,0,9],
         [9,0,0,0,9],
         [0,9,0,9,0],
         [0,0,9,0,0]]
    """
    rows = input_str.split(':')
    matrix = [[int(char) for char in row] for row in rows]

    # Optional: Validate it's a square matrix
    n = len(matrix)
    if not all(len(row) == n for row in matrix):
        raise ValueError("Input does not form a square NxN matrix.")

    return matrix


def _grid_size(screen_width, screen_height):
    """The legacy generator always passes 128x128 (the C3 panel); scale that to the whole AMOLED."""
    if SCALE_LEGACY_GRID and screen_width == LEGACY_GRID_SIZE and screen_height == LEGACY_GRID_SIZE:
        return SCREEN_WIDTH, SCREEN_HEIGHT
    return screen_width, screen_height


def grid_geometry(n, border, screen_width, screen_height):
    """(square_width, square_height) for an NxN grid; the C3 formula, plus legacy scaling."""
    screen_width, screen_height = _grid_size(screen_width, screen_height)
    return spotpear_draw.grid_geometry(n, border, screen_width, screen_height)


# Draws a NxN grid based on a 2D array of 0s and 1s (the show-image block)
def draw_grid(grid, border, square_color, screen_width, screen_height):
    screen_width, screen_height = _grid_size(_px(screen_width), _px(screen_height))
    _surface().grid(grid, border, square_color, screen_width, screen_height)



def set_brightness(percent):
    """Backlight brightness 0..100 (the PWM on GPIO42, inverted)."""
    if _display is None:
        init_display()
    return _display.set_brightness(percent)


##############################################################################
##############################################################################
#
# LED/PIN Handlers
#

# Sets the LED to on or off (the WS2812 on GPIO48: a soft white, see led.py)
def set_led(boolean):
    import led

    led.set(boolean != 0)


# Pins: the header pads of the manifest (README section 4), logical id -> GPIO. P9 (GPIO3) is also
# the power-hold line: driving it low switches a battery-powered board off (the manifest says so).
# P13 (GPIO0) is the BOOT key line, P10 / P11 (GPIO44 / 43) are UART0, TX / RX (GPIO40 / 39) the
# P5 header UART.
PIN_MAP = {1: 41, 2: 3, 3: 40, 4: 39, 5: 0, 6: 43, 7: 44}
PIN_INVERT = False
# Logical pins with an ADC channel and with a touch sensor (ESP32-S3: touch on GPIO1..14, ADC1
# on GPIO1..10, ADC2 on GPIO11..20): only P9 (GPIO3) qualifies.
ADC_PINS = (2,)
TOUCH_GPIOS = tuple(range(1, 15))
TOUCH_THRESHOLD = 40000  # machine.TouchPad.read() above this counts as touched
PWM_FREQ = 1000

_pwm = {}  # gpio -> machine.PWM while a pin is under PWM


def _gpio(pin_number):
    gpio = PIN_MAP.get(pin_number)
    if gpio is None:
        if not PIN_MAP:
            raise RuntimeError("pin %s: the S3 AMOLED board has no user pins (only I2C, UART and "
                               "USB pads); add an entry to spotpear.PIN_MAP to drive a pad" % pin_number)
        raise RuntimeError("pin %s: this board has pins %s" % (pin_number, sorted(PIN_MAP)))
    return gpio


def _pwm_release(gpio):
    p = _pwm.pop(gpio, None)
    if p is not None:
        p.deinit()


def _level(level):
    v = 1 if int(level) != 0 else 0
    return 1 - v if PIN_INVERT else v


# Sets a pin high (1) or low (0); raises RuntimeError while PIN_MAP is empty
def set_pin(pin_number, level):
    gpio = _gpio(pin_number)
    _pwm_release(gpio)
    machine.Pin(gpio, machine.Pin.OUT).value(_level(level))


def set_pwm(pin_number, duty_0_1023, freq=PWM_FREQ):
    """PWM on a pin: duty 0..1023 (1023 = always high), frequency in Hz (default 1 kHz)."""
    gpio = _gpio(pin_number)
    duty = max(0, min(1023, int(duty_0_1023)))
    if PIN_INVERT:
        duty = 1023 - duty
    u16 = duty * 65535 // 1023
    p = _pwm.get(gpio)
    if p is None:
        p = machine.PWM(machine.Pin(gpio), freq=int(freq), duty_u16=u16)
        _pwm[gpio] = p
    else:
        p.freq(int(freq))
        p.duty_u16(u16)
    return duty


def read_pin(pin_number):
    """Digital level of a pin as 0/1 (the pin is switched to an input, PIN_INVERT applied)."""
    gpio = _gpio(pin_number)
    _pwm_release(gpio)
    v = machine.Pin(gpio, machine.Pin.IN).value()
    return _level(v)


def read_analog(pin_number):
    """ADC reading 0..4095 (0..3.3 V) of a pin listed in ADC_PINS."""
    gpio = _gpio(pin_number)
    if pin_number not in ADC_PINS:
        raise RuntimeError("pin %s (GPIO%d) has no ADC on this board; analog pins: %s"
                           % (pin_number, gpio, list(ADC_PINS)))
    _pwm_release(gpio)
    adc = machine.ADC(machine.Pin(gpio), atten=machine.ADC.ATTN_11DB)
    return min(4095, adc.read_u16() >> 4)


def pin_touched(pin_number):
    """1 when the capacitive touch sensor of a mapped pin reads above TOUCH_THRESHOLD, else 0.
    Raises RuntimeError when the pin is not mapped to a touch-capable GPIO (none by default)."""
    gpio = PIN_MAP.get(pin_number)
    if gpio is None or gpio not in TOUCH_GPIOS:
        raise RuntimeError("no touch pads on this board")
    _pwm_release(gpio)
    pad = machine.TouchPad(machine.Pin(gpio))
    if gpio not in _touch_ready:
        # A new touch channel can answer a stale value before its first measurement (60074 where the pad reads
        # 13920, BOX GPIO 3, for two back-to-back reads): the first read said "touched". 20 ms is a wide margin.
        time.sleep_ms(20)
        _touch_ready.add(gpio)
    return 1 if pad.read() > TOUCH_THRESHOLD else 0


_touch_ready = set()  # GPIOs whose touch channel has measured once


##############################################################################
##############################################################################
#
# Button related functions
#
# One physical button (BOOT). Mapping onto the two-button block API:
#   button 1      = click
#   button 2      = long press (>= 0.8 s)
#   anything else = double click (the C3 used it for "both buttons")
#

_button1_user_callback = None
_button2_user_callback = None
_button_both_user_callback = None


def _btn():
    """The BOOT button detector, polling from the first use: a generated program calls init_display(),
    never board_setup(), so get_button() / set_button_callback() start the 10 ms timer themselves (as on
    the C3). Without it the button was never sensed on the S3 boards (the user, session 14)."""
    global _button
    if _button is None:
        import button

        _button = button.Button()
        _button.on_click(_click)
        _button.on_long(_long)
        _button.on_double(_double)
        _button.start()
    return _button


def _click():
    if _button1_user_callback is not None:
        _button1_user_callback()


def _long():
    if _button2_user_callback is not None:
        _button2_user_callback()


def _double():
    if _button_both_user_callback is not None:
        _button_both_user_callback()


# Returns 1 once per event (the flag is consumed), else 0, as on the C3.
# event "released": the debounced release of the one button, whatever the number.
def get_button(button_number, event="pressed"):
    b = _btn()
    if event == "released":
        v = b.released()
    elif event != "pressed":
        v = False
    elif button_number == 1:
        v = b.pressed()
    elif button_number == 2:
        v = b.long_pressed()
    else:
        v = b.double_clicked()
    return 1 if v else 0


# Allow setting of callbacks from the main user program
def set_button_callback(button_number, _callback):
    global _button1_user_callback, _button2_user_callback, _button_both_user_callback
    if button_number == 1:
        _button1_user_callback = _callback
    elif button_number == 2:
        _button2_user_callback = _callback
    else:
        _button_both_user_callback = _callback
    _btn()


def button_setup_event_handler():
    _btn().start()


##############################################################################
##############################################################################
#
# Touch
#

def touch_get():
    """(pressed, x, y, gesture) from the CST820; (False, 0, 0, 0) without a touch controller."""
    if _touch is None:
        return (False, 0, 0, 0)
    return _touch.read()


def set_touch_callback(fn):
    """fn(pressed, x, y, gesture) on every touch interrupt; None disables."""
    if _touch is None:
        init_display()
    if _touch is not None:
        _touch.irq(fn)


##############################################################################
##############################################################################
#
# Audio: the ES8311 does both directions on this board: DAC -> amplifier -> speaker on I2S0 DOUT
# (GPIO8), the two microphones through its ADC on I2S0 DIN (GPIO10). One machine.I2S object runs
# one direction, so playback and recording are exclusive; switching direction tears the other down.
#

def _codec_get(rate):
    global _codec
    import power
    power.codec_power(True)
    if _codec is None:
        import es8311

        _codec = es8311.ES8311(i2c(), pa=power.amplifier)
        _codec.init(rate, 16, volume=_volume)
    elif _codec.rate != rate or not _codec.running:
        _codec.init(rate, 16, volume=_volume)
    return _codec


def _mic_get(rate):
    """The microphones are the ES8311's own ADC (analog mic input, DAC+ADC "both" mode): the same
    codec object as playback, with the mic gain applied."""
    global _mic
    _mic = _codec_get(rate)
    _mic.set_mic_gain(MIC_GAIN_DB)
    return _mic


def _i2s_release():
    global _i2s_tx, _i2s_rx
    if _i2s_tx is not None:
        _i2s_tx.deinit()
        _i2s_tx = None
    if _i2s_rx is not None:
        _i2s_rx.deinit()
        _i2s_rx = None


def _i2s_out(rate=16000, channels=2):
    global _i2s_tx, _i2s_tx_rate, _i2s_tx_channels
    if _i2s_rx is not None or (_i2s_tx is not None and (rate != _i2s_tx_rate or channels != _i2s_tx_channels)):
        _i2s_release()
    if _i2s_tx is None:
        I2S = machine.I2S
        _i2s_tx = I2S(I2S_ID, sck=machine.Pin(I2S_SCK), ws=machine.Pin(I2S_WS), sd=machine.Pin(I2S_SDOUT),
                      mck=machine.Pin(I2S_MCK), mode=I2S.TX, bits=16,
                      format=I2S.STEREO if channels == 2 else I2S.MONO, rate=rate, ibuf=8192)
        _i2s_tx_rate = rate
        _i2s_tx_channels = channels
    _codec_get(rate)
    return _i2s_tx


def _i2s_in(rate=16000):
    global _i2s_rx, _i2s_rx_rate
    if _i2s_tx is not None or (_i2s_rx is not None and rate != _i2s_rx_rate):
        _i2s_release()
    if _i2s_rx is None:
        I2S = machine.I2S
        _i2s_rx = I2S(I2S_ID, sck=machine.Pin(I2S_SCK), ws=machine.Pin(I2S_WS), sd=machine.Pin(I2S_SDIN),
                      mck=machine.Pin(I2S_MCK), mode=I2S.RX, bits=16, format=I2S.STEREO, rate=rate, ibuf=16384)
        _i2s_rx_rate = rate
    _mic_get(rate)
    return _i2s_rx


def tone_samples(freq_hz, rate=16000, amplitude=30000, min_samples=1024):
    """Whole periods of a 16-bit stereo tone, at least min_samples frames long: a softened square wave near full
    scale (bench 2026-12-13, the user chose it: a pure sine at 12000 was barely audible below ~500 Hz on the small
    speaker, a square's harmonics land where it plays). Each edge ramps over a sixteenth of the period, which takes
    off the click; the volume block still sets the loudness (the codec's DAC volume)."""
    from array import array

    period = max(2, rate // max(1, freq_hz))
    periods = max(1, (min_samples + period - 1) // period)
    n = period * periods
    half = period // 2
    ramp = max(1, period // 16)
    buf = array("h", bytearray(n * 4))
    for i in range(n):
        k = i % period
        if k < ramp:
            v = -amplitude + 2 * amplitude * k // ramp
        elif k < half:
            v = amplitude
        elif k < half + ramp:
            v = amplitude - 2 * amplitude * (k - half) // ramp
        else:
            v = -amplitude
        buf[2 * i] = v
        buf[2 * i + 1] = v
    return buf


def play_tone(freq_hz=440, ms=200, rate=16000):
    """A tone for ms milliseconds (blocking) on the sound output: the codec unless a program routed
    the Sound blocks elsewhere (set_sound_output)."""
    out = spotpear_engines.sound_output()
    if isinstance(out, _CodecOutput):
        codec_play_tone(freq_hz, ms, rate)
    else:
        spotpear_engines.play_tone(freq_hz, ms)


def codec_play_tone(freq_hz=440, ms=200, rate=16000):
    """A sine tone through the ES8311 codec for ms milliseconds (blocking)."""
    i2s = _i2s_out(rate, 2)
    buf = tone_samples(freq_hz, rate)
    frames = len(buf) // 2
    total = rate * ms // 1000
    done = 0
    while done < total:
        i2s.write(buf)
        done += frames


def wav_info(f):
    """(channels, rate, bits, data_offset, data_size) from an open RIFF/WAVE file."""
    import struct

    riff = f.read(12)
    if len(riff) < 12 or riff[0:4] != b"RIFF" or riff[8:12] != b"WAVE":
        raise ValueError("not a WAV file")
    channels = rate = bits = None
    while True:
        hdr = f.read(8)
        if len(hdr) < 8:
            raise ValueError("WAV without data chunk")
        cid, size = struct.unpack("<4sI", hdr)
        if cid == b"fmt ":
            fmt = f.read(size)
            _, channels, rate, _, _, bits = struct.unpack("<HHIIHH", fmt[:16])
        elif cid == b"data":
            if channels is None:
                raise ValueError("WAV data before fmt")
            return channels, rate, bits, f.tell(), size
        else:
            f.seek(size + (size & 1), 1)


def play_wav(path):
    """Play a 16-bit PCM WAV (mono or stereo, any rate the codec table supports; blocking)."""
    with open(path, "rb") as f:
        channels, rate, bits, offset, size = wav_info(f)
        if bits != 16 or channels not in (1, 2):
            raise ValueError("play_wav: only 16-bit mono/stereo PCM (got %d-bit, %d ch)" % (bits, channels))
        i2s = _i2s_out(rate, channels)
        f.seek(offset)
        buf = bytearray(4096)
        mv = memoryview(buf)
        left = size
        while left > 0:
            n = f.readinto(buf) if left >= len(buf) else f.readinto(mv[:left])
            if not n:
                break
            i2s.write(mv[:n])
            left -= n
    return size


def set_volume(percent):
    """Volume 0..100 of the sound output (the codec's DAC volume, esp_codec_dev curve)."""
    return spotpear_engines.set_volume(percent)


def set_speaker_mute(mute=1):
    """Mute (1) or unmute (0) the speaker: the sound output's volume is held at 0 while muted and the
    amplifier is switched off; unmute brings the set volume and the amplifier back (API 1.8.0)."""
    return spotpear_engines.set_mute(int(mute) != 0)


def codec_volume(percent):
    """Speaker volume 0..100 of the ES8311 (applied now when the codec is up)."""
    global _volume
    _volume = max(0, min(100, int(percent)))
    if _codec is not None:
        _codec.set_volume(_volume)
    return _volume


def rms_level(samples, full_scale=8000):
    """0..100 loudness of an array of 16-bit samples (RMS relative to full_scale)."""
    n = len(samples)
    if n == 0:
        return 0
    acc = 0
    for s in samples:
        acc += s * s
    rms = math.sqrt(acc / n)
    return min(100, int(rms * 100 // full_scale))


def mic_level(rate=16000):
    """0..100 microphone loudness from one 1024-sample capture."""
    from array import array

    i2s = _i2s_in(rate)
    buf = array("h", bytearray(2048))
    n = i2s.readinto(buf)
    if not n:
        return 0
    return rms_level(memoryview(buf)[: n // 2])


def wav_header(data_size, channels=2, rate=16000, bits=16):
    import struct

    block = channels * bits // 8
    return struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", 36 + data_size, b"WAVE", b"fmt ", 16, 1,
                       channels, rate, rate * block, block, bits, b"data", data_size)


def record_wav(path, ms=2000, rate=16000):
    """Record the microphones (stereo, 16-bit) for ms milliseconds into a WAV file. The sound goes into memory first
    and the file is written at the end: a flash write of a 4 KB chunk (64 ms of sound) took 92 ms on the BOX, so
    writing as it came let the input overflow and the recording had gaps (TODO 117, bench 2026-12-13)."""
    i2s = _i2s_in(rate)
    total = rate * 4 * ms // 1000
    data = bytearray(total)
    mv = memoryview(data)
    got = 0
    while got < total:
        n = i2s.readinto(mv[got:got + min(4096, total - got)])
        if not n:
            break
        got += n
    with open(path, "wb") as f:
        f.write(wav_header(got, 2, rate, 16))
        f.write(mv[:got])
    return got


def audio_off():
    """Stop I2S, mute the amplifier and suspend the codec."""
    global _codec, _mic
    _i2s_release()
    import power

    if _codec is not None:
        try:
            _codec.suspend()
        except OSError:
            pass
    power.all_off()
    _codec = None
    _mic = None


##############################################################################
##############################################################################
#
# Battery and board info
#

def battery_voltage():
    """Battery voltage in volts (float)."""
    import battery

    return battery.voltage()


def battery_percent():
    import battery

    return battery.percent()


def is_charging():
    import battery

    return battery.is_charging()


def board_info():
    """One JSON line describing the board (see spotpear_board.info())."""
    import spotpear_board

    return spotpear_board.info()


##############################################################################
##############################################################################
#
# Wireless: ESP-NOW broadcast on the Wi-Fi radio (radio_on/off/send/receive/set_channel/config).
#
# Every frame is one group byte followed by the payload (so RADIO_MAX_LEN - 1 payload bytes);
# frames from another group are ignored, which lets several classes share a channel. Received
# messages queue up to RADIO_QUEUE_LEN entries (oldest dropped, counted by radio_dropped()).
# The channel can only be changed while the station interface is not joined to an access point:
# ESP-NOW peers must share the channel and a joined station follows its AP.
# MakeCode extensions reach the same radio and queue through CODAL's uBit.radio (board-firmware/compat,
# spotpear_compat_radio.h): while one has it enabled, _radio_hook raises its datagram event for each message
# queued, messages that are not text stay queued for it (_radio_take), and radio_receive() skips them.
#

RADIO_MAX_LEN = 250  # ESP-NOW payload limit (espnow.MAX_DATA_LEN)
RADIO_QUEUE_LEN = 16
RADIO_BROADCAST = b"\xff\xff\xff\xff\xff\xff"

_radio = None  # espnow.ESPNow while on
_radio_sta = None  # network.WLAN(STA_IF)
_radio_sta_started = False  # radio_on() activated the interface (radio_off() deactivates it)
_radio_queue = []
_radio_group = 0
_radio_channel = None
_radio_dropped = 0
_radio_hook = None  # set by the firmware while an extension has uBit.radio enabled


def _radio_push(msg, rssi=0):
    global _radio_dropped
    if len(msg) < 1 or msg[0] != _radio_group:
        return
    try:
        text = str(msg[1:], "utf-8")
    except UnicodeError:
        if _radio_hook is None:
            _radio_dropped += 1
            return
        text = bytes(msg[1:])
    if len(_radio_queue) >= RADIO_QUEUE_LEN:
        _radio_queue.pop(0)
        _radio_dropped += 1
    _radio_queue.append((text, rssi))
    if _radio_hook is not None:
        _radio_hook()


def _radio_rssi(e, mac):
    try:
        return e.peers_table[mac][0]
    except (AttributeError, KeyError, IndexError, TypeError):
        return 0


def _radio_drain(e):
    # Called from the ESP-NOW irq (via micropython.schedule) and before every radio_receive().
    while e.any():
        mac, msg = e.recv(0)
        if mac is None:
            break
        _radio_push(msg, _radio_rssi(e, mac))


def _radio_sta_get():
    global _radio_sta
    if _radio_sta is None:
        import network

        _radio_sta = network.WLAN(network.STA_IF)
    return _radio_sta


def radio_on(channel=None):
    """Start ESP-NOW broadcast on the Wi-Fi station interface; channel 1..13 optional."""
    global _radio, _radio_sta_started
    import espnow

    sta = _radio_sta_get()
    if not sta.active():
        sta.active(True)
        _radio_sta_started = True
    if channel is not None:
        radio_set_channel(channel)
    elif _radio_channel is not None and not sta.isconnected():
        sta.config(channel=_radio_channel)
    if _radio is None:
        e = espnow.ESPNow()
        e.active(True)
        try:
            e.add_peer(RADIO_BROADCAST)
        except OSError:
            pass  # already registered
        e.irq(_radio_drain)
        _radio = e
    else:
        _radio.active(True)
    return True


def radio_off():
    """Stop ESP-NOW and, when radio_on() activated it, the station interface."""
    global _radio, _radio_sta_started
    if _radio is not None:
        try:
            _radio.irq(None)
        except (OSError, TypeError, ValueError):
            pass
        _radio.active(False)
        _radio = None
    if _radio_sta_started and _radio_sta is not None:
        _radio_sta.active(False)
    _radio_sta_started = False
    del _radio_queue[:]
    return True


def radio_send(text):
    """Broadcast a str or bytes (at most RADIO_MAX_LEN - 1 bytes, longer is truncated with a
    warning). Returns True when the frame went out."""
    if _radio is None:
        raise RuntimeError("radio is off: call radio_on() first")
    data = text if isinstance(text, (bytes, bytearray)) else str(text).encode("utf-8")
    limit = RADIO_MAX_LEN - 1
    if len(data) > limit:
        print("radio_send: message of %d bytes truncated to %d" % (len(data), limit))
        data = data[:limit]
    return bool(_radio.send(RADIO_BROADCAST, bytes([_radio_group]) + bytes(data), True))


def radio_receive():
    """The oldest queued message as a str, or "" when nothing arrived."""
    if _radio is not None:
        _radio_drain(_radio)
    global _radio_dropped
    while _radio_queue:
        text = _radio_queue.pop(0)[0]
        if isinstance(text, str):
            return text
        _radio_dropped += 1  # not text: an extension's
    return ""


def _radio_take():
    """The oldest queued message as (bytes, rssi), or None: uBit.radio.datagram.recv() of an extension."""
    if _radio is not None:
        _radio_drain(_radio)
    if not _radio_queue:
        return None
    text, rssi = _radio_queue.pop(0)
    return (text.encode("utf-8") if isinstance(text, str) else text, rssi)


def radio_set_channel(n):
    """Wi-Fi channel 1..13 for ESP-NOW; fails while the board is joined to an access point.
    Before radio_on() the value is remembered and applied then."""
    n = int(n)
    if not 1 <= n <= 13:
        raise ValueError("radio channel must be 1..13, got %d" % n)
    global _radio_channel
    _radio_channel = n
    sta = _radio_sta_get()
    if sta.active():
        if sta.isconnected():
            raise RuntimeError("cannot change the radio channel while joined to a Wi-Fi network")
        sta.config(channel=n)
    return n


def radio_config(group=0):
    """Group byte 0..255 that prefixes every frame; only frames of the same group are received."""
    global _radio_group
    group = int(group)
    if not 0 <= group <= 255:
        raise ValueError("radio group must be 0..255, got %d" % group)
    _radio_group = group
    return group


def radio_dropped():
    """Messages lost so far because the receive queue was full (or undecodable)."""
    return _radio_dropped


##############################################################################
##############################################################################
#
# Helper functions for vfs operations
#

# Remove a file if it exists
def fs_rm(filename="main.py"):
    try:
        os.remove(filename)
    except OSError:
        pass


# Create a file from stdin
def fs_write(filename="main.py"):
    print("Enter your input line by line. Press Ctrl+D (or Ctrl+Z on Windows) to finish:")
    try:
        with open(filename, "w") as f:
            while True:
                try:
                    line = input()
                    f.write(line + "\n")
                except EOFError:
                    break
        print("All lines written to ", filename)
    except Exception as e:
        print(f"An error occurred: {e}")


# List files in the current directory with sizes and modification dates
def fs_ls():
    try:
        files = os.listdir()
        for file in files:
            if os.stat(file)[0] & 0x8000:  # Check if it's a regular file
                stat = os.stat(file)
                size = stat[6]
                # Some MicroPython ports support mtime in stat[8]
                try:
                    mtime = stat[8]
                    print(f"{file} — {size} bytes — Last modified: {mtime}")
                except IndexError:
                    print(f"{file} — {size} bytes")
        print("End of file list.")
    except Exception as e:
        print("Error:", e)


# Dump a text file to stdout
def fs_cat(filename):
    try:
        with open(filename, 'r') as f:
            for line in f:
                print(line, end='')  # Avoid double newlines
    except Exception as e:
        print("Error reading file:", e)


# Show memory usage
def freemem():
    import gc
    print("Allocated memory:", gc.mem_alloc())
    print("Free memory:", gc.mem_free())


##############################################################################
#
# Sprites and shapes (docs/design-sprites-and-sound.md): widgets above the canvas, named by string.
# Sprites take Scratch coordinates (centre origin, y up) and costumes from /assets/sprites/<name>/;
# shapes and text take panel coordinates like the drawing blocks. spotpear_sprites does the work.

def sprite_create(name, costume=1):
    """Create (or recreate) a sprite from its costumes on the board, at Scratch (0, 0)."""
    spotpear_sprites.sprite_create(name, costume)


def sprite_costume(name, costume):
    """Switch a sprite's costume by name or 1-based number."""
    spotpear_sprites.sprite_costume(name, costume)


def sprite_next_costume(name):
    spotpear_sprites.sprite_next_costume(name)


def sprite_costume_number(name):
    return spotpear_sprites.sprite_costume_number(name)


def sprite_costume_name(name):
    return spotpear_sprites.sprite_costume_name(name)


def sprite_go_to(name, x, y):
    spotpear_sprites.sprite_go_to(name, x, y)


def sprite_move(name, steps):
    spotpear_sprites.sprite_move(name, steps)


def sprite_glide(name, x, y, ms):
    """Glide to (x, y) over ms milliseconds; returns when the glide is done, like Scratch."""
    spotpear_sprites.sprite_glide(name, x, y, ms)


def sprite_show(name, visible=1):
    spotpear_sprites.sprite_show(name, visible)


def sprite_remove(name):
    spotpear_sprites.sprite_remove(name)


def sprite_x(name):
    return spotpear_sprites.sprite_x(name)


def sprite_y(name):
    return spotpear_sprites.sprite_y(name)


def switch_backdrop(backdrop):
    """Paint a backdrop of the project (a name or a 1-based number) over the whole canvas; the
    editor converts the stage's backdrops to the display's size and uploads them with the program
    (/assets/backdrops/). Pen blocks draw over it, sprites stay above; clear_screen keeps it."""
    spotpear_sprites.backdrop_switch(_surface(), backdrop)


def next_backdrop():
    """Paint the backdrop after the current one."""
    spotpear_sprites.backdrop_next(_surface())


def backdrop_name():
    """The name of the backdrop on the canvas, '' before the first switch."""
    return spotpear_sprites.backdrop_name()


def sprite_touching(name, other):
    return spotpear_sprites.sprite_touching(name, other)


def shape_create(name, kind, x, y, width, height, color):
    """A filled 'rectangle' or 'circle' widget at panel (x, y)."""
    spotpear_sprites.shape_create(name, kind, x, y, width, height, color)


def shape_text(name, text, x, y, color, size=14, font="Montserrat"):
    """A movable text widget at panel (x, y) in a compiled-in font (fonts())."""
    spotpear_sprites.shape_text(name, text, x, y, color, size, font)


def shape_move(name, x, y):
    spotpear_sprites.shape_move(name, x, y)


def shape_glide(name, x, y, ms):
    spotpear_sprites.shape_glide(name, x, y, ms)


def shape_show(name, visible=1):
    spotpear_sprites.shape_show(name, visible)


def shape_remove(name):
    spotpear_sprites.shape_remove(name)


def shape_x(name):
    return spotpear_sprites.shape_x(name)


def shape_y(name):
    return spotpear_sprites.shape_y(name)


def shape_fade(name, opacity, ms):
    """Fade a shape to an opacity in percent over ms milliseconds."""
    spotpear_sprites.shape_fade(name, opacity, ms)


##############################################################################
##############################################################################
#
# Engines: numbered I2C / UART / SPI / PWM instances and sound outputs (spotpear_engines,
# docs/design-engines-and-packs.md). This board has no header pads, so the enable_* functions
# raise until PIN_MAP / PIN_NAMES map a pad; the codec is the built-in sound output "codec #1".
#

class _CodecOutput:
    """The ES8311 + NS4150 as a sound output: tones, volume and sampled PCM over I2S."""

    sampled = True
    TONE_RATE = 16000
    TONE_TICK_MS = 20
    TONE_SLICE_BYTES = 1600  # 25 ms of 16 kHz stereo 16-bit: a little more than a tick, so the DMA never runs dry

    def __init__(self):
        self._tone = None  # the running tone_start()'s samples (bytes), fed by the timer
        self._tone_pos = 0
        self._tone_timer = None

    def tone(self, freq, ms):
        self.tone_stop()
        codec_play_tone(int(freq), int(ms))

    def tone_start(self, freq):
        """Start a tone and return (\"start tone\"; tone_stop() ends it): a 20 ms soft timer writes the next slice
        each tick, as sampled sound is fed (the output had no tone_start before and the engines fell back to a
        blocking 10 s tone). Not I2S's irq mode: in MicroPython 1.24 irq(None) deletes its background task even
        inside i2s_channel_write, the lock stays taken and the next deinit hangs the board (bench 2026-12-13)."""
        freq = int(freq)
        self.tone_stop()
        if freq <= 0:
            return
        _i2s_out(self.TONE_RATE, 2)
        self._tone = memoryview(bytes(tone_samples(freq, self.TONE_RATE)))
        self._tone_pos = 0
        self._tone_feed(None)
        self._tone_feed(None)  # two slices queued before the first tick
        t = machine.Timer(-1)
        t.init(mode=machine.Timer.PERIODIC, period=self.TONE_TICK_MS, callback=self._tone_feed)
        self._tone_timer = t

    def _tone_feed(self, _):
        tone = self._tone
        if tone is None or _i2s_tx is None:
            return
        left = self.TONE_SLICE_BYTES
        while left > 0:
            n = min(left, len(tone) - self._tone_pos)
            _i2s_tx.write(tone[self._tone_pos:self._tone_pos + n])
            self._tone_pos = (self._tone_pos + n) % len(tone)
            left -= n

    def tone_stop(self):
        if self._tone_timer is not None:
            self._tone_timer.deinit()
            self._tone_timer = None
        if self._tone is None:
            return
        self._tone = None
        _i2s_release()

    def set_volume(self, percent):
        codec_volume(percent)

    def start(self, rate, channels=1):
        self.tone_stop()
        return _i2s_out(int(rate), int(channels))

    def write(self, buf):
        return _i2s_tx.write(buf) if _i2s_tx is not None else 0

    def stop(self):
        self.tone_stop()
        _i2s_release()


def _mute_hook(on):
    """set_speaker_mute(): the amplifier follows the mute state (power.amplifier, GPIO46)."""
    import power

    power.amplifier(not on)


PIN_NAMES = {41: "P14", 3: "P9", 40: "TX", 39: "RX", 0: "P13", 43: "P11", 44: "P10"}
# Engines on the pads (the manifest's `engines`): UART #1 on the P5 header, PWM on any pad; no I2C /
# SPI engine (one free pad, P14, and the UART pads only).
spotpear_engines.configure(pin_names=PIN_NAMES, pin_map=PIN_MAP, hw={"i2c": (), "uart": (1,), "spi": (), "pdm": ()},
                           defaults={"uart": {1: {"tx": "TX", "rx": "RX"}}},
                           builtin_outputs={"codec": _CodecOutput}, pwm_channels=8, mute_hook=_mute_hook)


def pin_gpio(pin):
    """GPIO number of a header pad ("P14" or 1); RuntimeError for a name this board does not have."""
    return spotpear_engines.pin_gpio(pin)


def pin_name(gpio):
    return spotpear_engines.pin_name(gpio)


def engines():
    return spotpear_engines.engines()


def disable(kind, n=1):
    """Release an engine ("i2c", "uart", "spi", "pwm", "buzzer" or a pack's kind) and its pins."""
    spotpear_engines.disable(kind, n)


def enable_i2c(n, sda, scl, freq=100000):
    """I2C #n on two header pins; this board has no I2C engine (its I2C #1 is the internal codec bus)."""
    return spotpear_engines.enable_i2c(n, sda, scl, freq)


def i2c_scan(n=1):
    """Addresses answering on I2C #n as hex text ("0x38 0x76")."""
    return spotpear_engines.i2c_scan(n)


def i2c_write(n, addr, data):
    """Write bytes (hex text "0x01 ff", a number, or bytes) to a device on I2C #n."""
    return spotpear_engines.i2c_write(n, addr, data)


def i2c_read(n, addr, nbytes=1):
    """Read nbytes from a device on I2C #n as hex text."""
    return spotpear_engines.i2c_read(n, addr, nbytes)


def enable_uart(n, tx, rx, baud=115200):
    return spotpear_engines.enable_uart(n, tx, rx, baud)


def uart(n=1):
    return spotpear_engines.uart(n)


def uart_write(n, data):
    return spotpear_engines.uart_write(n, data)


def uart_read(n, max_bytes=256):
    return spotpear_engines.uart_read(n, max_bytes)


def uart_readline(n):
    return spotpear_engines.uart_readline(n)


def uart_any(n):
    return spotpear_engines.uart_any(n)


def enable_spi(n, sck, mosi, miso=None, baud=1000000):
    return spotpear_engines.enable_spi(n, sck, mosi, miso, baud)


def spi(n=1):
    return spotpear_engines.spi(n)


def spi_write(n, data):
    return spotpear_engines.spi_write(n, data)


def spi_read(n, nbytes, write=0):
    return spotpear_engines.spi_read(n, nbytes, write)


def enable_pwm(n, pin, freq=1000):
    return spotpear_engines.enable_pwm(n, pin, freq)


def pwm(n=1):
    return spotpear_engines.pwm(n)


def pwm_set(n, duty_0_1023, freq=None):
    return spotpear_engines.pwm_set(n, duty_0_1023, freq)


def pwm_freq(n, freq):
    return spotpear_engines.pwm_freq(n, freq)


def enable_buzzer(n, pin):
    """A passive buzzer on a header pin as sound output #n (this board has no header pads)."""
    return spotpear_engines.enable_buzzer(n, pin)


def enable_pdm(n, pin, clk=None):
    """PDM output #n on a header pin (DATA), optionally a CLK pin for PDM-input amplifiers: sampled sound and sine tones."""
    return spotpear_engines.enable_pdm(n, pin, clk)


def sound_play(name, wait=False):
    """Play /assets/sounds/<name>.wav on the sound output; wait=True blocks until it has drained."""
    spotpear_sound.sound_play(name, wait)


def sound_stop():
    """Stop the playing sound now."""
    spotpear_sound.sound_stop()


def sound_playing():
    """True while a sound is playing or draining."""
    return spotpear_sound.sound_playing()


def register_sound_output(kind, n, backend):
    """Packs: register an output object (tone / set_volume / start / write / stop) as <kind> #n."""
    return spotpear_engines.register_sound_output(kind, n, backend)


def set_sound_output(kind, n=1):
    """Route the Sound blocks: "codec" #1 is the board's own speaker."""
    spotpear_engines.set_sound_output(kind, n)


def sound_output():
    return spotpear_engines.sound_output()


def sound_output_name():
    return spotpear_engines.sound_output_name()


def play_note(note, ms):
    """A note by name (C4, F#5, Bb3, R) for ms milliseconds."""
    spotpear_engines.play_note(note, ms)


def tone_start(freq):
    spotpear_engines.tone_start(freq)


def tone_stop():
    spotpear_engines.tone_stop()


def stop_all_sounds():
    spotpear_engines.stop_all_sounds()


def note_frequency(note):
    return spotpear_engines.note_frequency(note)
