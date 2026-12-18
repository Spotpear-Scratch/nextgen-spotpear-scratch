# spotpear_microbit: the micro:bit's LED matrix and buttons for MakeCode extension modules on this board. The
# firmware's CODAL-shaped runtime (cmodules/spotpear_codal: spotpear_display.cpp, spotpear_buttons.c) calls these.
#
# The LED matrix: a 5x5 grid of square LEDs, unlit black and lit red (the micro:bit V2's) or white (the
# "matrix-color" setting), drawn from the first display call of an extension until the program ends. It sits on
# LVGL's top layer as objects of its own, above the canvas, the sprites and the shapes of the program, and never
# draws into them: LVGL redraws what is under it, and the program keeps drawing as before. It takes most of the
# screen, centred, or a corner (the "matrix-size" setting); on the round screens it stays inside the circle. It
# lets touches through to what is under it. An LVGL timer in the loop that draws the screen steps CODAL's
# animations (the firmware's tick).
#
# The buttons: A is the board's first button, B its second, or on the boards with one button the touch screen (the
# "button-b" setting: "touch" or "none"), and the logo the touch screen; the firmware polls them.
#
# SPDX-License-Identifier: MIT
import lvgl as lv
import spotpear
import spotpear_settings

COLORS = {"red": 0xFF0000, "white": 0xFFFFFF}
GRID_COLOR = 0x202020  # between the LEDs: dark grey, so the unlit (black) LEDs show as a grid
LOOP_MS = 40  # the timers run in LVGL's 25 Hz loop

_panel = None
_cells = None
_levels = None
_color = COLORS["red"]
_timers = []


def geometry(width, height, round_screen, size):
    """(x, y, side, cell, gap) of the grid: 5 cells and 6 gaps of a fifth of a cell. "full" takes most of the
    screen, centred; "corner" a smaller grid at the top right. On a round screen the whole grid stays inside the
    circle: its sides are at most 68% of the diameter when centred, and its outer corner is on the circle's 45
    degree line in the corner."""
    d = min(width, height)
    if size == "corner":
        want = d * 3 // 10 if round_screen else d * 2 // 5
    else:
        want = d * 68 // 100 if round_screen else d * 9 // 10
    gap = max(1, want // 31)
    cell = (want - 6 * gap) // 5
    side = 5 * cell + 6 * gap
    if size == "corner":
        if round_screen:
            r = d // 2
            reach = r * 67 // 100  # cos 45 degrees of 95% of the radius
            x = width // 2 + reach - side
            y = height // 2 - reach
        else:
            x = width - side - 2
            y = 2
    else:
        x = (width - side) // 2
        y = (height - side) // 2
    return x, y, side, cell, gap


def _plain(o):
    o.remove_flag(lv.obj.FLAG.SCROLLABLE)
    o.remove_flag(lv.obj.FLAG.CLICKABLE)
    o.set_style_border_width(0, lv.PART.MAIN)
    o.set_style_pad_all(0, lv.PART.MAIN)
    o.set_style_radius(0, lv.PART.MAIN)
    o.set_style_bg_opa(lv.OPA.COVER, lv.PART.MAIN)


def _screen():
    """The board's screen, brought up as a program does when nothing has drawn yet."""
    if spotpear._canvas is None:
        spotpear.init_display()


def start_matrix(tick, shown=True):
    """Draw the grid, every LED off, and call tick() in LVGL's loop until the program ends."""
    global _panel, _cells, _levels, _color
    _screen()
    _color = COLORS.get(spotpear_settings.get("matrix-color", "red"), COLORS["red"])
    x, y, side, cell, gap = geometry(spotpear.SCREEN_WIDTH, spotpear.SCREEN_HEIGHT,
                                     getattr(spotpear, "_SCREEN_ROUND", False),
                                     spotpear_settings.get("matrix-size", "full"))
    _panel = lv.obj(lv.layer_top())
    _plain(_panel)
    _panel.set_pos(x, y)
    _panel.set_size(side, side)
    _panel.set_style_bg_color(lv.color_hex(GRID_COLOR), lv.PART.MAIN)
    _cells = []
    for i in range(25):
        c = lv.obj(_panel)
        _plain(c)
        c.set_pos(gap + (i % 5) * (cell + gap), gap + (i // 5) * (cell + gap))
        c.set_size(cell, cell)
        c.set_style_bg_color(lv.color_hex(0), lv.PART.MAIN)
        _cells.append(c)
    _levels = bytearray(25)
    show_matrix(shown)
    _timers.append(lv.timer_create(lambda t: tick(), LOOP_MS, None))


def _level_color(level):
    """The LED's colour at level 0..255: black when off, else the matrix colour scaled from an eighth up, so that
    the dimmest LED still shows lit (a real LED at brightness 1 glows; a screen pixel at 1/255 is black)."""
    if level <= 0:
        return 0
    level = 32 + level * 223 // 255
    r = (_color >> 16) * level // 255
    g = ((_color >> 8) & 0xFF) * level // 255
    b = (_color & 0xFF) * level // 255
    return (r << 16) | (g << 8) | b


def draw_matrix(levels):
    """The 25 LEDs' levels (bytes, row by row): only those that changed are restyled."""
    if _cells is None:
        return
    for i in range(25):
        v = levels[i]
        if v != _levels[i]:
            _levels[i] = v
            _cells[i].set_style_bg_color(lv.color_hex(_level_color(v)), lv.PART.MAIN)


def show_matrix(shown):
    """Hide the grid (CODAL's display.disable()) or show it again (enable())."""
    if _panel is None:
        return
    if shown:
        _panel.remove_flag(lv.obj.FLAG.HIDDEN)
    else:
        _panel.add_flag(lv.obj.FLAG.HIDDEN)


def touched():
    """Whether the touch screen is pressed now, as LVGL last read it."""
    t = getattr(spotpear, "_touch", None)
    return bool(t is not None and t.last[0])


def buttons(touch_input):
    """(A, B, logo) for the firmware: a GPIO, -1 (not on this board) or -2 (the touch screen). When one is the
    touch screen, touch_input(pressed) is called in LVGL's loop from now on."""
    gpios = getattr(spotpear, "_CODAL_BUTTONS", ())
    has_touch = hasattr(spotpear, "touch_get")
    a = gpios[0] if len(gpios) > 0 else -1
    if len(gpios) > 1:
        b = gpios[1]
    elif has_touch and spotpear_settings.get("button-b", "touch") == "touch":
        b = -2
    else:
        b = -1
    logo = -2 if has_touch else -1
    if b == -2 or logo == -2:
        _screen()
        _timers.append(lv.timer_create(lambda t: touch_input(touched()), LOOP_MS, None))
    return (a, b, logo)
