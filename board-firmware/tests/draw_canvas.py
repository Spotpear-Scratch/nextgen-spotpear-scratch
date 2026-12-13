# spotpear_draw.Canvas, the drawing surface shared by both boards (docs/design-display-drawing.md),
# against the fake lvgl (records the draw API) and the real framebuf (pixels are read back).
import lvgl as lv
import framebuf
import spotpear_draw as sd

# ---- colour: one conversion, the order decided by SWAP_GB (TODO 49) -------------------------------
for c in (0x000000, 0xFF0000, 0x00FF00, 0x0000FF, 0x123456):
    print("to_rgb 0x%06x -> 0x%06x rgb565 0x%04x" % (c, sd.to_rgb(c), sd.rgb565(sd.to_rgb(c))))
sd.SWAP_GB = True
print("swapped 0x00ff00 -> 0x%06x, 0x123456 -> 0x%06x" % (sd.to_rgb(0x00FF00), sd.to_rgb(0x123456)))
sd.SWAP_GB = False
print("rgb 0x%06x 0x%06x" % (sd.rgb(1, 2, 3), sd.rgb(-1, 256, 3.9)), "floats", sd.to_rgb(255.0), "masked 0x%06x" % sd.to_rgb(0x1FF0000))
print("fonts", sd.font_for(14), sd.font_for(16), sd.font_for(24), sd.font_for(24.0), sd.font_for(99))
print("geometry 5x5/5", sd.grid_geometry(5, 5, 128, 128), "16x16/1", sd.grid_geometry(16, 1, 128, 128), "5x5/5 466", sd.grid_geometry(5, 5, 466, 466))

# ---- a canvas: one lv.canvas over a bytearray the framebuf shares ------------------------------------
lv.reset_records()
scr = lv.obj()
cv = sd.Canvas(scr, 32, 16)
print("canvas", cv.obj.kind, cv.obj.parent is scr, cv.obj.calls, "buf", len(cv.buf), cv.obj.buf is cv.buf)
fb = framebuf.FrameBuffer(cv.buf, 32, 16, framebuf.RGB565)
RED, GREEN, BLUE, WHITE = 0xF800, 0x07E0, 0x001F, 0xFFFF

cv.fill(0xFF0000)
print("fill", "0x%04x 0x%04x" % (fb.pixel(0, 0), fb.pixel(31, 15)), cv.obj.calls[-1])
cv.pixel(3, 4, 0x00FF00)
print("pixel", "0x%04x 0x%04x" % (fb.pixel(3, 4), fb.pixel(4, 4)))
cv.rect(10, 5, 4, 3, 0x0000FF)
print("rect", "0x%04x 0x%04x 0x%04x 0x%04x" % (fb.pixel(10, 5), fb.pixel(13, 7), fb.pixel(14, 7), fb.pixel(13, 8)))
cv.fill(0)
cv.circle(16, 8, 3, 0xFFFFFF)
print("circle", "centre 0x%04x edge 0x%04x outside 0x%04x corner 0x%04x" % (fb.pixel(16, 8), fb.pixel(19, 8), fb.pixel(20, 8), fb.pixel(19, 11)))
cv.fill(0)
cv.line(0, 0, 5, 5, 0xFFFFFF)
print("thin line", "0x%04x 0x%04x 0x%04x" % (fb.pixel(0, 0), fb.pixel(5, 5), fb.pixel(5, 0)), "draw calls", lv.draw_calls)
cv.line(0, 0, 5, 5, 0xFF0000, 2)
print("thick line", lv.draw_calls[-1], cv.obj.calls[-3:])
cv.fill(0)
cv.rect_outline(1, 1, 6, 4, 0x00FF00)
print("outline 1px", "0x%04x 0x%04x 0x%04x" % (fb.pixel(1, 1), fb.pixel(6, 4), fb.pixel(2, 2)), len(lv.draw_calls))
cv.rect_outline(1, 1, 6, 4, 0x00FF00, 2)
print("outline 2px", lv.draw_calls[-1])
cv.rect_outline(1, 1, 6, 4, 0x00FF00, 1, 2)
print("outline rounded", lv.draw_calls[-1])
cv.rounded_rect(2, 3, 10, 6, 2, 0x0000FF)
print("rounded", lv.draw_calls[-1])
cv.arc(16, 8, 7, 45, 270, 0xFFFF00, 3)
print("arc", lv.draw_calls[-1])
cv.circle_outline(16, 8, 7, 0xFFFF00, 2)
print("circle outline", lv.draw_calls[-1])
cv.text("Hi", 2, 3, 0xFFFFFF, 16)
print("text", lv.draw_calls[-1])
cv.text(42, 0.4, 0.6, 0xFFFFFF, 99.0)
print("text number", lv.draw_calls[-1])
# fonts: (family, size) pairs compiled in, case-insensitive family, anything else is Unscii-8
print("fonts", sd.font_names())
for size, font in ((12, "Montserrat"), (14, "montserrat"), (24, "Montserrat"), (8, "Unscii"), (16, "UNSCII"), (16.0, "Montserrat")):
    print("font_for", size, font, sd.font_for(size, font))
print("font_for fallback", sd.font_for(10, "Montserrat"), sd.font_for(14, "Comic"), sd.font_for("x"), sd.font_for())
cv.text("u", 0, 0, 0xFFFFFF, 16, "Unscii")
print("text unscii", lv.draw_calls[-1][1]["font"])
# descriptors and the layer are created once and reused
n = len(lv.created)
cv.text("again", 0, 0, 0)
cv.arc(1, 1, 1, 0, 1, 0)
print("reused", cv._label_dsc.inited, cv._arc_dsc.inited, len(lv.created) == n)

# ---- grid: lit cells filled with a 1-pixel border --------------------------------------------------
cv.fill(0)
cv.grid([[1, 0], [0, 1]], 2, 0xFF0000, 32, 16)
cw, ch = sd.grid_geometry(2, 2, 32, 16)
print("grid cell", (cw, ch), "border 0x%04x fill 0x%04x off 0x%04x second 0x%04x" % (fb.pixel(2, 2), fb.pixel(3, 3), fb.pixel(2 + cw + 2 + 1, 3), fb.pixel(2 + cw + 2 + 1, 2 + ch + 2 + 1)))
cv.grid([[1]], 0, 0x00FF00, 32, 16, border_color=0x0000FF)
print("grid custom border", "0x%04x 0x%04x" % (fb.pixel(0, 0), fb.pixel(1, 1)))
for bad in ([], [[1, 0], [1]]):
    try:
        cv.grid(bad, 1, 0, 32, 16)
    except ValueError as e:
        print("ValueError:", e)
print("objects", [w.kind for w in lv.created])

# the event-loop guard: wraps the running loop's task handler once, passes calls through, and lets
# an interrupt out only after the pass (kbd_intr is restored in a finally)
import lv_utils
micropython_kbd_intr_log = []
_real_kbd_intr = sd._kbd_intr
sd._kbd_intr = lambda c: (micropython_kbd_intr_log.append(c), _real_kbd_intr(c))[1]
loop = lv_utils.event_loop()
g = sd.guard_event_loop()
print("guard", g is loop, loop.task_handler_ref is loop.task_handler, sd.guard_event_loop() is loop)
loop.task_handler_ref(1)
try:
    loop.task_handler_ref("boom")
except KeyboardInterrupt:
    print("interrupt left the pass, passes", loop.passes)
# a Ctrl-C that arrived during the pass freezes the loop so the next one reaches the program
import spotpear_stdin
print("no ctrl-c pending on an idle stdin", sd.ctrl_c_pending(), "asked the C helper", spotpear_stdin.calls)
spotpear_stdin.pending = 2  # two Ctrl-C bytes arrived during the pass, masked
loop.task_handler_ref(2)
print("after a pass with ctrl-c pending", loop.passes[-2:], "helper drained them", spotpear_stdin.pending)
# at the friendly REPL prompt the interrupt char is -1 and readline owns Ctrl-C: the pass restores
# -1 and strips nothing (restoring 3 there rebooted the MiniTV: "NLR jump failed")
spotpear_stdin.current_interrupt_char = -1
spotpear_stdin.pending = 1
loop.task_handler_ref(3)
print("at the prompt", loop.passes[-1], "ctrl-c left for readline", spotpear_stdin.pending, "kbd_intr restored to", micropython_kbd_intr_log[-1])
spotpear_stdin.current_interrupt_char = 3
# without the helper (a host build) nothing is inspected: the REPL keeps every byte
sd._pending_ctrl_c = None
print("no helper", sd.ctrl_c_pending())
loop.deinit()
print("no loop", sd.guard_event_loop())
