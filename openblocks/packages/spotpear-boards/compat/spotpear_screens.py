# SPDX-License-Identifier: MIT
# Attached displays as screens for the drawing blocks (SpotPear compatibility layer, docs/design-driver-import.md).
#
# A Screen is an LVGL display of its own next to the board's: LVGL renders RGB565 into a few rows of draw buffer,
# the flush lights a pixel of the panel's 1-bit frame when any of red, green or blue is at least half on (the AI
# Dog's oled.py does the same), and only the pages and columns a flush covers go out over the bus. The panel is a
# driver object in the SSD1306 family: `buffer` (MONO_VLSB, width x height/8), `write_cmd`, `write_data`,
# `contrast`, `invert` (micropython-lib's ssd1306 as it is), or anything with `buffer` and `show()`.
#
# Two ways to use one:
# - additional: the board's screen keeps the stage; the screen's own methods draw on it (clear, text, line, rect);
# - primary: use(screen) sends the board's drawing, sprite and say blocks to it (LVGL's default display and the
#   board module's canvas); use(None) gives them back to the board's screen.
# The board setting "primary-display" picks the screen a program starts on: with "attached" the first Screen set up
# makes itself primary, unless a use() came first; with "board" (the default) the board's screen stays it.
#
# A generated program makes its Screens (setups) before init_display() (code). LVGL makes the first display it
# creates the default, and the board module builds its own screen on the default display, so a Screen made before
# the board's display exists waits: it opens its display right after the board module's _new_screen().
import lvgl as lv
import micropython
import spotpear_draw

# An RGB565 pixel is lit when red >= 16/32, green >= 32/64 or blue >= 16/32: these bits in native order. Some
# builds hand the flush its pixels byte-swapped (the C3's); the first frame, a red one, tells which (_calibrate).
LIT_MASK = 0x8410
LIT_MASK_SWAPPED = 0x1084


@micropython.viper
def _threshold(src, w: int, h: int, x0: int, y0: int, frame, fw: int, fh: int, mask: int):
    """w x h RGB565 pixels at (x0, y0) -> the MONO_VLSB frame (fw x fh), clipped to it."""
    s = ptr16(src)
    f = ptr8(frame)
    for y in range(h):
        yy = y0 + y
        if yy < 0 or yy >= fh:
            continue
        bit = 1 << (yy & 7)
        row = (yy >> 3) * fw
        for x in range(w):
            xx = x0 + x
            if xx < 0 or xx >= fw:
                continue
            if s[y * w + x] & mask:
                f[row + xx] = f[row + xx] | bit
            else:
                f[row + xx] = f[row + xx] & (0xFF ^ bit)


class Screen:
    def __init__(self, panel, width=None, height=None, rows=16):
        self.panel = panel
        self.width = width or panel.width
        self.height = height or panel.height
        self.rows = rows
        self.flushes = 0
        self.mask = LIT_MASK
        self._calibrating = False
        self._out = bytearray(self.width * ((self.height + 7) // 8))
        self.disp = None
        self.canvas = None
        board_up = lv.is_initialized() and lv.display_get_default() is not None
        if board_up or not _wait(self):
            self._open()

    def _open(self):
        """This screen's LVGL display and canvas, next to the board's (which stays the default)."""
        w, h = self.width, self.height
        if not lv.is_initialized():
            lv.init()
        import lv_utils

        if not lv_utils.event_loop.is_running():
            self._loop = lv_utils.event_loop()
        board = lv.display_get_default()
        self._draw_buf = lv.draw_buf_create(w, self.rows, lv.COLOR_FORMAT.RGB565, 0)
        self.disp = lv.display_create(w, h)
        self.disp.set_color_format(lv.COLOR_FORMAT.RGB565)
        self.disp.set_draw_buffers(self._draw_buf, None)
        self.disp.set_render_mode(lv.DISPLAY_RENDER_MODE.PARTIAL)
        self.disp.set_flush_cb(self._flush)
        # The screen and canvas are made while this display is the default, so they belong to it.
        self.disp.set_default()
        try:
            scr = lv.obj()
            lv.screen_load(scr)
            self.canvas = spotpear_draw.Canvas(scr, w, h)
        finally:
            if board is not None:
                board.set_default()
        self._calibrate()
        _first(self)

    def _ready(self):
        """The canvas, bringing the board's screen up first when this one is still waiting for it."""
        if self.canvas is None:
            import spotpear

            spotpear._surface()  # init_display(), which opens the waiting screens
            if self.canvas is None:  # the board module brought its screen up some other way
                _waiting.remove(self)
                self._open()
        return self.canvas

    def _calibrate(self):
        # One red frame, never sent to the panel: native RGB565 red is 0xF800, swapped it reads 0x00F8.
        self.canvas.fill(0xFF0000)
        self._calibrating = True
        try:
            lv.refr_now(self.disp)
        finally:
            self._calibrating = False
        self.canvas.fill(0)

    def _flush(self, disp, area, color_p):
        # flush_ready() must run whatever happens here, or LVGL waits for it for ever.
        try:
            w = area.x2 - area.x1 + 1
            h = area.y2 - area.y1 + 1
            pixels = color_p.__dereference__(w * h * 2)
            if self._calibrating:
                if area.x1 == 0 and area.y1 == 0:
                    self.mask = LIT_MASK_SWAPPED if pixels[0] == 0xF8 and pixels[1] == 0x00 else LIT_MASK
                return
            _threshold(pixels, w, h, area.x1, area.y1, self.panel.buffer, self.width, self.height, self.mask)
            self.send(max(0, area.x1), max(0, area.y1), min(self.width - 1, area.x2), min(self.height - 1, area.y2))
            self.flushes += 1
        finally:
            disp.flush_ready()

    def send(self, x1, y1, x2, y2):
        """Send the pages rows y1..y2 touch, columns x1..x2, from the panel's frame."""
        if x2 < x1 or y2 < y1:
            return
        panel = self.panel
        if not hasattr(panel, "write_data"):
            panel.show()
            return
        p1, p2 = y1 >> 3, y2 >> 3
        n = x2 - x1 + 1
        out = memoryview(self._out)[: n * (p2 - p1 + 1)]
        frame = memoryview(panel.buffer)
        for i, page in enumerate(range(p1, p2 + 1)):
            out[i * n : (i + 1) * n] = frame[page * self.width + x1 : page * self.width + x2 + 1]
        offset = (128 - self.width) // 2 if self.width < 128 else 0  # narrow panels use centred columns
        for cmd in (0x21, x1 + offset, x2 + offset, 0x22, p1, p2):  # column range, page range
            panel.write_cmd(cmd)
        panel.write_data(out)

    # -- additional: drawing on this screen while the board's keeps the stage -----------------------
    def clear(self, color=0):
        self._ready().fill(color)

    def text(self, text, x, y, color=0xFFFFFF, size=12, font="Montserrat"):
        self._ready().text(str(text), x, y, color, size, font)

    def line(self, x1, y1, x2, y2, color=0xFFFFFF, width=1):
        self._ready().line(x1, y1, x2, y2, color, width)

    def rect(self, x, y, width, height, color=0xFFFFFF):
        self._ready().rect(x, y, width, height, color)

    def refresh(self):
        """Draw what changed now instead of at the next LVGL tick."""
        self._ready()
        lv.refr_now(self.disp)

    # -- the panel ----------------------------------------------------------------------------------
    def brightness(self, percent):
        percent = max(0, min(100, int(percent)))
        self.panel.contrast(percent * 255 // 100)

    def invert(self, on):
        self.panel.invert(1 if on else 0)


_waiting = []  # Screens made before the board's display, opened by the board module's _new_screen()


def _wait(screen):
    """Queue `screen` until the board's display exists; False on a board module without _new_screen()."""
    import spotpear

    if not hasattr(spotpear, "_new_screen"):
        return False
    if not _waiting:
        board_new_screen = spotpear._new_screen

        def _new_screen():
            board_new_screen()  # on the board's display: it is the default, made while no other display exists
            spotpear._new_screen = board_new_screen
            while _waiting:
                _waiting.pop(0)._open()

        spotpear._new_screen = _new_screen
    _waiting.append(screen)
    return True


_board = None
_chosen = False  # use() has picked the primary screen (the setting or a switch block): the setting is done


def _first(screen):
    """Make `screen` primary when the board setting says the first attached screen is ("attached")."""
    if _chosen:
        return
    try:
        import spotpear_settings
    except ImportError:
        return
    if spotpear_settings.get("primary-display") == "attached":
        use(screen)


def use(screen):
    """Draw the board's drawing, sprite and say blocks on `screen` (primary), or on the board's own with None."""
    global _board, _chosen
    import spotpear

    _chosen = True
    if screen is not None:
        screen._ready()
    if _board is None:
        spotpear._surface()  # the board's screen first, so _board is the board's
        _board = (lv.display_get_default(), spotpear._canvas)
    disp, canvas = _board if screen is None else (screen.disp, screen.canvas)
    if disp is not None:
        disp.set_default()
    spotpear._canvas = canvas
