# board: SPOTPEARC3
# Backdrops (docs/design-sprites-and-sound.md decisions 9-13): the stage's costumes from
# /assets/backdrops/ painted into the canvas through spotpear_draw.Canvas.image; a name or a
# 1-based number; clear_screen repaints the current one, fill screen with a colour forgets it.
import os, struct, json
import lvgl as lv
import spotpear as sp
import spotpear_sprites as sps

def bin_image(path, w, h):
    with open(path, "wb") as f:
        f.write(struct.pack("<BBHHHHH", 0x19, 0x09, 0, w, h, (w + 1) // 2, 0))
        f.write(bytes(64) + bytes(((w + 1) // 2) * h))

# the backdrops folder as the editor writes it, under the test's working directory
sps.BACKDROP_ROOT = "bd"
try: os.mkdir("bd")
except OSError: pass
bin_image("bd/day.bin", 128, 128)
bin_image("bd/night.bin", 128, 128)
with open("bd/index.json", "w") as f:
    json.dump({"costumes": [{"name": "day", "file": "day.bin"}, {"name": "night", "file": "night.bin"}]}, f)

sp.init_display()
lv.reset_records()
scr = lv.screen_active()
canvas = scr.get_child(0)

print("before", repr(sp.backdrop_name()), len(lv.draw_calls))
sp.switch_backdrop("day")
print("day", lv.draw_calls[-1], sp.backdrop_name(), "children", scr.get_child_count())
sp.next_backdrop()
print("next", lv.draw_calls[-1][1]["src"], sp.backdrop_name())
sp.next_backdrop()
print("wraps", sp.backdrop_name())
sp.switch_backdrop(2.0)
print("by number", sp.backdrop_name())
try:
    sp.switch_backdrop("dusk")
except ValueError as e:
    print("unknown:", e)
n = len(lv.draw_calls)
sp.clear_screen(0x000000)
print("clear repaints", len(lv.draw_calls) - n, lv.draw_calls[-1][0], sp.backdrop_name(), "children", scr.get_child_count())
sp.set_screen_background_color(0xff0000)
n = len(lv.draw_calls)
sp.clear_screen(0x000000)
print("after fill", repr(sp.backdrop_name()), "repaints", len(lv.draw_calls) - n)

# a program without uploaded backdrops
sps.BACKDROP_ROOT = "nope"
try:
    sp.next_backdrop()
except ValueError as e:
    print("missing:", e)
print("done")

# A Ctrl-C from the editor during the paint: interrupts held off while LVGL draws, then delivered.
sps.BACKDROP_ROOT = "bd"
sps.backdrop_forget()
import spotpear_draw as sd, spotpear_stdin
log = []
real = sd._kbd_intr
sd._kbd_intr = lambda c: (log.append(c), real(c))[1]
spotpear_stdin.pending = 1
n = len(lv.draw_calls)
try:
    sp.switch_backdrop("day")
    print("no interrupt?")
except KeyboardInterrupt:
    print("ctrl-c delivered after the paint; painted", len(lv.draw_calls) - n, "kbd_intr", log, "drained", spotpear_stdin.pending)
log.clear()
spotpear_stdin.current_interrupt_char = -1  # the friendly REPL: Ctrl-C is a plain byte there
spotpear_stdin.pending = 1
sp.switch_backdrop("night")
print("at the REPL no delivery: kbd_intr", log, "name", sp.backdrop_name())
spotpear_stdin.current_interrupt_char = 3
sd._kbd_intr = real
print("done 2")
