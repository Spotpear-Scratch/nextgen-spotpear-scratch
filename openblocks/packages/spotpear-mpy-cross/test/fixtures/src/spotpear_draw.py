# spotpear_draw: the drawing surface shared by the SpotPear boards (docs/design-display-drawing.md).
#
# One full-screen lv.canvas per screen; every pen block paints into its RGB565 buffer and no LVGL
# object is created per call. MicroPython's framebuf wraps the same bytearray and does in C what it
# can (fill, pixel, filled rectangle, filled circle, 1-pixel line); LVGL's draw API through a canvas
# layer paints the rest (text with the compiled-in fonts, thick lines, outlines with a thickness,
# rounded corners, arcs). Both write native RGB565; the display driver byte-swaps at flush.
# LVGL's 25 Hz event loop refreshes the panel: nothing here forces a refresh (decision 4).
#
# The buffer is kept on the Canvas object, which the board module holds in a module global: LVGL
# only has a raw pointer to it and the garbage collector must never free it under LVGL (TODO 53).

import lvgl as lv
import framebuf

# Colour order (TODO 49, verified by eye on the MiniTV 2026-09-09). Block colours arrive as
# 0xRRGGBB; this panel shows the green and blue components exchanged, on the framebuf path and on
# LVGL's draw path alike (red/green/blue, white/yellow/cyan/magenta swatches, coloured text and an
# arc all checked with the switch off and on). So the low two bytes are swapped before any pixel or
# LVGL colour is made -- what the inherited rbg_to_rgb() always did. False = pass 0xRRGGBB through.
SWAP_GB = True

DEFAULT_BACKGROUND = 0x003a57  # the colour clear_screen() used since OpenBlock
GRID_BORDER_COLOR = 0x000000  # 1-pixel border around each lit show-image cell (as the old objects had)


def _px(v):
    """LVGL and framebuf want integers; block arithmetic such as (90 / 2) yields floats."""
    return int(round(v))


def to_rgb(color):
    """Block colour -> LVGL 0xRRGGBB (the single place the colour order is decided)."""
    c = int(color) & 0xFFFFFF
    if SWAP_GB:
        c = (c & 0xFF0000) | ((c & 0xFF) << 8) | ((c >> 8) & 0xFF)
    return c


def rgb565(rgb):
    """0xRRGGBB -> the 16-bit RGB565 value framebuf writes (native byte order, as LVGL's buffer)."""
    return ((rgb >> 8) & 0xF800) | ((rgb >> 5) & 0x07E0) | ((rgb >> 3) & 0x1F)


def rgb(r, g, b):
    """Block colour 0xRRGGBB from three 0..255 components (clamped)."""
    def c(v):
        return max(0, min(255, int(v)))
    return (c(r) << 16) | (c(g) << 8) | c(b)


# The fonts compiled into both images (design decision 11): (family, size) -> lv attribute.
# Montserrat 12/14/16 are our own 1- and 2-bit hinted builds (cmodules/spotpear_fonts, hard edges
# on the pixel grid); Montserrat 24 and UNSCII 8/16 are LVGL built-ins (patches/0002-lvgl-fonts).
FONTS = {
    ("montserrat", 12): "spotpear_montserrat_12",
    ("montserrat", 14): "spotpear_montserrat_14",
    ("montserrat", 16): "spotpear_montserrat_16",
    ("montserrat", 24): "font_montserrat_24",
    ("unscii", 8): "font_unscii_8",
    ("unscii", 16): "font_unscii_16",
}
FALLBACK_FONT = "font_unscii_8"


def font_names():
    """The fonts a program can ask for, as the block menu names them ("Montserrat-14", ...)."""
    return tuple("%s%s-%d" % (family[0].upper(), family[1:], size) for family, size in sorted(FONTS))


def font_for(size=14, font="Montserrat"):
    """The LVGL font for a family and size; anything not compiled in falls back to Unscii-8."""
    try:
        size = _px(size)
    except (TypeError, ValueError):
        size = 0
    name = FONTS.get((str(font).strip().lower(), size), FALLBACK_FONT)
    return getattr(lv, name)


def grid_geometry(n, border, width, height):
    """(cell_width, cell_height) of an NxN grid with `border` pixels around every cell."""
    return (width - border * (n + 1)) // n, (height - border * (n + 1)) // n


class Canvas:
    """A full-screen RGB565 canvas that pen blocks paint into."""

    def __init__(self, parent, width, height):
        self.width = width
        self.height = height
        self.buf = bytearray(width * height * 2)
        self.fb = framebuf.FrameBuffer(self.buf, width, height, framebuf.RGB565)
        self.obj = lv.canvas(parent)
        self.obj.set_buffer(self.buf, width, height, lv.COLOR_FORMAT.RGB565)
        self.obj.set_pos(0, 0)
        # Reused across calls so a draw allocates nothing after the first one.
        self._layer = None
        self._area = None
        self._rect_dsc = None
        self._line_dsc = None
        self._arc_dsc = None
        self._label_dsc = None
        self._image_dsc = None
        self._image_src = None

    # -- framebuf path -----------------------------------------------------------------------

    def _c565(self, color):
        return rgb565(to_rgb(color))

    def fill(self, color):
        self.fb.fill(self._c565(color))
        self.obj.invalidate()

    def pixel(self, x, y, color):
        self.fb.pixel(_px(x), _px(y), self._c565(color))
        self.obj.invalidate()

    def rect(self, x, y, width, height, color):
        self.fb.fill_rect(_px(x), _px(y), _px(width), _px(height), self._c565(color))
        self.obj.invalidate()

    def circle(self, x, y, radius, color):
        r = _px(radius)
        self.fb.ellipse(_px(x), _px(y), r, r, self._c565(color), True)
        self.obj.invalidate()

    def grid(self, grid, border, color, width, height, border_color=GRID_BORDER_COLOR):
        """NxN grid of 0/1 cells scaled into width x height pixels; lit cells are filled and get
        a 1-pixel border (the look of the old per-cell objects)."""
        n = len(grid)
        if n == 0 or any(len(row) != n for row in grid):
            raise ValueError("Grid must be NxN")
        border, width, height = _px(border), _px(width), _px(height)
        cw, ch = grid_geometry(n, border, width, height)
        fill = self._c565(color)
        edge = self._c565(border_color)
        fb = self.fb
        for row in range(n):
            y = border + row * (ch + border)
            cells = grid[row]
            for col in range(n):
                if cells[col] == 1:
                    x = border + col * (cw + border)
                    fb.fill_rect(x, y, cw, ch, fill)
                    fb.rect(x, y, cw, ch, edge)
        self.obj.invalidate()

    # -- LVGL draw path (a layer over the same buffer) ---------------------------------------

    def _begin(self):
        if self._layer is None:
            self._layer = lv.layer_t()
        self.obj.init_layer(self._layer)
        return self._layer

    def _end(self):
        self.obj.finish_layer(self._layer)  # dispatches the draw tasks and invalidates the canvas

    def _coords(self, x1, y1, x2, y2):
        if self._area is None:
            self._area = lv.area_t()
        a = self._area
        a.x1, a.y1, a.x2, a.y2 = x1, y1, x2, y2
        return a

    def line(self, x1, y1, x2, y2, color, width=1):
        if _px(width) <= 1:
            self.fb.line(_px(x1), _px(y1), _px(x2), _px(y2), self._c565(color))
            self.obj.invalidate()
            return
        if self._line_dsc is None:
            self._line_dsc = lv.draw_line_dsc_t()
        d = self._line_dsc
        d.init()
        d.p1.x, d.p1.y = _px(x1), _px(y1)
        d.p2.x, d.p2.y = _px(x2), _px(y2)
        d.color = lv.color_hex(to_rgb(color))
        d.width = _px(width)
        d.opa = lv.OPA.COVER
        layer = self._begin()
        lv.draw_line(layer, d)
        self._end()

    def _rect_dsc_init(self):
        if self._rect_dsc is None:
            self._rect_dsc = lv.draw_rect_dsc_t()
        d = self._rect_dsc
        d.init()
        return d

    def rect_outline(self, x, y, width, height, color, thickness=1, radius=0):
        x, y, width, height = _px(x), _px(y), _px(width), _px(height)
        if _px(thickness) <= 1 and _px(radius) == 0:
            self.fb.rect(x, y, width, height, self._c565(color))
            self.obj.invalidate()
            return
        d = self._rect_dsc_init()
        d.bg_opa = lv.OPA.TRANSP
        d.border_color = lv.color_hex(to_rgb(color))
        d.border_width = _px(thickness)
        d.border_opa = lv.OPA.COVER
        d.radius = _px(radius)
        layer = self._begin()
        lv.draw_rect(layer, d, self._coords(x, y, x + width - 1, y + height - 1))
        self._end()

    def rounded_rect(self, x, y, width, height, radius, color):
        x, y, width, height = _px(x), _px(y), _px(width), _px(height)
        d = self._rect_dsc_init()
        d.bg_color = lv.color_hex(to_rgb(color))
        d.bg_opa = lv.OPA.COVER
        d.border_width = 0
        d.radius = _px(radius)
        layer = self._begin()
        lv.draw_rect(layer, d, self._coords(x, y, x + width - 1, y + height - 1))
        self._end()

    def image(self, src, x, y, width, height):
        """An LVGL image file (its path with the file-system driver letter, 'S:/assets/...') drawn
        into the canvas with its top-left corner at panel (x, y) and its own size; transparent
        pixels leave the canvas as it was. LVGL streams the file through its decoder, nothing of
        it stays in RAM after the draw (backdrops, docs/design-sprites-and-sound.md decision 12)."""
        if self._image_dsc is None:
            self._image_dsc = lv.draw_image_dsc_t()
        d = self._image_dsc
        d.init()
        self._image_src = src  # the binding hands LVGL a pointer into the string: keep it alive
        d.src = src
        d.opa = lv.OPA.COVER
        x, y, width, height = _px(x), _px(y), _px(width), _px(height)
        # The draw runs LVGL's decoder over the file through Python callbacks for ~150 ms on a
        # 240x240 panel; a Ctrl-C from the editor (it sends four before every raw-REPL exchange,
        # e.g. the identification right after a reboot) landing inside would unwind LVGL half way
        # and hang the board (TODO 58), so interrupts are held off and delivered afterwards.
        was = _interrupt_char() if _interrupt_char is not None else 3
        _kbd_intr(-1)
        try:
            layer = self._begin()
            lv.draw_image(layer, d, self._coords(x, y, x + width - 1, y + height - 1))
            self._end()
        finally:
            _kbd_intr(was)
            pending = was != -1 and ctrl_c_pending()
        if pending:
            raise KeyboardInterrupt

    def arc(self, x, y, radius, start, end, color, thickness=4):
        """Arc of a circle centred on (x, y): angles in degrees, clockwise from 3 o'clock, the
        stroke `thickness` pixels wide inside `radius`."""
        if self._arc_dsc is None:
            self._arc_dsc = lv.draw_arc_dsc_t()
        d = self._arc_dsc
        d.init()
        d.center.x, d.center.y = _px(x), _px(y)
        d.radius = _px(radius)
        d.start_angle = _px(start)
        d.end_angle = _px(end)
        d.width = _px(thickness)
        d.color = lv.color_hex(to_rgb(color))
        d.opa = lv.OPA.COVER
        layer = self._begin()
        lv.draw_arc(layer, d)
        self._end()

    def circle_outline(self, x, y, radius, color, thickness=1):
        self.arc(x, y, radius, 0, 360, color, thickness)

    def text(self, text, x, y, color, size=14, font="Montserrat"):
        """Text at (x, y) in a compiled-in font (font_for), wrapped at the right edge of the canvas."""
        if self._label_dsc is None:
            self._label_dsc = lv.draw_label_dsc_t()
        d = self._label_dsc
        d.init()
        d.text = str(text)
        d.font = font_for(size, font)
        d.color = lv.color_hex(to_rgb(color))
        d.opa = lv.OPA.COVER
        layer = self._begin()
        lv.draw_label(layer, d, self._coords(_px(x), _px(y), self.width - 1, self.height - 1))
        self._end()


import micropython

_kbd_intr = micropython.kbd_intr  # indirection so the host tests can watch what the guard restores

try:
    # cmodules/spotpear_stdin, both images: the port's stdin ring buffer and the interrupt character
    from spotpear_stdin import pending_ctrl_c as _pending_ctrl_c, interrupt_char as _interrupt_char
except ImportError:
    _pending_ctrl_c = None
    _interrupt_char = None


def ctrl_c_pending():
    """Whether a Ctrl-C arrived while interrupts were held off (it sits in stdin as a plain 0x03
    byte). The C helper removes those bytes and leaves every other byte in place; without it
    (a host build) nothing is inspected, because draining stdin from Python would eat the REPL's
    and the program's own input."""
    if _pending_ctrl_c is None:
        return False
    return _pending_ctrl_c() > 0


def guard_event_loop():
    """Keep Ctrl-C out of LVGL's C code. The 25 Hz event loop runs LVGL's timers from a scheduled
    callback; a KeyboardInterrupt delivered while a Python callback of LVGL's is running (the
    panel flush, a file read of a sprite costume, an animation step) unwinds LVGL half way and it
    then waits forever (seen on the MiniTV, TODO 58). Interrupts are switched off around each
    timer pass (while a program runs; the REPL prompt keeps its own -1). A Ctrl-C that arrived
    during the pass is a plain byte by then: when one is found the loop is frozen (`disable()`, the panel stops updating) so that the next Ctrl-C, which the
    editor sends 40 ms later, reaches the program's own code. `init_display()` starts a fresh
    loop after the reboot the next upload causes."""
    import lv_utils
    loop = lv_utils.event_loop.current_instance()
    if loop is None or getattr(loop, "_spotpear_guarded", False):
        return loop
    inner = loop.task_handler

    def guarded(arg):
        # 3 while a program runs; -1 while the friendly REPL reads a line, and then Ctrl-C is a plain
        # byte that readline handles (restoring 3 there made the next Ctrl-C raise inside readline:
        # "NLR jump failed", reboot). Only a running program gets the masked Ctrl-C treatment.
        was = _interrupt_char() if _interrupt_char is not None else 3
        _kbd_intr(-1)
        try:
            inner(arg)
        finally:
            _kbd_intr(was)
            if was != -1 and ctrl_c_pending():
                loop.disable()

    loop.task_handler = guarded
    loop.task_handler_ref = guarded
    loop._spotpear_guarded = True
    return loop
