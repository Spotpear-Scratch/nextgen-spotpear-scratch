# board: SPOTPEARC3
# Sprites and shapes above the canvas (spotpear_sprites through the board API): costumes from
# the file system, Scratch coordinates for sprites, panel coordinates for shapes, glides on the
# animation timer, clear_screen dropping everything.
import os, struct, json
import lvgl as lv
import fs_driver
import spotpear as sp
import spotpear_sprites as sps

def bin_image(path, w, h):
    with open(path, "wb") as f:
        f.write(struct.pack("<BBHHHHH", 0x19, 0x09, 0, w, h, (w + 1) // 2, 0))
        f.write(bytes(64) + bytes(((w + 1) // 2) * h))

# a sprite folder as the editor writes it, under the test's working directory
sps.SPRITE_ROOT = "spr"
for d in ("spr", "spr/cat", "spr/ball"):
    try: os.mkdir(d)
    except OSError: pass
bin_image("spr/cat/a.bin", 32, 16)
bin_image("spr/cat/b.bin", 8, 8)
bin_image("spr/ball/ball.bin", 10, 10)
with open("spr/cat/index.json", "w") as f:
    json.dump({"costumes": [{"name": "walk", "file": "a.bin"}, {"name": "sit", "file": "b.bin"}]}, f)
with open("spr/ball/index.json", "w") as f:
    json.dump({"costumes": [{"name": "ball", "file": "ball.bin"}]}, f)

sp.init_display()
lv.reset_records()
scr = lv.screen_active()

sp.sprite_create("cat")
cat = scr.get_child(scr.get_child_count() - 1)
print("create", cat.kind, cat.src, "pos", cat.get_x(), cat.get_y(), "fs", fs_driver.registered)
print("costume", sp.sprite_costume_number("cat"), sp.sprite_costume_name("cat"), "at", sp.sprite_x("cat"), sp.sprite_y("cat"))
sp.sprite_go_to("cat", 10, 20)
print("go to 10,20 -> panel", cat.get_x(), cat.get_y())
sp.sprite_move("cat", -4.4)
print("move -4.4 -> x", sp.sprite_x("cat"), "panel", cat.get_x())
sp.sprite_next_costume("cat")
print("next costume", sp.sprite_costume_number("cat"), sp.sprite_costume_name("cat"), cat.src, "panel", cat.get_x(), cat.get_y())
sp.sprite_next_costume("cat")
sp.sprite_costume("cat", "sit")
print("by name", sp.sprite_costume_number("cat"))
sp.sprite_costume("cat", 3.0)
print("by number wraps", sp.sprite_costume_number("cat"))
try:
    sp.sprite_costume("cat", "nope")
except ValueError as e:
    print("unknown costume:", e)

sp.sprite_glide("cat", -20, -30, 500)
a = lv.anims[-2:]
print("glide anims", [(x.values, x.duration) for x in a], "landed", cat.get_x(), cat.get_y(), "scratch", sp.sprite_x("cat"), sp.sprite_y("cat"))
sp.sprite_show("cat", 0)
sp.sprite_show("cat", 1)
print("show/hide", [c for c in cat.calls if c[0] in ("add_flag", "remove_flag")][-2:])

sp.sprite_create("ball")
print("touching at centre", sp.sprite_touching("cat", "ball"), sp.sprite_touching("cat", "ghost"))
sp.sprite_go_to("ball", -20, -30)
print("touching after move", sp.sprite_touching("cat", "ball"), "names", sps.names())
sp.sprite_create("cat", "walk")  # recreate replaces
print("recreated", sps.names(), scr.get_child_count(), sp.sprite_costume_name("cat"))
try:
    sp.sprite_create("dog")
except ValueError as e:
    print("missing sprite:", e)
try:
    sp.sprite_x("dog")
except ValueError as e:
    print("unknown name:", e)

# shapes and text: panel coordinates
sp.shape_create("box", "rectangle", 5, 6, 20, 10, 0xff0000)
box = scr.get_child(scr.get_child_count() - 1)
print("box", box.kind, box.get_x(), box.get_y(), box.get_width(), box.get_height(), box.call("set_style_radius"), box.call("set_style_bg_color"))
sp.shape_create("dot", "circle", 0, 0, 30, 12, 0x00ff00)
dot = scr.get_child(scr.get_child_count() - 1)
print("circle", dot.get_width(), dot.get_height(), dot.call("set_style_radius"))
sp.shape_text("hello", "Hi", 3, 4, 0xffffff, 16, "Unscii")
txt = scr.get_child(scr.get_child_count() - 1)
print("text", txt.kind, txt.call("set_text"), txt.call("set_style_text_font"), txt.get_x(), txt.get_y())
sp.shape_move("box", 50, 60)
sp.shape_glide("box", 70, 80, 100)
print("box moved", sp.shape_x("box"), sp.shape_y("box"), box.get_x(), box.get_y(), "touching sprite", sp.sprite_touching("box", "dot"))
sp.shape_show("box", 0)
sp.shape_fade("box", 40, 200)
print("fade", lv.anims[-1].values, lv.anims[-1].duration, box.get_style_opa(0))
print("safe names", sps.safe_name("Sprite 1"), sps.safe_name("céline/2"), sps.safe_name(""), len(sps.safe_name("x" * 40)))
sp.shape_remove("dot")
sp.sprite_remove("ball")
print("after removes", sps.names(), scr.get_child_count())
sp.clear_screen()
print("after clear", sps.names(), scr.get_child_count())
sp.sprite_remove("never")  # no error
print("done")
