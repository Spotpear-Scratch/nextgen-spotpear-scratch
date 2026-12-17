# spotpear_sprites: named sprites and shapes above the canvas, shared by both boards
# (docs/design-sprites-and-sound.md). A sprite is one lv.image whose costumes are LVGL binary
# images in the flash file system (/assets/sprites/<sprite>/<costume>.bin, written by the editor at
# upload time next to an index.json that keeps Scratch's costume order); LVGL streams a costume
# from its file while it draws, so RAM holds only the widget (~0.5 KB) and a transient read
# buffer. A shape is an lv.obj (rectangle or circle) or an lv.label. Moving either is LVGL's own
# invalidate-and-redraw over the canvas: nothing here erases anything by hand.
#
# Coordinates: sprites use Scratch's system (origin at the panel centre, y up, the costume's
# centre at the sprite's position); shapes and text use the panel's (top-left, y down), like the
# drawing blocks. Measured on the MiniTV (image 0fbe5a6121): a 32x32 file-backed sprite move
# costs 22 ms per frame with the 4 KB read cache, 108 ms with LVGL's 500 B default.

import json
import struct
import lvgl as lv
import spotpear_draw

SPRITE_ROOT = "/assets/sprites"
BACKDROP_ROOT = "/assets/backdrops"
INDEX_FILE = "index.json"
FS_LETTER = "S"
FS_CACHE = 4096

_width, _height = 128, 128
_sleep = None
_fs_drv = None
_registry = {}
_backdrop = None  # [costumes, index] of the backdrop painted last, for clear_screen's repaint


def configure(width, height, sleep=None):
    """Panel size for the coordinate mapping and the board's sleep(ms) for blocking glides."""
    global _width, _height, _sleep
    _width, _height, _sleep = int(width), int(height), sleep


def _fs_prefix():
    """Register LVGL's file-system driver over MicroPython's VFS once; returns the 'S:' prefix."""
    global _fs_drv
    if _fs_drv is None:
        import fs_driver
        drv = lv.fs_drv_t()
        fs_driver.fs_register(drv, FS_LETTER, cache_size=FS_CACHE)
        _fs_drv = drv
    return FS_LETTER + ":"


def _px(v):
    return int(round(v))


def safe_name(name):
    """The directory name of a sprite: ASCII letters, digits, '_' and '-' kept, anything else '_',
    at most 32 characters (the editor's device-link `safeName` is the same rule)."""
    out = ""
    for c in str(name)[:32]:
        ok = ("a" <= c <= "z") or ("A" <= c <= "Z") or ("0" <= c <= "9") or c in "_-"
        out += c if ok else "_"
    return out or "_"


class _Item:
    def __init__(self, name, kind, obj):
        self.name = name
        self.kind = kind          # "sprite" | "shape" | "text"
        self.obj = obj
        self.w = 0
        self.h = 0
        self.x = 0                # sprite: Scratch x; shape/text: panel left
        self.y = 0                # sprite: Scratch y; shape/text: panel top
        self.costumes = ()        # ((name, path), ...)
        self.index = 0
        self.anims = []

    def left_top(self):
        if self.kind == "sprite":
            return _width // 2 + self.x - self.w // 2, _height // 2 - self.y - self.h // 2
        return self.x, self.y

    def place(self):
        left, top = self.left_top()
        self.obj.set_pos(_px(left), _px(top))


def _get(name):
    return _registry.get(str(name))


def _need(name):
    it = _get(name)
    if it is None:
        raise ValueError("no sprite or shape named %r" % (str(name),))
    return it


def _register(name, kind, obj):
    name = str(name)
    remove(name)
    it = _Item(name, kind, obj)
    _registry[name] = it
    return it


def names():
    """The names in use, in creation order."""
    return tuple(_registry)


def remove(name):
    """Delete the widget of a sprite or shape (no error when the name is unknown)."""
    it = _registry.pop(str(name), None)
    if it is not None:
        it.anims = []
        it.obj.delete()


def clear():
    """Delete every sprite and shape (clear_screen calls this before it clears the canvas)."""
    for name in tuple(_registry):
        remove(name)


# ---- sprites ---------------------------------------------------------------------------------

def _read_costumes(path, what, missing):
    """The (name, file path) pairs of an index.json under `path`."""
    try:
        with open(path + "/" + INDEX_FILE) as f:
            index = json.load(f)
    except OSError:
        raise ValueError(missing)
    costumes = tuple((str(c["name"]), path + "/" + str(c["file"])) for c in index.get("costumes", ()))
    if not costumes:
        raise ValueError("%s has no costumes" % what)
    return costumes


def _read_index(name):
    return _read_costumes(SPRITE_ROOT + "/" + safe_name(name), "sprite %r" % (name,),
                          "sprite %r is not on the board: upload the program from the editor" % (name,))


def _image_size(path):
    """(w, h) from an LVGL binary image header (magic, cf, flags, w, h, stride, reserved)."""
    with open(path, "rb") as f:
        header = f.read(12)
    if len(header) < 12 or header[0] != 0x19:
        raise ValueError("%s is not an LVGL image" % path)
    fields = struct.unpack("<BBHHHHH", header)
    return fields[3], fields[4]


def _find_costume(costumes, which, what, kind="costume"):
    """0-based index for a costume name, a 1-based number (wrapping) or a float of one."""
    if isinstance(which, str):
        for i, (cname, _) in enumerate(costumes):
            if cname == which:
                return i
        try:
            which = int(which)
        except ValueError:
            raise ValueError("%s has no %s %r" % (what, kind, which))
    return (_px(which) - 1) % len(costumes)


def _costume_index(it, which):
    return _find_costume(it.costumes, which, "sprite %r" % (it.name,))


def _set_costume(it, index):
    it.index = index
    path = it.costumes[index][1]
    it.w, it.h = _image_size(path)
    it.obj.set_src(_fs_prefix() + path)
    it.place()


def sprite_create(name, costume=1):
    """A sprite from its costumes on the board, at Scratch (0, 0): the centre of the panel."""
    name = str(name)
    costumes = _read_index(name)
    it = _register(name, "sprite", lv.image(lv.screen_active()))
    it.costumes = costumes
    _set_costume(it, _costume_index(it, costume))


def sprite_costume(name, costume):
    """Switch to a costume by name or 1-based number."""
    it = _need(name)
    _set_costume(it, _costume_index(it, costume))


def sprite_next_costume(name):
    it = _need(name)
    _set_costume(it, (it.index + 1) % len(it.costumes))


def sprite_costume_number(name):
    return _need(name).index + 1


def sprite_costume_name(name):
    it = _need(name)
    return it.costumes[it.index][0]


def sprite_go_to(name, x, y):
    it = _need(name)
    it.x, it.y = _px(x), _px(y)
    it.place()


def sprite_move(name, steps):
    """Scratch's "move steps" with the direction fixed at 90 (along +x)."""
    it = _need(name)
    it.x += _px(steps)
    it.place()


def _animate(it, obj, start, end, ms, setter):
    a = lv.anim_t()
    a.init()
    a.set_var(obj)
    a.set_values(_px(start), _px(end))
    a.set_duration(_px(ms))
    a.set_custom_exec_cb(lambda anim, value: setter(obj, value))
    a.start()
    it.anims.append(a)   # keep the animation (and its closure) alive while it runs


def _glide_to(it, x, y, ms):
    from_left, from_top = it.left_top()
    it.x, it.y = _px(x), _px(y)
    to_left, to_top = it.left_top()
    it.anims = []
    _animate(it, it.obj, from_left, to_left, ms, lambda o, v: o.set_x(v))
    _animate(it, it.obj, from_top, to_top, ms, lambda o, v: o.set_y(v))
    if _sleep is not None:
        _sleep(ms)


def sprite_glide(name, x, y, ms):
    """Glide to Scratch (x, y) over ms milliseconds on LVGL's animation timer; waits like Scratch."""
    _glide_to(_need(name), x, y, ms)


def _show(it, visible):
    if int(visible):
        it.obj.remove_flag(lv.obj.FLAG.HIDDEN)
    else:
        it.obj.add_flag(lv.obj.FLAG.HIDDEN)


def sprite_show(name, visible=1):
    _show(_need(name), visible)


def sprite_remove(name):
    remove(name)


def sprite_x(name):
    return _need(name).x


def sprite_y(name):
    return _need(name).y


def _rect(it):
    left, top = it.left_top()
    return left, top, left + it.w, top + it.h


def sprite_touching(name, other):
    """Whether the bounding boxes of two sprites or shapes overlap (a missing name is False)."""
    a, b = _get(name), _get(other)
    if a is None or b is None or a.w == 0 or b.w == 0:
        return False
    ax1, ay1, ax2, ay2 = _rect(a)
    bx1, by1, bx2, by2 = _rect(b)
    return ax1 < bx2 and bx1 < ax2 and ay1 < by2 and by1 < ay2


# ---- backdrops (docs/design-sprites-and-sound.md decisions 9-13) ----------------------------
# The stage's costumes, converted by the editor to the display's size and written to
# /assets/backdrops/ next to an index.json like a sprite's. A backdrop is painted into the canvas
# (the pen layer) by the board's Canvas.image, so pen blocks draw over it and sprites stay above.

def _paint_backdrop(canvas):
    path = _backdrop[0][_backdrop[1]][1]
    w, h = _image_size(path)
    canvas.image(_fs_prefix() + path, 0, 0, w, h)


def backdrop_switch(canvas, which):
    """Paint the backdrop named `which` (or the 1-based number) over the whole canvas."""
    global _backdrop
    if _backdrop is None:
        costumes = _read_costumes(BACKDROP_ROOT, "the stage",
                                  "no backdrops are on the board: upload the program from the editor")
        _backdrop = [costumes, 0]
    _backdrop[1] = _find_costume(_backdrop[0], which, "the stage", "backdrop")
    _paint_backdrop(canvas)


def backdrop_next(canvas):
    """Paint the backdrop after the current one (the first when none was painted yet)."""
    backdrop_switch(canvas, 1 if _backdrop is None else _backdrop[1] + 2)


def backdrop_name():
    """The name of the backdrop painted last, '' before the first switch."""
    return "" if _backdrop is None else _backdrop[0][_backdrop[1]][0]


def backdrop_repaint(canvas):
    """Paint the current backdrop again (clear_screen, after its fill)."""
    if _backdrop is not None:
        _paint_backdrop(canvas)


def backdrop_forget():
    """Drop the current backdrop (fill screen with a colour covers it for good)."""
    global _backdrop
    _backdrop = None


# ---- shapes and text (panel coordinates, the AMOLED "Animation" blocks) -----------------------

def shape_create(name, kind, x, y, width, height, color):
    """A filled rectangle or circle widget at panel (x, y) with the given size."""
    obj = lv.obj(lv.screen_active())
    obj.remove_flag(lv.obj.FLAG.SCROLLABLE)
    obj.set_style_border_width(0, lv.PART.MAIN)
    obj.set_style_pad_all(0, lv.PART.MAIN)
    obj.set_style_bg_color(lv.color_hex(spotpear_draw.to_rgb(color)), lv.PART.MAIN)
    obj.set_style_bg_opa(lv.OPA.COVER, lv.PART.MAIN)
    it = _register(name, "shape", obj)
    it.w, it.h = _px(width), _px(height)
    if str(kind) == "circle":
        it.w = it.h = min(it.w, it.h)
        obj.set_style_radius(lv.RADIUS_CIRCLE, lv.PART.MAIN)
    else:
        obj.set_style_radius(0, lv.PART.MAIN)
    obj.set_size(it.w, it.h)
    it.x, it.y = _px(x), _px(y)
    it.place()


def shape_text(name, text, x, y, color, size=14, font="Montserrat"):
    """A text widget (not painted into the canvas, so it can move) at panel (x, y)."""
    obj = lv.label(lv.screen_active())
    obj.set_text(str(text))
    obj.set_style_text_font(spotpear_draw.font_for(size, font), lv.PART.MAIN)
    obj.set_style_text_color(lv.color_hex(spotpear_draw.to_rgb(color)), lv.PART.MAIN)
    it = _register(name, "text", obj)
    it.x, it.y = _px(x), _px(y)
    it.place()


def shape_move(name, x, y):
    it = _need(name)
    it.x, it.y = _px(x), _px(y)
    it.place()


def shape_glide(name, x, y, ms):
    _glide_to(_need(name), x, y, ms)


def shape_show(name, visible=1):
    _show(_need(name), visible)


def shape_fade(name, opacity, ms):
    """Animate a shape's opacity to a percentage over ms milliseconds; waits like a glide."""
    it = _need(name)
    it.anims = []
    _animate(it, it.obj, it.obj.get_style_opa(lv.PART.MAIN), _px(opacity) * 255 // 100, ms,
             lambda o, v: o.set_style_opa(v, lv.PART.MAIN))
    if _sleep is not None:
        _sleep(ms)


def shape_remove(name):
    remove(name)


def shape_x(name):
    return _need(name).x


def shape_y(name):
    return _need(name).y
