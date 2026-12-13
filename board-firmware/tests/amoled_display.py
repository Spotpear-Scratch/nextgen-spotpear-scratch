# amoled.AMOLED: LVGL 9 display on top of the (fake) co5300 panel: buffers, flush, rounder, touch.
import lvgl as lv
import co5300
import amoled

panel = co5300.Display()
a = amoled.AMOLED(panel=panel, buf_rows=24)
print("panel", panel.log, "buffers", panel.buffers, "double", a.buf2 is not None)
d = a.disp
print("display", d.w, d.h, d.calls, "events", [e for e, _ in d.events])
print("lv init", lv.is_initialized(), "event loop", a.event_loop is not None)

d.simulate_flush(0, 0, 465, 23)
d.simulate_flush(100, 200, 131, 231)
print("flushes", a.flushes, panel.log[-2:], "ready", d.ready)
# a flush interrupted half-way (Ctrl-C from the editor) still hands the buffer back to LVGL
_flush = panel.flush
def _boom(*args, **kw):
    raise KeyboardInterrupt()
panel.flush = _boom
try:
    d.simulate_flush(0, 0, 7, 7)
except KeyboardInterrupt:
    print("interrupted flush: ready", d.ready, "flushes", a.flushes)
panel.flush = _flush
print("rounder", amoled.rounder(lv.area_t(3, 5, 10, 12)), amoled.rounder(lv.area_t(0, 0, 465, 465)), d.invalidate(1, 1, 1, 1))
print("brightness", a.set_brightness(0), a.set_brightness(100), a.set_brightness(250), panel.log[-3:])
a.sleep(); a.wake()
print(panel.log[-2:])

class Touch:
    def __init__(self):
        self.v = (False, 0, 0, 0)

    def read(self):
        return self.v

t = Touch()
indev = a.attach_touch(t)
print("indev", indev.type == lv.INDEV_TYPE.POINTER, indev.disp is d, indev.read())
t.v = (True, 466, 10, 5)
print("pressed", indev.read())

single = amoled.AMOLED(panel=co5300.Display(), buf_rows=10, double=False, brightness=10)
print("single buffer", single.disp.calls[1], co5300.instances[-1].log)
g = amoled.get(panel=co5300.Display())
print("singleton", amoled.get() is g)
