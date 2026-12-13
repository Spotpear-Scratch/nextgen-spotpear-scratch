# lcd128.py - LVGL 9 display on the GC9A01A 240x240 round LCD through the gc9a01 C module, plus the
# backlight (docs/design-lcd-128-box.md decision 1).
#
# The same glue as the AMOLED's amoled.py: create the display, hand it two partial draw buffers from
# gc9a01.Display.alloc_buffer() (internal DMA RAM when it fits, else PSRAM), flush through the panel
# driver with the byte swap done in C. No window rounding: the GC9A01 takes any window. Brightness is
# the backlight PWM on GPIO42, which is active LOW (xiaozhi DISPLAY_BACKLIGHT_OUTPUT_INVERT): 0 % duty
# means full brightness, so the duty is inverted here.
import lvgl as lv
import machine
import gc9a01

WIDTH = 240
HEIGHT = 240
BACKLIGHT_PIN = 42
BACKLIGHT_FREQ = 1000
BACKLIGHT_INVERTED = True

_instance = None


class LCD128:
    def __init__(self, panel=None, buf_rows=24, double=True, freq=40_000_000, brightness=100, event_loop=True,
                 backlight=None):
        if panel is None:
            panel = gc9a01.Display(freq=freq)
        self.panel = panel
        self.panel.init()
        self.width = WIDTH
        self.height = HEIGHT

        if backlight is None:
            backlight = machine.PWM(machine.Pin(BACKLIGHT_PIN), freq=BACKLIGHT_FREQ)
        self._bl = backlight
        self.brightness = 0
        self.set_brightness(brightness)

        if not lv.is_initialized():
            lv.init()
        self.event_loop = None
        if event_loop:
            import lv_utils

            if not lv_utils.event_loop.is_running():
                self.event_loop = lv_utils.event_loop()

        self.buf_size = WIDTH * buf_rows * 2
        self.buf1 = self.panel.alloc_buffer(self.buf_size)
        self.buf2 = self.panel.alloc_buffer(self.buf_size) if double else None

        self.disp = lv.display_create(WIDTH, HEIGHT)
        self.disp.set_color_format(lv.COLOR_FORMAT.RGB565)
        self.disp.set_buffers(self.buf1, self.buf2, self.buf_size, lv.DISPLAY_RENDER_MODE.PARTIAL)
        self.disp.set_flush_cb(self._flush_cb)
        self.indev = None
        self.touch = None
        self.flushes = 0

    def _flush_cb(self, disp, area, color_p):
        # flush_ready() must run whatever happens in here (see st77xx.py on the C3 and amoled.py).
        try:
            w = area.x2 - area.x1 + 1
            h = area.y2 - area.y1 + 1
            data = color_p.__dereference__(w * h * 2)
            self.panel.flush(area.x1, area.y1, area.x2, area.y2, data, swap=True)
            self.flushes += 1
        finally:
            disp.flush_ready()

    # ---- controls ------------------------------------------------------------------------------
    def set_brightness(self, percent):
        """Backlight 0..100 through the PWM duty (inverted: the transistor pulls the LED low)."""
        percent = max(0, min(100, int(percent)))
        duty = percent * 65535 // 100
        self._bl.duty_u16(65535 - duty if BACKLIGHT_INVERTED else duty)
        self.brightness = percent
        return percent

    def sleep(self):
        self._bl.duty_u16(65535 if BACKLIGHT_INVERTED else 0)
        self.panel.sleep()

    def wake(self):
        self.panel.wake()
        self.set_brightness(self.brightness)

    # ---- touch ---------------------------------------------------------------------------------
    def attach_touch(self, touch):
        """Register a CST8xx (anything with read() -> (pressed, x, y, gesture)) as LVGL pointer."""
        self.touch = touch
        self.indev = lv.indev_create()
        self.indev.set_type(lv.INDEV_TYPE.POINTER)
        self.indev.set_read_cb(self._touch_read_cb)
        self.indev.set_display(self.disp)
        return self.indev

    def _touch_read_cb(self, indev, data):
        try:
            pressed, x, y, _ = self.touch.read()
        except OSError:
            pressed, x, y = False, 0, 0
        if pressed:
            data.point.x = min(x, WIDTH - 1)
            data.point.y = min(y, HEIGHT - 1)
            data.state = lv.INDEV_STATE.PRESSED
        else:
            data.state = lv.INDEV_STATE.RELEASED


def get(**kw):
    """The board's single display instance (created on first use)."""
    global _instance
    if _instance is None:
        _instance = LCD128(**kw)
    return _instance
