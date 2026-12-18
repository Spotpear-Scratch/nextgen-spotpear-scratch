name = "spotpear"

# Global imports for most spotpear blocks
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
import st77xx
import spotpear_draw

# The ST7735 shows 0xRRGGBB block colours as sent: LVGL byte-swaps every flush (LV_COLOR_16_SWAP) and
# the MADCTL BGR bit (bgr=True in init_display) does the rest. The shared module's green/blue exchange
# made green blue and blue green here (labelled R G B Y C M bars drawn through draw_rectangle). The
# manifest's display.swapGB is false to match, so the editor's costumes need no exchange either.
spotpear_draw.SWAP_GB = False
import spotpear_engines
import spotpear_sound
import spotpear_sprites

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
    # Soft reset causes a crash, so force a hard reset
    if machine.reset_cause() == machine.SOFT_RESET:
        machine.reset()     
    init_display()
    clear_screen(0x0000ff)
    button_setup_event_handler()
    set_led(0)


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

# Expects gloabal timers 1..5
def set_timer( timer = 1, _period = 5000, callback_fn = None):
    # Create a one-shot timer that triggers after 5000 milliseconds (5 seconds)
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


def sleep( ms ):
    time.sleep_ms( _px(ms) )


##############################################################################
##############################################################################
#
# Display related functions (docs/design-display-drawing.md)
#
# One full-screen canvas per screen: every drawing block paints into it through spotpear_draw
# (framebuf in C, or LVGL's draw API through a canvas layer) and creates no LVGL object, so a
# program that redraws forever keeps a flat heap. The Canvas is held here so the garbage collector
# never frees the buffer LVGL points at. The 25 Hz LVGL event loop refreshes the panel.

SCREEN_WIDTH = 128
SCREEN_HEIGHT = 128
# MakeCode extensions (spotpear_microbit.py): the micro:bit's buttons A and B on these GPIOs (active low), K1 and K2;
# no touch logo. A square screen.
_CODAL_BUTTONS = (8, 10)

_canvas = None


def init_display():
    # The panel does not survive a soft reset: it stops accepting data and no software sequence
    # revives it (a full chip reset does). The board's own board_setup() has always worked around
    # this the same way -- "Soft reset causes a crash, so force a hard reset" -- but a generated
    # program never calls board_setup(), so the guard lives here, before anything touches LVGL or
    # the bus. machine.reset() reports HARD_RESET, so the second boot runs the program normally.
    if machine.reset_cause() == machine.SOFT_RESET:
        machine.reset()
    # miso=None (the bus never reads) is not optional: without it MicroPython gives the bus a default
    # MISO pin, which on this board is GPIO2 -- the panel's chip select. The bus then holds GPIO2 as an
    # input, the panel is never selected and the screen stays blank until the board is unplugged.
    spi = machine.SPI( 1, baudrate=40_000_000, polarity=0, phase=0, sck=machine.Pin(3, machine.Pin.OUT), mosi=machine.Pin(4, machine.Pin.OUT), miso=None, )
    # One quarter-frame draw buffer (8 KB) instead of two: RAM over throughput (design decision 5).
    # bgr=True: LVGL already byte-swaps every flush (LV_COLOR_16_SWAP=1 in mpconfigboard.cmake), and this
    # panel then wants BGR order. With bgr=False the driver swapped the bytes a second time in Python on
    # each flush to get the same colours. Checked on the MiniTV with red/green/blue/yellow/cyan/magenta
    # bars: bgr=True shows all six right; dropping only the driver's swap exchanges red and blue.
    disp = st77xx.St7735(rot=st77xx.ST77XX_MIRROR_PORTRAIT,res=(SCREEN_WIDTH,SCREEN_HEIGHT), model='redtab', spi=spi, cs=2, dc=0, rst=5, rp2_dma=None, doublebuffer=False, bgr=True, )
    spotpear_draw.guard_event_loop()  # Ctrl-C never unwinds LVGL (docs/design-sprites-and-sound.md)
    _new_screen()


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


def rbg_to_rgb( hexcolor ):
    """Block colour -> LVGL 0xRRGGBB. The one conversion (spotpear_draw.to_rgb decides the order, TODO 49)."""
    return spotpear_draw.to_rgb(hexcolor)


def rgb(r, g, b):
    """Block colour 0xRRGGBB from three 0..255 components."""
    return spotpear_draw.rgb(r, g, b)


def clear_screen( color=0x003a57 ):
    """Fill the canvas with a colour and remove every widget above it."""
    c = _surface()
    spotpear_sprites.clear()
    screen = lv.screen_active()
    while screen.get_child_count() > 1:  # child 0 is the canvas
        screen.get_child(screen.get_child_count() - 1).delete()
    c.fill(color)
    spotpear_sprites.backdrop_repaint(c)  # "erase all" keeps the backdrop
    screen.set_style_bg_color(lv.color_hex(rbg_to_rgb(color)), lv.PART.MAIN)


def set_screen_background_color( color ) :
    """The "fill screen with" block: paints the whole canvas, covering everything drawn so far."""
    _surface().fill(color)
    spotpear_sprites.backdrop_forget()  # covered for good
    lv.screen_active().set_style_bg_color(lv.color_hex(rbg_to_rgb(color)), lv.PART.MAIN)


# Drawing a pixel at a given position with a given color
def draw_pixel( x=0, y=0, _color=0xff0000 ):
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


# Draws a NxN grid based on a 2D array of 0s and 1s (the show-image blocks)
def draw_grid(grid, border, square_color, screen_width, screen_height):
    _surface().grid(grid, border, square_color, screen_width, screen_height)


##############################################################################
##############################################################################
#
# LED/PIN Handlers
#

# Sets the LED to on of off
def set_led( boolean ):
    from machine import Pin
    led = Pin(11, Pin.OUT)
    if boolean == 0:
        led.off()
    else:
        led.on()

# The header carries five IO pads, by silk name: IO1, IO6, IO7, IO20 (U0RXD), IO21 (U0TXD).
# Logical pins 1..5 of the Pins blocks map onto them (1..4 as shipped, 5 = IO7); the engine
# functions (spotpear_engines) take a silk name or the same logical id. The ROM bootloader prints its
# banner on IO21 at every reset and listens on IO20 for a download request; the REPL itself is on
# USB-Serial-JTAG, so nothing of ours drives the two pads. Levels are plain (1 = pad high) unless
# PIN_INVERT is set; the shipped firmware inverted set_pin() but no block ever called it.
PIN_MAP = {1: 1, 2: 6, 3: 21, 4: 20, 5: 7}
PIN_NAMES = {1: "IO1", 6: "IO6", 7: "IO7", 20: "IO20", 21: "IO21"}
PIN_INVERT = False
# Logical pins with an ADC channel: ESP32-C3 ADC1 covers GPIO0..4 only (GPIO5 is ADC2, unusable
# next to Wi-Fi), so only pin 1 (GPIO1) can be read as analog.
ADC_PINS = (1,)
PWM_FREQ = 1000

_pwm = {}  # gpio -> machine.PWM while a pin is under PWM

# One hardware I2C (I2C0) free for the header, UART1 then UART0 (the console pads), no hardware
# SPI (the display owns SPI2), six LEDC channels, one I2S controller for the PDM sound output;
# I2C #1 defaults to SDA IO6 / SCL IO7.
spotpear_engines.configure(pin_names=PIN_NAMES, pin_map=PIN_MAP, hw={"i2c": (0,), "uart": (1, 0), "spi": (), "pdm": (0,)},
                           defaults={"i2c": {1: {"sda": "IO6", "scl": "IO7", "freq": 100000}}},
                           builtin_outputs={}, pwm_channels=6)


def _gpio(pin_number):
    gpio = PIN_MAP.get(pin_number)
    if gpio is None:
        raise RuntimeError("pin %s: this board has pins %s" % (pin_number, sorted(PIN_MAP)))
    return gpio


def _pwm_release(gpio):
    p = _pwm.pop(gpio, None)
    if p is not None:
        p.deinit()


def _level(level):
    v = 1 if int(level) != 0 else 0
    return 1 - v if PIN_INVERT else v


# Sets a pin high (1) or low (0)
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
    """Capacitive touch state of a pin: the ESP32-C3 has no touch peripheral."""
    _gpio(pin_number)
    raise RuntimeError("no touch pads on this board")


##############################################################################
##############################################################################
#
# Button related functions
#

_button1_user_callback = None
_button2_user_callback = None
_button_both_user_callback = None

last_button_ms = -1
_spbutton1_pressed = False
_spbutton2_pressed = False
_spbutton1 = None  # K1 (GPIO8) and K2 (GPIO10), machine.Pin objects once the interrupts are registered
_spbutton2 = None
# The pads have no external resistor (measured 2026-09-10: they float and drift without a pull, which
# fires the interrupt on its own), so the pads run with the internal pull-up and the buttons are
# taken as active-low: pressed = the pad at GND. If a press never registers on a board, the buttons
# short to 3.3 V instead: swap to PULL_DOWN and BUTTON_ACTIVE_LEVEL = 1 here.
# Both edges raise the interrupt; the handler waits BUTTON_SETTLE_MS for the contact to settle, reads
# the pad and reports a *change of state* only (0 -> 1 pressed, 1 -> 0 released); edges within
# BUTTON_DEBOUNCE_MS of an accepted change are bounce. get_button(n, event) hands each event out once.
BUTTON_PULL = machine.Pin.PULL_UP
BUTTON_ACTIVE_LEVEL = 0
BUTTON_EDGE = machine.Pin.IRQ_FALLING | machine.Pin.IRQ_RISING
BUTTON_DEBOUNCE_MS = 50
BUTTON_SETTLE_MS = 5
_last_edge_ms = [0, 0, 0]
_button_down = [False, False, False]  # the debounced state per button (index 1 and 2)
_spbutton1_released = False
_spbutton2_released = False


# A generated program calls init_display(), never board_setup(): the first get_button() or
# set_button_callback() registers the two interrupts (the S3 creates its Button the same way).
def _buttons():
    if _spbutton1 is None:
        button_setup_event_handler()


# Returns 1 once per event (the flag is consumed), else 0; not a live read of the pad.
# event: "pressed" (the pad went down) or "released" (it came back up), both debounced.
def get_button( button_number, event="pressed" ):
    global _spbutton1_pressed, _spbutton2_pressed, _spbutton1_released, _spbutton2_released
    _buttons()
    tval = False
    if event == "pressed":
        if button_number == 1:
            tval = _spbutton1_pressed
            _spbutton1_pressed = False
        elif button_number == 2:
            tval = _spbutton2_pressed
            _spbutton2_pressed = False
    elif event == "released":
        if button_number == 1:
            tval = _spbutton1_released
            _spbutton1_released = False
        elif button_number == 2:
            tval = _spbutton2_released
            _spbutton2_released = False
    return 1 if tval else 0


# Allow setting of callbacks from main user program
# NOTE: Any number other than 1 or 2 means 
#       both buttons 1 and 2 are pressed within a period of time
#
def set_button_callback(button_number, _callback):
    global _button1_user_callback, _button2_user_callback, _button_both_user_callback
    if button_number == 1:
        _button1_user_callback = _callback
    elif button_number == 2:
        _button2_user_callback = _callback
    else:  # Both buttons
        _button_both_user_callback = _callback
    _buttons()

# This is called from the IRQ via schedule
def safe_button_handler(pin):
    global last_button_ms, _spbutton1_pressed, _spbutton2_pressed, _spbutton1_released, _spbutton2_released, _button1_user_callback, _button2_user_callback, _button_both_user_callback, _spbutton1, _spbutton2
    # Determine which button
    otherbutton_pressed = False
    button = 0
    if pin == _spbutton1:
        otherbutton_pressed = _spbutton2_pressed
        button = 1
    elif pin == _spbutton2:
        otherbutton_pressed = _spbutton1_pressed
        button = 2
    else:
        return
    #
    # Get current time; a bounce of the same contact is not a second event
    current_ms = utime.ticks_ms()
    if utime.ticks_diff(current_ms, _last_edge_ms[button]) < BUTTON_DEBOUNCE_MS:
        return
    # Let the contact settle, then report a change of the debounced state only
    utime.sleep_ms(BUTTON_SETTLE_MS)
    down = pin.value() == BUTTON_ACTIVE_LEVEL
    if down == _button_down[button]:
        return
    _button_down[button] = down
    _last_edge_ms[button] = current_ms
    if not down:
        if button == 1:
            _spbutton1_released = True
        else:
            _spbutton2_released = True
        return
    # Handle first time button press
    if last_button_ms == -1:
        last_button_ms = current_ms + 9999  # Just a large number to avoid immediate trigger
    #
    # Check if both buttons pressed within 200ms
    delta_ms = utime.ticks_diff(current_ms, last_button_ms)
    if delta_ms < 200 and otherbutton_pressed:
        last_button_ms = current_ms
        #
        # If callback is defined, then do it
        if _button_both_user_callback is not None:
            _spbutton1_pressed = False
            _spbutton2_pressed = False
            _button_both_user_callback()
            return
    # Update last button time
    last_button_ms = current_ms
    #
    #
    if button == 1:
        # Event block callback for button 1
        if _button1_user_callback is not None:
            _spbutton1_pressed = False
            _button1_user_callback()
            return
        #
        # For manual button reads
        _spbutton1_pressed = True
        return
    #
    if button == 2:
        # Event block callback for button 2
        if _button2_user_callback is not None:
            _spbutton2_pressed = False
            _button2_user_callback()
            return
        #
        # For manual button reads
        _spbutton2_pressed = True
        return



# ISR cant allocate memory so we use schedule to call a function later
def button1_handler(pin):
    micropython.schedule(safe_button_handler, pin)

def button2_handler(pin):
    micropython.schedule(safe_button_handler, pin)

def button_setup_event_handler():
    from machine import Pin
    global _spbutton1_pressed, _spbutton2_pressed, _spbutton1, _spbutton2
    #
    # Setup buttons with IRQs
    _spbutton1_pressed = False
    _spbutton1 = Pin(8, Pin.IN, BUTTON_PULL)
    _spbutton1.irq(trigger=BUTTON_EDGE, handler=button1_handler)
    #
    _spbutton2_pressed = False
    _spbutton2 = Pin(10, Pin.IN, BUTTON_PULL)
    _spbutton2.irq(trigger=BUTTON_EDGE, handler=button2_handler)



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
def fs_rm( filename="main.py" ):
    try:
        os.remove(filename)
    except OSError:
        pass

# Create a file from stdin
def fs_write( filename="main.py" ):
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
# Engines: numbered I2C / UART / SPI / PWM instances and sound outputs on the header pins
# (spotpear_engines, docs/design-engines-and-packs.md). Pins by silk name ("IO6") or GPIO.
#

def pin_gpio(pin):
    """GPIO number of a header pad ("IO6" or 6); RuntimeError for a pad that is not on the header."""
    return spotpear_engines.pin_gpio(pin)


def pin_name(gpio):
    return spotpear_engines.pin_name(gpio)


def engines():
    return spotpear_engines.engines()


def disable(kind, n=1):
    """Release an engine ("i2c", "uart", "spi", "pwm", "buzzer" or a pack's kind) and its pins."""
    spotpear_engines.disable(kind, n)


def enable_i2c(n, sda, scl, freq=100000):
    """I2C #n on two header pins (#1 is the hardware controller, #2.. software); freq in Hz or kHz."""
    return spotpear_engines.enable_i2c(n, sda, scl, freq)


def i2c(n=1):
    """The shared machine.I2C of I2C #n; #1 exists on SDA IO6 / SCL IO7 without an enable."""
    return spotpear_engines.i2c(n)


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
    """UART #n on two header pins: #1 is UART1, #2 is UART0 (the console pads IO20/IO21)."""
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
    """SPI #n on header pins: software SPI on this board (the display owns the hardware SPI)."""
    return spotpear_engines.enable_spi(n, sck, mosi, miso, baud)


def spi(n=1):
    return spotpear_engines.spi(n)


def spi_write(n, data):
    return spotpear_engines.spi_write(n, data)


def spi_read(n, nbytes, write=0):
    return spotpear_engines.spi_read(n, nbytes, write)


def enable_pwm(n, pin, freq=1000):
    """PWM #n on a header pin at freq Hz (duty 0 until pwm_set)."""
    return spotpear_engines.enable_pwm(n, pin, freq)


def pwm(n=1):
    return spotpear_engines.pwm(n)


def pwm_set(n, duty_0_1023, freq=None):
    return spotpear_engines.pwm_set(n, duty_0_1023, freq)


def pwm_freq(n, freq):
    return spotpear_engines.pwm_freq(n, freq)


def enable_buzzer(n, pin):
    """A passive buzzer on a header pin as sound output #n (tones and notes through PWM)."""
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
    spotpear_engines.set_sound_output(kind, n)


def sound_output():
    return spotpear_engines.sound_output()


def sound_output_name():
    return spotpear_engines.sound_output_name()


def set_volume(percent):
    """Volume 0..100 of the sound output."""
    return spotpear_engines.set_volume(percent)


def set_speaker_mute(mute=1):
    """Mute (1) or unmute (0) the speaker: the sound output's volume is held at 0 while muted, the set
    volume comes back on unmute (API 1.8.0)."""
    return spotpear_engines.set_mute(int(mute) != 0)


def play_tone(freq, ms):
    """A tone of freq Hz for ms milliseconds on the sound output (blocking)."""
    spotpear_engines.play_tone(freq, ms)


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
