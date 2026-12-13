# amoled.py - LVGL 9 display on the CO5300 466x466 AMOLED through the co5300 C module.
#
# Mirrors how the C3's st77xx.py glues a panel to the binding: create the display, hand it two
# partial draw buffers, and flush through the panel driver. Differences: the buffers come from
# co5300.Display.alloc_buffer() (internal DMA RAM when it fits, else PSRAM) and the byte swap to the
# panel's big-endian RGB565 happens in C. The CO5300 needs windows aligned to 2 pixels (vendor
# rounder), enforced through an INVALIDATE_AREA event. The column gap is co5300.X_GAP (8, the
# vendor's esp_lcd_panel_set_gap value); AMOLED(x_gap=6) if the picture is two columns off.
import lvgl as lv
import co5300

WIDTH = 466
HEIGHT = 466

_instance = None


def rounder(area):
    """Round an lv.area_t to even start / odd end coordinates (2-pixel alignment)."""
    area.x1 = area.x1 & ~1
    area.y1 = area.y1 & ~1
    area.x2 = area.x2 | 1
    area.y2 = area.y2 | 1
    return area


class AMOLED:
    def __init__(self, panel=None, buf_rows=24, double=True, freq=40_000_000, x_gap=co5300.X_GAP,
                 y_gap=co5300.Y_GAP, brightness=200, event_loop=True):
        if panel is None:
            panel = co5300.Display(freq=freq, x_gap=x_gap, y_gap=y_gap)
        self.panel = panel
        self.panel.init()
        self.panel.brightness(brightness)
        self.width = WIDTH
        self.height = HEIGHT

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
        self.disp.add_event_cb(self._rounder_cb, lv.EVENT.INVALIDATE_AREA, None)
        self.indev = None
        self.touch = None
        self.flushes = 0

    def _rounder_cb(self, e):
        rounder(lv.area_t.__cast__(e.get_param()))

    def _flush_cb(self, disp, area, color_p):
        # flush_ready() must run whatever happens in here (an interrupt inside the panel write would
        # otherwise leave LVGL waiting for this flush forever; see st77xx.py on the C3).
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
        percent = max(0, min(100, int(percent)))
        self.panel.brightness(percent * 255 // 100)
        return percent

    def sleep(self):
        self.panel.sleep()

    def wake(self):
        self.panel.wake()

    # ---- touch ---------------------------------------------------------------------------------
    def attach_touch(self, touch):
        """Register a CST820 (anything with read() -> (pressed, x, y, gesture)) as LVGL pointer."""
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
        _instance = AMOLED(**kw)
    return _instance
