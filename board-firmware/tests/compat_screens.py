# board: SPOTPEARC3
# spotpear_screens (the driver importer's compatibility layer, docs/design-driver-import.md): an attached SSD1306-style
# panel as an LVGL display of its own. The flush lights a pixel when any of red, green or blue is at least half on,
# writes the panel's MONO_VLSB frame and sends only the pages and columns it covers; use() routes the board's drawing
# blocks to it (primary) and back.
import lvgl as lv
from lvgl import _ColorP
import spotpear
import spotpear_screens


class Panel:
    """micropython-lib ssd1306's interface, recording what goes to the bus."""

    def __init__(self, width=128, height=64):
        self.width = width
        self.height = height
        self.buffer = bytearray(width * height // 8)
        self.cmds = []
        self.data = []
        self.contrasts = []
        self.inverted = []

    def write_cmd(self, cmd):
        self.cmds.append(cmd)

    def write_data(self, buf):
        self.data.append(bytes(buf))

    def contrast(self, value):
        self.contrasts.append(value)

    def invert(self, on):
        self.inverted.append(on)


def flush(screen, x1, y1, x2, y2, value):
    cp = _ColorP((x2 - x1 + 1) * (y2 - y1 + 1) * 2)
    for i in range(0, len(cp.buf), 2):
        cp.buf[i] = value & 0xFF
        cp.buf[i + 1] = value >> 8
    screen.disp.flush_cb(screen.disp, lv.area_t(x1, y1, x2, y2), cp)


spotpear.init_display()
board = lv.display_get_default()
board_canvas = spotpear._canvas

panel = Panel()
s = spotpear_screens.Screen(panel)
print("display", s.disp.w, s.disp.h, "partial", ("set_render_mode", lv.DISPLAY_RENDER_MODE.PARTIAL) in s.disp.calls)
print("board stays default", lv.display_get_default() is board, "canvas", s.canvas.width, s.canvas.height)

flush(s, 0, 0, 7, 7, 0xFFFF)
print("white 8x8", list(panel.buffer[:9]), "cmds", panel.cmds, "data", [len(d) for d in panel.data])
panel.cmds.clear(), panel.data.clear()
flush(s, 120, 8, 127, 23, 0xF800)
print("red lit", panel.buffer[128 + 120] == 0xFF and panel.buffer[256 + 127] == 0xFF, "cmds", panel.cmds,
      "bytes", len(panel.data[0]))
c = spotpear_screens.spotpear_draw.rgb565(0x003A57)
flush(s, 0, 0, 7, 7, c)
print("dark blue 0x003a57 unlit", list(panel.buffer[:8]))
flush(s, 0, 0, 0, 0, 0x0010)
print("blue at half lit", panel.buffer[0] & 1)
flush(s, -4, 60, 3, 70, 0xFFFF)
print("clipped to the panel", panel.buffer[7 * 128] >> 4, "ready", s.disp.ready, "flushes", s.flushes)

print("-- primary")
spotpear_screens.use(s)
print("default", lv.display_get_default() is s.disp, "board canvas routed", spotpear._canvas is s.canvas)
spotpear.draw_rectangle(0, 0, 4, 4, 0xFFFFFF)
spotpear_screens.use(None)
print("back", lv.display_get_default() is board, spotpear._canvas is board_canvas)

print("-- additional")
s.clear()
s.text("Hi", 0, 0)
s.line(0, 0, 10, 10)
s.rect(1, 1, 2, 2)
s.refresh()
print("refreshed", lv.refreshed[-1] is s.disp)
s.brightness(50)
s.invert(True)
print("contrast", panel.contrasts, "invert", panel.inverted)

print("-- 128x32")
narrow = spotpear_screens.Screen(Panel(64, 32))
flush(narrow, 0, 0, 63, 31, 0xFFFF)
print("centred columns", narrow.panel.cmds[:6], "bytes", len(narrow.panel.data[0]))

print("-- byte order")
p3 = Panel()
s3 = spotpear_screens.Screen(p3)
s3._calibrating = True
flush(s3, 0, 0, 127, 15, 0x00F8)  # red as a build that swaps the bytes hands it over
s3._calibrating = False
print("swapped", hex(s3.mask), "nothing sent", p3.cmds, p3.data, "frame clear", not any(p3.buffer))
flush(s3, 0, 0, 0, 0, 0xCA01)  # 0x003a57 swapped: dark, unlit
flush(s3, 1, 0, 1, 0, 0x00F8)  # red swapped: lit
print("swapped dark", p3.buffer[0], "swapped red", p3.buffer[1])
