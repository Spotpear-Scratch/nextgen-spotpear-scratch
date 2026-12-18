# board: SPOTPEARS3AMOLED143
# The micro:bit's LED matrix and buttons for MakeCode extensions (spotpear_microbit) on a round screen: the grid stays
# inside the circle, centred or in the top right corner; A is the BOOT button (GPIO 0), B and the logo the touch
# screen, or B nothing with the "button-b" setting "none".
import lvgl as lv
import spotpear as sp
import spotpear_settings as st
import spotpear_microbit as mb

W, H = sp.SCREEN_WIDTH, sp.SCREEN_HEIGHT
R = min(W, H) / 2
print("round", sp._SCREEN_ROUND, "screen", W, H)
for size in ("full", "corner"):
    x, y, side, cell, gap = g = mb.geometry(W, H, True, size)
    far = max(((cx - W / 2) ** 2 + (cy - H / 2) ** 2) ** 0.5 for cx in (x, x + side) for cy in (y, y + side))
    print(size, g, "square cells", side == 5 * cell + 6 * gap, "farthest corner %.1f%% of the radius" % (100 * far / R),
          "inside the circle", far < R)

sp.init_display()
canvas = sp._surface()
canvas.fill(0x00FF00)
before = bytes(canvas.buf)
mb.start_matrix(lambda: None)
panel = lv.layer_top().get_child(0)
print("full grid", panel.get_x(), panel.get_y(), panel.get_width(), "cells", panel.get_child_count())
mb.draw_matrix(b"\xff" + b"\x00" * 24)
print("canvas bytes untouched", bytes(canvas.buf) == before, "on the screen", panel.parent is lv.screen_active())
st.set("matrix-size", "corner")
lv.reset_records()
mb.start_matrix(lambda: None)
panel = lv.layer_top().get_child(0)
print("corner grid", panel.get_x(), panel.get_y(), panel.get_width())
st.reset("matrix-size")


class Touch:
    last = (False, 0, 0, 0)


sp._touch = Touch()
lv.reset_records()
seen = []
print("buttons", mb.buttons(seen.append), "timers", len(lv.timers), "period", lv.timers[-1].period)
lv.timers[-1].fire()
Touch.last = (True, 120, 80, 0)
lv.timers[-1].fire()
Touch.last = (False, 120, 80, 0)
lv.timers[-1].fire()
print("touch input", seen)
st.set("button-b", "none")
lv.reset_records()
print("button-b none", mb.buttons(seen.append), "timers", len(lv.timers))
st.reset("button-b")
sp._touch = None
print("no touch screen yet: not pressed", mb.touched())
