# board: SPOTPEARC3
# Every spotpear.py API function of the C3 MiniTV against the fake machine / lvgl / st77xx path.
import machine
import lvgl as lv
import spotpear as sp

# ---- colour helper ------------------------------------------------------------------------
for c in (0x000000, 0xFF0000, 0x00FF00, 0x0000FF, 0x123456):
    print("rbg_to_rgb 0x%06x -> 0x%06x" % (c, sp.rbg_to_rgb(c)))

# ---- parse_matrix -------------------------------------------------------------------------
print(sp.parse_matrix("09090:90909:90009:09090:00900"))
try:
    sp.parse_matrix("090:90909")
except ValueError as e:
    print("ValueError:", e)

# ---- display init: SPI + ST7735 command stream --------------------------------------------
sp.init_display()
spi = machine.SPI.instances[-1]
print("spi baud", spi.baudrate, "writes", len(spi.written) > 20)
cmds = [w[0] for w in spi.written if len(w) == 1]
print("st7735 init starts", ["0x%02x" % c for c in cmds[:4]])
print("st7735 init ends", ["0x%02x" % c for c in cmds[-4:]])
print("pins", sorted(set(p[0] for p in machine.Pin.created)))
d = lv.displays[-1]
print("display", d.w, d.h, d.calls[0], d.calls[2])
print("screen active", lv.screen_active().kind, lv.screen_active().call("set_style_bg_color"))

# ---- drawing: every pen block paints into the canvas, no LVGL object per call --------------------
import framebuf
import spotpear_draw
lv.reset_records()
scr = lv.screen_active()
cv = sp._canvas
print("canvas child 0", scr.children[0] is cv.obj, cv.obj.kind, cv.obj.call("set_buffer"), "buf", len(cv.buf))
fb = framebuf.FrameBuffer(cv.buf, 128, 128, framebuf.RGB565)
sp.clear_screen(0x112233)
print("clear", scr.call("set_style_bg_color"), "px(0,0) 0x%04x" % fb.pixel(0, 0), "px(127,127) 0x%04x" % fb.pixel(127, 127))
print("pixel", sp.draw_pixel(5, 6, 0xFF0000), "0x%04x" % fb.pixel(5, 6), "0x%04x" % fb.pixel(6, 6))
print("rect", sp.draw_rectangle(10, 20, 30, 40, 0x00FF00), "0x%04x 0x%04x 0x%04x" % (fb.pixel(10, 20), fb.pixel(39, 59), fb.pixel(40, 60)))
print("line thin", sp.draw_line(1, 2, 3, 4, 0x0000FF, 1), "0x%04x 0x%04x" % (fb.pixel(1, 2), fb.pixel(3, 4)), lv.draw_calls)
print("line thick", sp.draw_line(1, 2, 3, 4, 0x0000FF, 3), lv.draw_calls[-1])
print("circle", sp.draw_circle(50, 60, 10, 0x123456), "0x%04x 0x%04x 0x%04x" % (fb.pixel(50, 60), fb.pixel(50, 50), fb.pixel(50, 49)))
print("label", sp.display_text_at_position("Hi", 7, 8, 0xFFFFFF, 24), lv.draw_calls[-1])
print("label default font", sp.display_text_at_position("x", 0, 0, 0, 99), lv.draw_calls[-1][1]["font"])
print("outline", sp.draw_rectangle_outline(2, 3, 10, 5, 0xFF00FF, 2), lv.draw_calls[-1])
print("outline thin", sp.draw_rectangle_outline(2, 3, 10, 5, 0xFF00FF), "0x%04x 0x%04x" % (fb.pixel(2, 3), fb.pixel(3, 4)))
print("rounded", sp.draw_rounded_rectangle(4, 5, 20, 10, 3, 0x00FFFF), lv.draw_calls[-1])
print("arc", sp.draw_arc(64, 64, 30, 0, 90, 0xFFFF00, 5), lv.draw_calls[-1])
print("circle outline", sp.draw_circle_outline(64, 64, 30, 0xFFFF00, 2), lv.draw_calls[-1])
print("rgb", "0x%06x" % sp.rgb(1, 2, 3), "0x%06x" % sp.rgb(-5, 300, 255.7))
print("objects created by drawing", [w.kind for w in lv.created])

# widgets above the canvas are removed by clear_screen, the canvas stays
w1 = lv.label(scr)
w2 = lv.obj(scr)
print("children before", [c.kind for c in scr.children])
sp.clear_screen()
print("children after", [c.kind for c in scr.children], "0x%04x" % fb.pixel(64, 64))
sp.set_screen_background_color(0xFF0000)
print("fill", "0x%04x" % fb.pixel(64, 64), scr.call("set_style_bg_color"))

# ---- draw_grid geometry: lit cells filled with a 1-pixel border, nothing allocated -------------
sp.clear_screen(0)
grid = [[1 if (r + c) % 2 == 0 else 0 for c in range(5)] for r in range(5)]
print("grid", sp.draw_grid(grid, 5, 0xFF0000, 128, 128), "cell", spotpear_draw.grid_geometry(5, 5, 128, 128))
print("cell (0,0) border 0x%04x fill 0x%04x" % (fb.pixel(5, 5), fb.pixel(6, 6)), "cell (0,1) dark 0x%04x" % fb.pixel(30, 6), "cell (0,2) fill 0x%04x" % fb.pixel(54, 6))
try:
    sp.draw_grid([[1, 0], [1]], 1, 0, 128, 128)
except ValueError as e:
    print("ValueError:", e)
print("objects after grid", len(lv.created))

# ---- timers 1..5 ------------------------------------------------------------------------------
def cb(t):
    print("timer fired")

for n in range(1, 6):
    sp.set_timer(n, 100 * n, cb)
timers = [sp.timer1, sp.timer2, sp.timer3, sp.timer4, sp.timer5]
print("timer periods", [t.period for t in timers], "modes", [t.mode for t in timers])
timers[2].fire()
sp.set_timer(9, 1, cb)
print("timer 9 ignored", [t.inits for t in timers])

# ---- LED / pins ------------------------------------------------------------------------------
sp.set_led(1)
print("led on ->", machine.Pin.levels[11])
sp.set_led(0)
print("led off ->", machine.Pin.levels[11])
for n, gpio in ((1, 1), (2, 6), (3, 21), (4, 20)):
    sp.set_pin(n, 1)
    a = machine.Pin.levels[gpio]
    sp.set_pin(n, 0)
    print("pin", n, "-> GPIO", gpio, "levels", a, machine.Pin.levels[gpio])

# ---- buttons ---------------------------------------------------------------------------------
def run_scheduled():
    for _ in range(5):
        pass

import utime
def press(gpio):
    # a full press: the pad down (the event), then up again after the debounce window
    utime.sleep_ms(sp.BUTTON_DEBOUNCE_MS + 10)
    machine.Pin.set_level(gpio, 0)
    machine.Pin.trigger(gpio)
    run_scheduled()
    utime.sleep_ms(sp.BUTTON_DEBOUNCE_MS + 10)
    machine.Pin.set_level(gpio, 1)
    machine.Pin.trigger(gpio)
    run_scheduled()

sp.button_setup_event_handler()
print("irq pins", sorted(machine.Pin.handlers.keys()))
press(8)
print("get_button(1)", sp.get_button(1), sp.get_button(1))
sp.set_button_callback(1, lambda: print("cb1"))
sp.set_button_callback(2, lambda: print("cb2"))
press(8)
press(10)
sp.set_button_callback(3, lambda: print("both"))
sp._spbutton2_pressed = True  # button 2 already down
press(8)

# ---- fs helpers -------------------------------------------------------------------------------
with open("hello.txt", "w") as f:
    f.write("line1\nline2\n")
sp.fs_cat("hello.txt")
sp.fs_ls = sp.fs_ls
caught = []
sp.print = lambda *a, **k: caught.append(a)
sp.fs_ls()
sp.freemem()
sp.fs_cat("missing.txt")
del sp.print
print("fs_ls lines", [a[0] for a in caught if isinstance(a[0], str) and a[0].startswith("hello")][0].split(" — ")[:2])
print("freemem", [a[0] for a in caught if isinstance(a[0], str) and "memory" in a[0]])
print("fs_cat missing ->", caught[-1][0])
sp.fs_rm("hello.txt")
sp.fs_rm("hello.txt")
import os
print("removed", "hello.txt" not in os.listdir())
print("board_setup on soft reset -> hard reset:")
machine.set_reset_cause(machine.SOFT_RESET)
sp.board_setup()
print(machine.log)

# ---- floats from block arithmetic (e.g. 90 / 2) are accepted everywhere a pixel or period is ----
lv.reset_records()
fb = framebuf.FrameBuffer(sp._canvas.buf, 128, 128, framebuf.RGB565)  # board_setup() above made a new screen
sp.clear_screen(0)
sp.draw_rectangle(5, 5.0, (100 - 10), (90 / 2), 0xFFFF00)
print("rect float", "0x%04x 0x%04x 0x%04x" % (fb.pixel(5, 5), fb.pixel(94, 49), fb.pixel(95, 50)))
sp.draw_circle(10.4, 20.6, 2.5, 0xFFFFFF)
print("circle float", "0x%04x" % fb.pixel(10, 21))
sp.draw_line(0.4, 0.6, 1.5, 2.5, 0xFFFFFF, 1.6)
print("line float", lv.draw_calls[-1][1]["p1"], lv.draw_calls[-1][1]["width"])
sp.draw_pixel(3.7, 4.2, 0x0000FF)
print("pixel float", "0x%04x" % fb.pixel(4, 4))
sp.display_text_at_position("f", 1.5, 2.5, 0, 14.0)
print("label float", lv.draw_calls[-1][2], lv.draw_calls[-1][1]["font"])

# ---- the display bus must not claim the panel's chip select ------------------------------------
# Without miso=None MicroPython picks a default MISO pin; on this board that is GPIO2, the panel's
# chip select. The bus then holds it as an input, the panel is never selected and the screen stays
# blank until the board is power-cycled (a soft reset does not clear it).
bus = machine.SPI.instances[-1]
print("display bus sck", bus.sck.id, "mosi", bus.mosi.id, "miso", bus.miso)
print("bus claims the CS pin:", bus.miso is not None and getattr(bus.miso, "id", bus.miso) == 2)

# ---- a soft-reset boot reboots before touching the panel ----------------------------------------
# The ST7735 does not survive a soft reset (it stops accepting data and only a full chip reset
# revives it), so init_display() reboots first, exactly as the board's own board_setup() does.
# On the real board machine.reset() never returns; the fake keeps going, so only the call matters.
machine.set_reset_cause(machine.SOFT_RESET)
before = machine.log.count(("reset",))
sp.init_display()
print("soft-reset boot: rebooted", machine.log.count(("reset",)) - before)
machine.set_reset_cause(machine.PWRON_RESET)
before = machine.log.count(("reset",))
sp.init_display()
print("normal boot: rebooted", machine.log.count(("reset",)) - before)
