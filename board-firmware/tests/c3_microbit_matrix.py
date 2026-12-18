# board: SPOTPEARC3
# The micro:bit's LED matrix for MakeCode extensions (spotpear_microbit): a 5x5 grid of square LEDs on LVGL's top
# layer, objects of its own that never draw into the program's canvas or screen; its colour and size from the board
# settings (spotpear_settings, NVS). The C3's buttons A and B are K1 and K2; it has no touch logo.
import lvgl as lv
import esp32
import spotpear as sp
import spotpear_settings as st
import spotpear_microbit as mb

print("geometry full", mb.geometry(sp.SCREEN_WIDTH, sp.SCREEN_HEIGHT, False, "full"))
print("geometry corner", mb.geometry(sp.SCREEN_WIDTH, sp.SCREEN_HEIGHT, False, "corner"))
for size in ("full", "corner"):
    x, y, side, cell, gap = mb.geometry(sp.SCREEN_WIDTH, sp.SCREEN_HEIGHT, False, size)
    print(size, "square cells", side == 5 * cell + 6 * gap, "on the screen", x >= 0 and y >= 0 and x + side <= sp.SCREEN_WIDTH and y + side <= sp.SCREEN_HEIGHT)

# ---- the settings: NVS namespace "spotpear", a default when nothing is stored ----------------------------------
print("nothing stored", st.get("matrix-size"), st.get("matrix-size", "full"))
st.set("matrix-size", "corner")
print("stored", st.get("matrix-size", "full"), esp32.NVS.store["spotpear"])
st.reset("matrix-size")
st.reset("matrix-size")  # twice: nothing to forget is no error
print("reset", st.get("matrix-size", "full"), "commits", esp32.NVS.commits)

# ---- the program draws first; the matrix comes later and leaves its pixels alone --------------------------------
sp.init_display()
canvas = sp._surface()
canvas.fill(0x123456)
canvas.rect(10, 10, 30, 20, 0xFF00FF)
before = bytes(canvas.buf)
screen = lv.screen_active()
screen_children = list(screen.children)
canvas_calls = len(canvas.obj.calls)
print("top layer before", lv.layer_top().get_child_count(), "timers", len(lv.timers))

ticks = []
mb.start_matrix(lambda: ticks.append(1))
panel = lv.layer_top().get_child(0)
print("panel on the top layer", panel.parent is lv.layer_top(), "pos", panel.get_x(), panel.get_y(), "size", panel.get_width(), panel.get_height())
print("panel flags", [c for c in panel.calls if c[0] in ("remove_flag", "add_flag")])
print("panel grid colour", panel.call("set_style_bg_color"))
print("cells", panel.get_child_count(), "first", panel.get_child(0).get_x(), panel.get_child(0).get_y(), panel.get_child(0).get_width(),
      "last", panel.get_child(24).get_x(), panel.get_child(24).get_y())
print("unlit", set(c.call("set_style_bg_color") for c in panel.children))
print("touches pass through", all(("remove_flag", lv.obj.FLAG.CLICKABLE) in c.calls for c in [panel] + panel.children))
t = lv.timers[-1]
print("timer", t.period)
t.fire(); t.fire()
print("tick called", len(ticks))

# ---- lighting LEDs: red scaled by the level, only the changed cells restyled ------------------------------------
levels = bytearray(25)
levels[0] = 255
levels[6] = 128
levels[24] = 1
for c in panel.children:
    c.calls.clear()
mb.draw_matrix(levels)
print("lit", [(i, c.calls) for i, c in enumerate(panel.children) if c.calls])
for c in panel.children:
    c.calls.clear()
mb.draw_matrix(levels)
print("same levels restyle nothing", sum(len(c.calls) for c in panel.children))
levels[0] = 0
mb.draw_matrix(levels)
print("off again", panel.get_child(0).calls)

mb.show_matrix(False)
mb.show_matrix(True)
print("disable/enable", [c for c in panel.calls if c[0] in ("add_flag", "remove_flag")][-2:])

print("canvas bytes untouched", bytes(canvas.buf) == before, "canvas calls", len(canvas.obj.calls) == canvas_calls)
print("screen children untouched", list(screen.children) == screen_children, "matrix objects on the screen",
      any(o is panel for o in screen.children))

# ---- white, in the corner ------------------------------------------------------------------------------------------
st.set("matrix-color", "white")
st.set("matrix-size", "corner")
lv.reset_records()
mb.start_matrix(lambda: None, False)
panel = lv.layer_top().get_child(0)
print("corner panel", panel.get_x(), panel.get_y(), panel.get_width(), "hidden from the start", ("add_flag", lv.obj.FLAG.HIDDEN) in panel.calls)
levels = bytearray(25)
levels[12] = 255
levels[13] = 64
mb.draw_matrix(levels)
print("white", panel.get_child(12).calls[-1], panel.get_child(13).calls[-1])
st.set("matrix-color", "purple")
lv.reset_records()
mb.start_matrix(lambda: None)
mb.draw_matrix(b"\xff" * 25)
print("unknown colour is red", lv.layer_top().get_child(0).get_child(0).calls[-1])
st.reset("matrix-color")
st.reset("matrix-size")

# ---- buttons: K1 and K2, no logo, no touch timer -------------------------------------------------------------------
lv.reset_records()
print("buttons", mb.buttons(lambda pressed: None), "timers", len(lv.timers))
st.set("button-b", "none")
print("button-b has no effect with two buttons", mb.buttons(lambda pressed: None))
st.reset("button-b")
