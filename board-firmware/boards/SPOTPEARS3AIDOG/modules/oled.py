# oled.py - the AI Dog's 128x64 monochrome OLED: an SSD1306 / SH1106 driver on machine.I2C and the LVGL 9 display
# on top of it. WORK IN PROGRESS: written before the dog arrived (README.ESP32-S3-AI-Dog.md).
#
# Which controller, which pin is SDA and the address are not known yet: they are the constants below, in one place.
# Every one of them is marked TO VERIFY.
#
# How the picture gets to the panel (README.ESP32-S3-AI-Dog.md, "Display"): LVGL renders RGB565 like on the other
# boards (spotpear_draw's canvas, sprites, shapes and text unchanged) into a full-frame draw buffer. The flush
# callback turns the flushed area into 1 bit per pixel (_threshold, viper: native code): a pixel is lit when any of
# its red, green or blue is at least half on, so red or blue drawings show (LVGL's own I1 format thresholds on
# luminance at 127 and would drop pure red and blue). The 1-bit frame is kept in the controllers' page layout (8 rows
# per byte, LSB on top, framebuf's MONO_VLSB), and only the pages and columns that changed go out over I2C.
import framebuf
import micropython
import lvgl as lv
import machine

# ---- configuration (TO VERIFY on the real dog) -------------------------------------------------------------------
CONTROLLER = "ssd1306"  # TO VERIFY on the real dog: "ssd1306" or "sh1106" (the vendor firmware's strings say which)
I2C_ID = 0
I2C_SDA = 41  # TO VERIFY on the real dog: SDA may be IO42 and SCL IO41 (an I2C scan with both orders tells)
I2C_SCL = 42  # TO VERIFY on the real dog
I2C_FREQ = 400_000  # TO VERIFY on the real dog: 400 kHz is what both controllers are specified for
ADDR = 0x3C  # TO VERIFY on the real dog: 0x3C (SA0 low) or 0x3D
WIDTH = 128
HEIGHT = 64  # TO VERIFY on the real dog: a 128x32 panel would need 32 here and COM pins 0x02
FLIP = False  # TO VERIFY on the real dog: True turns the picture by 180 degrees (segment remap + COM scan)
SH1106_COLUMN_OFFSET = 2  # the SH1106 has 132 columns; a 128-wide glass usually starts at column 2 (TO VERIFY)
CONTRAST = 0xCF  # TO VERIFY on the real dog

PAGES = HEIGHT // 8

# SSD1306, page addressing mode (the SH1106 has no other): display off, clock, mux, offset, start line, charge
# pump on, page addressing, segment remap, COM scan, COM pins, contrast, pre-charge, VCOMH, resume from RAM, normal.
SSD1306_INIT = (
    b"\xae", b"\xd5\x80", bytes((0xA8, HEIGHT - 1)), b"\xd3\x00", b"\x40", b"\x8d\x14", b"\x20\x02",
    b"\xda\x12" if HEIGHT == 64 else b"\xda\x02", b"\xd9\xf1", b"\xdb\x40", b"\xa4", b"\xa6",
)
# SH1106: no charge pump command and no addressing modes; DC-DC on (0xAD 0x8B), pump voltage 8.0 V (0x32).
SH1106_INIT = (
    b"\xae", b"\xd5\x80", bytes((0xA8, HEIGHT - 1)), b"\xd3\x00", b"\x40", b"\xad\x8b", b"\x32",
    b"\xda\x12", b"\xd9\x22", b"\xdb\x35", b"\xa4", b"\xa6",
)


# An RGB565 pixel is lit when red >= 16/32, green >= 32/64 or blue >= 16/32: the bits 0x8410.
LIT_MASK = 0x8410


@micropython.viper
def _threshold(src, w: int, h: int, x0: int, y0: int, frame, fw: int, fh: int):
    """w x h native RGB565 pixels (src) at (x0, y0) -> the MONO_VLSB frame (fw x fh), clipped to it."""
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
            if s[y * w + x] & 0x8410:
                f[row + xx] = f[row + xx] | bit
            else:
                f[row + xx] = f[row + xx] & (0xFF ^ bit)


class Panel:
    """The controller over I2C: init, contrast, power, invert and page writes."""

    def __init__(self, i2c=None, controller=CONTROLLER, addr=ADDR, flip=FLIP):
        if i2c is None:
            i2c = machine.I2C(I2C_ID, scl=machine.Pin(I2C_SCL), sda=machine.Pin(I2C_SDA), freq=I2C_FREQ)
        controller = str(controller).lower()
        if controller not in ("ssd1306", "sh1106"):
            raise ValueError("oled controller must be 'ssd1306' or 'sh1106', got %r" % controller)
        self.i2c = i2c
        self.controller = controller
        self.addr = addr
        self.flip = flip
        self.col_offset = SH1106_COLUMN_OFFSET if controller == "sh1106" else 0
        self._cmd = bytearray(2)
        self._cmd[0] = 0x00  # control byte: command stream
        self._data = bytearray(WIDTH + 1)
        self._data[0] = 0x40  # control byte: data stream

    def command(self, data):
        """Send one command with its parameters (bytes)."""
        self.i2c.writeto(self.addr, b"\x00" + bytes(data))

    def init(self, contrast=CONTRAST):
        for cmd in SSD1306_INIT if self.controller == "ssd1306" else SH1106_INIT:
            self.command(cmd)
        # Segment remap and COM scan: A1 + C8 is the usual "right way up" of these modules (TO VERIFY with FLIP).
        self.command(b"\xa0" if self.flip else b"\xa1")
        self.command(b"\xc0" if self.flip else b"\xc8")
        self.contrast(contrast)
        self.clear()
        self.command(b"\xaf")  # display on

    def contrast(self, value):
        value = max(0, min(255, int(value)))
        self.command(bytes((0x81, value)))
        return value

    def invert(self, on):
        self.command(b"\xa7" if on else b"\xa6")

    def power(self, on):
        self.command(b"\xaf" if on else b"\xae")

    def write_page(self, page, x0, data):
        """Write bytes of one page (8 rows) from column x0: page addressing, column low then high nibble."""
        col = x0 + self.col_offset
        self.command(bytes((0xB0 | page, col & 0x0F, 0x10 | (col >> 4))))
        n = len(data)
        buf = self._data
        buf[1:1 + n] = data
        self.i2c.writeto(self.addr, memoryview(buf)[:1 + n])

    def clear(self):
        blank = bytes(WIDTH)
        for page in range(PAGES):
            self.write_page(page, 0, blank)


class OLED:
    """LVGL 9 display on the panel. Same shape as the other boards' display glue (lcd128.LCD128): `disp`,
    `set_brightness()`, `sleep()`, `wake()`, `flushes`."""

    def __init__(self, panel=None, brightness=100, event_loop=True):
        if panel is None:
            panel = Panel()
        self.panel = panel
        self.panel.init()
        self.width = WIDTH
        self.height = HEIGHT
        self.frame = bytearray(WIDTH * PAGES)  # the 1-bit picture, in the controllers' page layout
        self.fb = framebuf.FrameBuffer(self.frame, WIDTH, HEIGHT, framebuf.MONO_VLSB)
        self.brightness = 0
        self.set_brightness(brightness)

        if not lv.is_initialized():
            lv.init()
        self.event_loop = None
        if event_loop:
            import lv_utils

            if not lv_utils.event_loop.is_running():
                self.event_loop = lv_utils.event_loop()

        # One full-frame RGB565 draw buffer (16 KB): LVGL renders only what changed, usually in one flush.
        self.buf_size = WIDTH * HEIGHT * 2
        self.buf1 = lv.draw_buf_create(WIDTH, HEIGHT, lv.COLOR_FORMAT.RGB565, 0)
        self.disp = lv.display_create(WIDTH, HEIGHT)
        self.disp.set_color_format(lv.COLOR_FORMAT.RGB565)
        self.disp.set_draw_buffers(self.buf1, None)
        self.disp.set_render_mode(lv.DISPLAY_RENDER_MODE.PARTIAL)
        self.disp.set_flush_cb(self._flush_cb)
        self.flushes = 0

    def _flush_cb(self, disp, area, color_p):
        # flush_ready() must run whatever happens in here (see st77xx.py on the C3 and lcd128.py on the BOX).
        try:
            x1 = max(0, area.x1)
            y1 = max(0, area.y1)
            x2 = min(WIDTH - 1, area.x2)
            y2 = min(HEIGHT - 1, area.y2)
            w = area.x2 - area.x1 + 1
            h = area.y2 - area.y1 + 1
            data = color_p.__dereference__(w * h * 2)
            _threshold(data, w, h, area.x1, area.y1, self.frame, WIDTH, HEIGHT)
            self.write_area(x1, y1, x2, y2)
            self.flushes += 1
        finally:
            disp.flush_ready()

    def write_area(self, x1, y1, x2, y2):
        """Send the pages rows y1..y2 touch, columns x1..x2, from the 1-bit frame to the panel."""
        if x2 < x1 or y2 < y1:
            return
        mv = memoryview(self.frame)
        for page in range(y1 >> 3, (y2 >> 3) + 1):
            row = page * WIDTH
            self.panel.write_page(page, x1, mv[row + x1:row + x2 + 1])

    def refresh(self):
        """Send the whole 1-bit frame again (after a panel reset)."""
        self.write_area(0, 0, WIDTH - 1, HEIGHT - 1)

    # ---- controls ------------------------------------------------------------------------------
    def set_brightness(self, percent):
        """Brightness 0..100 as the controller's contrast (0 % is dim, not off: an OLED has no backlight)."""
        percent = max(0, min(100, int(percent)))
        self.panel.contrast(percent * 255 // 100)
        self.brightness = percent
        return percent

    def sleep(self):
        self.panel.power(False)

    def wake(self):
        self.panel.power(True)


_instance = None


def get(**kw):
    """The board's single display instance (created on first use)."""
    global _instance
    if _instance is None:
        _instance = OLED(**kw)
    return _instance
