# bench suite, C3 MiniTV: the LVGL redraw split into rendering and the flush (byte swap, SPI blit),
# then micro-benchmarks of the pieces (raw SPI, set_window, pin write, byte swap, memcpy).
# Same scene as bench.py (24 widgets, then one arc, 20 frames). hwtest.py hard-resets the board first.
import gc, os, time
import lvgl as lv
import st77xx

print("uname", os.uname().version)
T = {"blit": 0, "n": 0}
MODE = [1]
DEV = [None]
# The display may already exist (main.py runs before mpremote stops it), with its flush callback
# bound then, so patch blit on the class (looked up at call time) instead of the callback.
_orig_blit = st77xx.St7735.blit


def blit(self, x, y, w, h, buf, is_blocking=True):
    DEV[0] = self
    T["n"] += 1
    if MODE[0]:
        t = time.ticks_us()
        _orig_blit(self, x, y, w, h, buf, is_blocking)
        T["blit"] += time.ticks_diff(time.ticks_us(), t)


st77xx.St7735.blit = blit
import spotpear as sp

sp.init_display()
scr = lv.screen_active()
disp = lv.display_get_default()


def frames(n):
    T["blit"] = 0
    T["n"] = 0
    t = time.ticks_us()
    for _ in range(n):
        scr.invalidate()
        lv.refr_now(disp)
    return time.ticks_diff(time.ticks_us(), t) / n / 1000, T["blit"] / n / 1000, T["n"] / n


def report(name):
    MODE[0] = 1
    frames(2)
    a = frames(20)
    MODE[0] = 0  # skip the blit: what is left is rendering and the rest
    frames(2)
    b = frames(20)
    MODE[0] = 1
    print("%s: total %.1f ms | blit %.1f ms in %d flushes | without blit %.1f ms" % (name, a[0], a[1], a[2], b[0]))


try:
    scr.clean()
    for i in range(24):
        o = lv.obj(scr)
        o.set_size(40, 26)
        o.set_pos((i % 4) * 32, (i // 4) * 21)
        l = lv.label(o)
        l.set_text(str(i))
        l.center()
    report("24 widgets")
    scr.clean()
    arc = lv.arc(scr)
    arc.set_size(110, 110)
    arc.center()
    arc.set_value(70)
    report("arc")
    scr.clean()
    lv.refr_now(disp)
finally:
    st77xx.St7735.blit = _orig_blit
d = DEV[0]
spi = d.spi
buf = bytearray(8192)  # one quarter-frame buffer, 40 MHz
t = time.ticks_us()
for _ in range(20):
    spi.write(buf)
print("spi.write 8 KB: %.2f ms" % (time.ticks_diff(time.ticks_us(), t) / 20 / 1000))
small = bytearray(1024)  # set_window + RAMWR as blit does it, 1 KB payload
t = time.ticks_us()
for _ in range(100):
    _orig_blit(d, 0, 0, 32, 16, small)
print("blit 1 KB: %.3f ms" % (time.ticks_diff(time.ticks_us(), t) / 100 / 1000))
t = time.ticks_us()
for _ in range(100):
    d.set_window(0, 0, 32, 16)
print("set_window: %.3f ms" % (time.ticks_diff(time.ticks_us(), t) / 100 / 1000))
one = bytearray(1)
t = time.ticks_us()
for _ in range(200):
    spi.write(one)
print("spi.write 1 B: %.3f ms" % (time.ticks_diff(time.ticks_us(), t) / 200 / 1000))
from machine import Pin

pin = Pin(0, Pin.OUT)  # the panel's DC line, as blit drives it
t = time.ticks_us()
for _ in range(1000):
    pin(1)
print("pin write: %.4f ms" % (time.ticks_diff(time.ticks_us(), t) / 1000 / 1000))
sw = buf
t = time.ticks_us()
for _ in range(50):
    lv.draw_sw_rgb565_swap(sw, 4096)
print("rgb565 swap 8 KB: %.3f ms" % (time.ticks_diff(time.ticks_us(), t) / 50 / 1000))
buf = sw = small = None
gc.collect()
src = bytearray(8192)
dst = bytearray(8192)
t = time.ticks_us()
for _ in range(50):
    dst[:] = src
print("memcpy 8 KB: %.3f ms" % (time.ticks_diff(time.ticks_us(), t) / 50 / 1000))
src = dst = None
gc.collect()
# The 2026-12-17 script ran out of contiguous heap here (8 KB blocks next to the display buffers):
# free the previous block before each allocation, and report a MemoryError instead of stopping.
try:
    b2 = None
    t = time.ticks_us()
    for _ in range(50):
        b2 = None
        b2 = bytearray(8192)
    print("alloc+memset 8 KB: %.3f ms" % (time.ticks_diff(time.ticks_us(), t) / 50 / 1000))
except MemoryError:
    print("alloc+memset 8 KB: MemoryError (heap too fragmented)")
b2 = None
gc.collect()
print("heap free", gc.mem_free())
print("DONE")
