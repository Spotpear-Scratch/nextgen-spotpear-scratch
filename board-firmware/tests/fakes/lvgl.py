# Minimal stand-in for the LVGL 9 binding: records created objects and the style / geometry
# calls the board modules make. Nothing is rendered.
_initialized = False
created = []  # every widget in creation order
displays = []


class _NS:
    def __init__(self, **kw):
        for k, v in kw.items():
            setattr(self, k, v)


def init():
    global _initialized
    _initialized = True


def is_initialized():
    return _initialized


def reset_records():
    global _top
    del anims[:]
    del created[:]
    del displays[:]
    del draw_calls[:]
    del timers[:]
    _top = None


PART = _NS(MAIN=0, SCROLLBAR=0x10000)
RADIUS_CIRCLE = 0x7FFF
COLOR_FORMAT = _NS(RGB565=18, RGB888=15, NATIVE=18)
DISPLAY_RENDER_MODE = _NS(PARTIAL=0, DIRECT=1, FULL=2)
EVENT = _NS(INVALIDATE_AREA=0x0C, ALL=0)
INDEV_TYPE = _NS(NONE=0, POINTER=1)
INDEV_STATE = _NS(RELEASED=0, PRESSED=1)

# The fonts of both images (spotpear_draw.FONTS): the 4-bit Montserrat 14/16 are not compiled in.
spotpear_montserrat_12 = "spotpear_montserrat_12"
spotpear_montserrat_14 = "spotpear_montserrat_14"
spotpear_montserrat_16 = "spotpear_montserrat_16"
font_montserrat_24 = "montserrat_24"
font_unscii_8 = "unscii_8"
font_unscii_16 = "unscii_16"


def color_hex(h):
    return ("color", h)


def color_format_get_size(cf):
    return 2


def draw_sw_rgb565_swap(buf, n):
    pass


def draw_buf_create(w, h, cf, stride):
    return ("draw_buf", w, h, cf)


class Widget:
    kind = "widget"

    def __init__(self, parent=None):
        self.parent = parent
        self.calls = []
        self.children = []
        if parent is not None:
            parent.children.append(self)
        else:
            self.disp = _default_display  # a screen belongs to the default display (lv_obj_create(NULL))
        created.append(self)

    def __getattr__(self, name):
        if name.startswith("_"):  # dunders and the geometry kept in _x/_y/_w/_h/_opa
            raise AttributeError(name)

        def rec(*args):
            self.calls.append((name,) + args)
            return None
        return rec

    def call(self, name):
        """Arguments of the first recorded call of `name`, or None."""
        for c in self.calls:
            if c[0] == name:
                return c[1:]
        return None

    def clean(self):
        self.calls.append(("clean",))
        for ch in self.children:
            if ch in created:
                created.remove(ch)
        self.children = []

    # Geometry the sprite module reads back (the real widgets answer from their layout).
    def set_pos(self, x, y):
        self.calls.append(("set_pos", x, y))
        self._x, self._y = x, y

    def set_x(self, x):
        self.calls.append(("set_x", x))
        self._x = x

    def set_y(self, y):
        self.calls.append(("set_y", y))
        self._y = y

    def get_x(self):
        return getattr(self, "_x", 0)

    def get_y(self):
        return getattr(self, "_y", 0)

    def set_size(self, w, h):
        self.calls.append(("set_size", w, h))
        self._w, self._h = w, h

    def get_width(self):
        return getattr(self, "_w", 0)

    def get_height(self):
        return getattr(self, "_h", 0)

    def set_style_opa(self, opa, part):
        self.calls.append(("set_style_opa", opa, part))
        self._opa = opa

    def get_style_opa(self, part):
        return getattr(self, "_opa", 255)

    def get_child_count(self):
        return len(self.children)

    def get_child(self, i):
        return self.children[i]

    def delete(self):
        if self.parent is not None and self in self.parent.children:
            self.parent.children.remove(self)
        if self in created:
            created.remove(self)

    def __repr__(self):
        return "%s(%s)" % (self.kind, ", ".join("%s%r" % (c[0], c[1:]) for c in self.calls))


class obj(Widget):
    kind = "obj"
    FLAG = _NS(SCROLLABLE=1 << 4, HIDDEN=1 << 0, CLICKABLE=1 << 1)


class label(Widget):
    kind = "label"

    def set_text(self, text):
        self.calls.append(("set_text", text))


class line(Widget):
    kind = "line"


class image(Widget):
    kind = "image"

    def set_src(self, src):
        self.calls.append(("set_src", src))
        self.src = src


anims = []  # every animation started, in order


class anim_t:
    """Records its setup; start() applies the end value at once (the fake has no timer)."""

    def __init__(self):
        self.var = None
        self.values = None
        self.duration = None
        self.cb = None

    def init(self):
        pass

    def set_var(self, var):
        self.var = var

    def set_values(self, start, end):
        self.values = (start, end)

    def set_duration(self, ms):
        self.duration = ms

    def set_custom_exec_cb(self, cb):
        self.cb = cb

    def start(self):
        anims.append(self)
        if self.cb is not None:
            self.cb(self, self.values[1])


class fs_drv_t:
    def __init__(self):
        self.letter = None
        self.cache_size = None

    def init(self):
        pass


class canvas(Widget):
    """lv.canvas over a caller-owned buffer; the buffer itself is a real bytearray the test can read."""
    kind = "canvas"

    def set_buffer(self, buf, w, h, cf):
        self.buf, self.w, self.h, self.cf = buf, w, h, cf
        self.calls.append(("set_buffer", len(buf), w, h, cf))

    def init_layer(self, layer):
        layer.canvas = self
        self.calls.append(("init_layer",))

    def finish_layer(self, layer):
        self.calls.append(("finish_layer",))
        self.calls.append(("invalidate",))


# ---- draw API into a canvas layer: descriptors record their fields, draw_* record the call ----
OPA = _NS(TRANSP=0, COVER=255)
draw_calls = []  # ("rect"|"line"|"arc"|"label", {salient dsc fields}, coords or None)


class _Dsc:
    """A draw descriptor: attributes set by the caller, nested points as (x, y) holders."""
    fields = ()
    nested = ()

    def __init__(self):
        self.inited = 0
        for n in self.nested:
            setattr(self, n, _NS(x=0, y=0))

    def init(self):
        self.inited += 1
        for n in self.fields:
            if hasattr(self, n):
                delattr(self, n)

    def snapshot(self):
        out = {}
        for n in self.fields:
            if hasattr(self, n):
                out[n] = getattr(self, n)
        for n in self.nested:
            p = getattr(self, n)
            out[n] = (p.x, p.y)
        return out


class draw_rect_dsc_t(_Dsc):
    fields = ("radius", "bg_opa", "bg_color", "border_color", "border_width", "border_opa")


class draw_line_dsc_t(_Dsc):
    fields = ("color", "width", "opa")
    nested = ("p1", "p2")


class draw_arc_dsc_t(_Dsc):
    fields = ("color", "width", "start_angle", "end_angle", "radius", "opa")
    nested = ("center",)


class draw_label_dsc_t(_Dsc):
    fields = ("text", "font", "color", "opa")


class draw_image_dsc_t(_Dsc):
    fields = ("src", "opa")


class layer_t:
    def __init__(self):
        self.canvas = None


def _draw(kind, layer, dsc, coords=None):
    if layer.canvas is None:
        raise RuntimeError("draw outside init_layer/finish_layer")
    c = None if coords is None else (coords.x1, coords.y1, coords.x2, coords.y2)
    draw_calls.append((kind, dsc.snapshot(), c))


def draw_rect(layer, dsc, coords):
    _draw("rect", layer, dsc, coords)


def draw_line(layer, dsc):
    _draw("line", layer, dsc)


def draw_image(layer, dsc, coords):
    _draw("image", layer, dsc, coords)


def draw_arc(layer, dsc):
    _draw("arc", layer, dsc)


def draw_label(layer, dsc, coords):
    _draw("label", layer, dsc, coords)


class style_t:
    def __init__(self):
        self.calls = []

    def __getattr__(self, name):
        if name.startswith("__"):
            raise AttributeError(name)

        def rec(*args):
            self.calls.append((name,) + args)
        return rec


class point_precise_t:
    def __init__(self, d=None):
        d = d or {}
        self.x = d.get("x", 0)
        self.y = d.get("y", 0)

    def __repr__(self):
        return "(%d,%d)" % (self.x, self.y)


class area_t:
    def __init__(self, x1=0, y1=0, x2=0, y2=0):
        self.x1, self.y1, self.x2, self.y2 = x1, y1, x2, y2

    @staticmethod
    def __cast__(o):
        return o

    def __repr__(self):
        return "area(%d,%d,%d,%d)" % (self.x1, self.y1, self.x2, self.y2)


class _Event:
    def __init__(self, param):
        self.param = param

    def get_param(self):
        return self.param


class _ColorP:
    """Stands in for the C pointer LVGL hands to flush_cb."""

    def __init__(self, n):
        self.buf = bytearray(n)

    def __dereference__(self, n):
        return memoryview(self.buf)[:n]


class display_t:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.calls = []
        self.flush_cb = None
        self.events = []
        self.ready = 0
        displays.append(self)

    def set_color_format(self, cf):
        self.calls.append(("set_color_format", cf))

    def set_buffers(self, b1, b2, size, mode):
        self.calls.append(("set_buffers", len(b1), None if b2 is None else len(b2), size, mode))

    def set_draw_buffers(self, b1, b2):
        self.calls.append(("set_draw_buffers", b1, b2))

    def set_render_mode(self, mode):
        self.calls.append(("set_render_mode", mode))

    def set_flush_cb(self, cb):
        self.flush_cb = cb

    def add_event_cb(self, cb, ev, data):
        self.events.append((ev, cb))

    def flush_ready(self):
        self.ready += 1

    def set_default(self):
        global _default_display
        _default_display = self

    # test helpers
    def invalidate(self, x1, y1, x2, y2):
        a = area_t(x1, y1, x2, y2)
        for ev, cb in self.events:
            if ev == EVENT.INVALIDATE_AREA:
                cb(_Event(a))
        return a

    def simulate_flush(self, x1, y1, x2, y2):
        a = area_t(x1, y1, x2, y2)
        n = (x2 - x1 + 1) * (y2 - y1 + 1) * 2
        self.flush_cb(self, a, _ColorP(n))
        return a


_default_display = None  # the first display created, until set_default() names another (as in LVGL 9)


def display_create(w, h):
    global _default_display
    d = display_t(w, h)
    if _default_display is None:
        _default_display = d
    return d


def display_get_default():
    return _default_display


refreshed = []  # displays refr_now() was called for


def refr_now(d):
    refreshed.append(d)


class _IndevData:
    def __init__(self):
        self.point = _NS(x=0, y=0)
        self.state = INDEV_STATE.RELEASED


class indev_t:
    def __init__(self):
        self.type = None
        self.read_cb = None
        self.disp = None

    def set_type(self, t):
        self.type = t

    def set_read_cb(self, cb):
        self.read_cb = cb

    def set_display(self, d):
        self.disp = d

    def read(self):
        d = _IndevData()
        self.read_cb(self, d)
        return d.state, d.point.x, d.point.y


def indev_create():
    return indev_t()


_active = None


def screen_load(scr):
    global _active
    _active = scr


def screen_active():
    global _active
    if _active is None:
        _active = obj()
    return _active


# ---- the top layer and timers (spotpear_microbit: the LED matrix and the button poll) --------------------------
_top = None


def layer_top():
    """The display's top layer: one object, above every screen; it does not change with screen_load()."""
    global _top
    if _top is None:
        _top = obj()
        _top.kind = "layer_top"
    return _top


timers = []  # every timer created, in order


class timer_t:
    def __init__(self, cb, period, data):
        self.cb, self.period, self.data = cb, period, data
        self.deleted = False

    def fire(self):
        """What LVGL's loop does when the period is up."""
        if not self.deleted:
            self.cb(self)

    def delete(self):
        self.deleted = True


def timer_create(cb, period, data):
    t = timer_t(cb, period, data)
    timers.append(t)
    return t
