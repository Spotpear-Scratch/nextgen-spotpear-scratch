# board: SPOTPEARS3LCD128BOX
# lcd128.LCD128: LVGL 9 display on top of the (fake) gc9a01 panel: buffers, flush, backlight PWM, touch.
import lvgl as lv
import machine
import gc9a01
import lcd128

panel = gc9a01.Display()
a = lcd128.LCD128(panel=panel, buf_rows=24)
print("panel", panel.log, "buffers", panel.buffers, "double", a.buf2 is not None)
bl = machine.PWM.instances[-1]
print("backlight pin", bl.pin, "freq", bl.freq(), "duty at 100 %", bl.duty_u16(), "brightness", a.brightness)
d = a.disp
print("display", d.w, d.h, d.calls, "events", [e for e, _ in d.events])
print("lv init", lv.is_initialized(), "event loop", a.event_loop is not None)

d.simulate_flush(0, 0, 239, 23)
d.simulate_flush(100, 200, 131, 231)
print("flushes", a.flushes, panel.log[-2:], "ready", d.ready)
_flush = panel.flush
def _boom(*args, **kw):
    raise KeyboardInterrupt()
panel.flush = _boom
try:
    d.simulate_flush(0, 0, 7, 7)
except KeyboardInterrupt:
    print("interrupted flush: ready", d.ready, "flushes", a.flushes)
panel.flush = _flush
print("brightness", a.set_brightness(0), bl.duty_u16(), a.set_brightness(50), bl.duty_u16(), a.set_brightness(250), bl.duty_u16())
a.sleep()
print("sleep", panel.log[-1], "duty", bl.duty_u16())
a.wake()
print("wake", panel.log[-1], "duty", bl.duty_u16(), "brightness", a.brightness)
print("madctl", hex(panel.madctl()), "invert", panel._invert)
