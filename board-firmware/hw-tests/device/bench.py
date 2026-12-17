# bench suite: LVGL full redraws, a pure-Python loop and the free heap, on every ESP32 board.
# The scene and the printed lines are those of the 2026-12-17 runs (c3_bench.py), so the numbers
# compare with the README's reference table. hwtest.py hard-resets the board first: init_display()
# resets the chip after a soft reset. The sound (ARGS["sound"], off by default) plays the first
# /assets/sounds/*.wav where the board has a speaker.
import gc, os, time

try:
    ARGS
except NameError:
    ARGS = {}
print("uname", os.uname().version)
import lvgl as lv
import spotpear as sp

sp.init_display()
scr = lv.screen_active()
scr.clean()
for i in range(24):
    o = lv.obj(scr)
    o.set_size(40, 26)
    o.set_pos((i % 4) * 32, (i // 4) * 21)
    l = lv.label(o)
    l.set_text(str(i))
    l.center()
disp = lv.display_get_default()


def frames(n):
    t = time.ticks_us()
    for _ in range(n):
        scr.invalidate()
        lv.refr_now(disp)
    return time.ticks_diff(time.ticks_us(), t) / n


frames(2)
print("full redraw, 24 widgets: %.1f ms" % (frames(20) / 1000))
scr.clean()
arc = lv.arc(scr)
arc.set_size(110, 110)
arc.center()
arc.set_value(70)
print("full redraw, arc: %.1f ms" % (frames(20) / 1000))
scr.clean()
lv.refr_now(disp)


def loop(n):
    s = 0
    for i in range(n):
        s += i * i
    return s


t = time.ticks_ms()
loop(100000)
print("python loop 100k: %d ms" % time.ticks_diff(time.ticks_ms(), t))
gc.collect()
print("heap free", gc.mem_free())
if ARGS.get("sound"):
    try:
        import spotpear_sound as snd

        names = [n for n in os.listdir("/assets/sounds") if n.endswith(".wav")] if "sounds" in os.listdir("/assets") else []
        print("sounds", names[:3])
        if names:
            t = time.ticks_ms()
            snd.sound_play(names[0][:-4], wait=True)
            print("sound played in %d ms" % time.ticks_diff(time.ticks_ms(), t))
    except Exception as e:
        print("sound", repr(e))
print("DONE")
