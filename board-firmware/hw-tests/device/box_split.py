# bench suite, S3 LCD BOX: the LVGL redraw split into rendering and the panel flush (byte swap +
# SPI/DMA, blocking), then the flush alone, a PSRAM memcpy and the Python loop.
# Same scene as bench.py (24 widgets, then one arc, 20 frames). hwtest.py hard-resets the board first.
import gc, os, time
import lvgl as lv
import spotpear as sp

print("uname", os.uname().version)
sp.init_display()
import lcd128

dev = lcd128.get()
T = {"flush": 0, "n": 0}
MODE = [1]


class Timed:
    # Stands in for the gc9a01.Display the flush callback calls (dev.panel), timing each flush.
    def __init__(self, p):
        self.p = p

    def flush(self, *a, **k):
        T["n"] += 1
        if MODE[0]:
            t = time.ticks_us()
            self.p.flush(*a, **k)
            T["flush"] += time.ticks_diff(time.ticks_us(), t)

    def __getattr__(self, name):
        return getattr(self.p, name)


panel = dev.panel
dev.panel = Timed(panel)
scr = lv.screen_active()
disp = lv.display_get_default()


def frames(n):
    T["flush"] = 0
    T["n"] = 0
    t = time.ticks_us()
    for _ in range(n):
        scr.invalidate()
        lv.refr_now(disp)
    return time.ticks_diff(time.ticks_us(), t) / n / 1000, T["flush"] / n / 1000, T["n"] / n


def report(name):
    MODE[0] = 1
    frames(2)
    a = frames(20)
    MODE[0] = 0  # skip the flush: what is left is rendering and the rest
    frames(2)
    b = frames(20)
    MODE[0] = 1
    print("%s: total %.1f ms | flush %.1f ms in %d flushes | without flush %.1f ms" % (name, a[0], a[1], a[2], b[0]))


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
    dev.panel = panel
buf = dev.buf1
t = time.ticks_us()
for _ in range(20):
    panel.flush(0, 0, 239, 23, buf, swap=True)
print("panel.flush 240x24 swap: %.2f ms" % (time.ticks_diff(time.ticks_us(), t) / 20 / 1000))
t = time.ticks_us()
for _ in range(20):
    panel.flush(0, 0, 239, 23, buf, swap=False)
print("panel.flush 240x24 noswap: %.2f ms" % (time.ticks_diff(time.ticks_us(), t) / 20 / 1000))
src = bytearray(32768)
dst = bytearray(32768)
t = time.ticks_us()
for _ in range(50):
    dst[:] = src
print("psram memcpy 32 KB: %.3f ms" % (time.ticks_diff(time.ticks_us(), t) / 50 / 1000))
src = dst = None


def loop(n):
    s = 0
    for i in range(n):
        s += i * i
    return s


t = time.ticks_ms()
loop(100000)
print("python loop 100k: %d ms" % time.ticks_diff(time.ticks_ms(), t))
import esp32

h = esp32.idf_heap_info(esp32.HEAP_DATA)
gc.collect()
print("heap free", gc.mem_free(), "idf internal free", sum(x[1] for x in h if x[0] < 1000000))
print("DONE")
