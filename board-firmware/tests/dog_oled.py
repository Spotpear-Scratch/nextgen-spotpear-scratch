# board: SPOTPEARS3AIDOG
# oled.py: the SSD1306 / SH1106 driver over (fake) I2C and the LVGL display on top of it. The 1-bit conversion lights a
# pixel when any of red, green or blue is at least half on; only the pages and columns a flush covers are sent.
import lvgl as lv
import machine
import oled
from lvgl import _ColorP


def cmds(i2c, start=0):
    return [e[2][1:] for e in i2c.log[start:] if e[0] == "wt" and e[2][0] == 0x00]


def datas(i2c, start=0):
    return [e[2][1:] for e in i2c.log[start:] if e[0] == "wt" and e[2][0] == 0x40]


def flush(disp, x1, y1, x2, y2, value):
    cp = _ColorP((x2 - x1 + 1) * (y2 - y1 + 1) * 2)
    for i in range(0, len(cp.buf), 2):
        cp.buf[i] = value & 0xFF
        cp.buf[i + 1] = value >> 8
    disp.flush_cb(disp, lv.area_t(x1, y1, x2, y2), cp)


print("config", oled.CONTROLLER, oled.I2C_SDA, oled.I2C_SCL, hex(oled.ADDR), oled.WIDTH, oled.HEIGHT)

# SSD1306: init stream (charge pump, page addressing), then 8 blank pages, then display on
bus = machine.I2C(0)
p = oled.Panel(bus, "ssd1306")
p.init()
c = cmds(bus)
print("ssd1306 init", [x.hex() for x in c[:14]], "on last", c[-1].hex())
print("charge pump", b"\x8d\x14" in c, "page mode", b"\x20\x02" in c, "blank pages", len(datas(bus)),
      "of", len(datas(bus)[0]), "bytes")

# SH1106: no charge pump / addressing mode commands, DC-DC instead, columns from 2
bus2 = machine.I2C(0)
p2 = oled.Panel(bus2, "sh1106")
p2.init()
c2 = cmds(bus2)
print("sh1106 no 0x8d", all(x[0] != 0x8D for x in c2), "no 0x20", all(x[0] != 0x20 for x in c2), "dc-dc",
      b"\xad\x8b" in c2, "first page write", [x.hex() for x in c2 if x[0] == 0xB0][0])
n = len(bus2.log)
p2.write_page(3, 10, b"\x01\x02")
print("sh1106 page 3 col 10 ->", cmds(bus2, n)[0].hex(), datas(bus2, n)[0].hex())
try:
    oled.Panel(machine.I2C(0), "st7735")
except ValueError as e:
    print("ValueError", e)

# The LVGL display: one full-frame RGB565 draw buffer, partial mode
bus3 = machine.I2C(0)
o = oled.OLED(panel=oled.Panel(bus3), event_loop=False)
d = o.disp
print("display", d.w, d.h, [x[0] for x in d.calls], "frame bytes", len(o.frame))

n = len(bus3.log)
flush(d, 0, 0, 15, 9, 0xF800)  # red
print("red 16x10:", o.frame[0], o.frame[15], o.frame[16], o.frame[128], o.frame[128 + 15], "flushes", o.flushes,
      "ready", d.ready)
print("sent", [x.hex() for x in cmds(bus3, n)], [len(x) for x in datas(bus3, n)])
for name, value in (("green", 0x07E0), ("blue", 0x001F), ("white", 0xFFFF), ("half grey", 0x8410),
                    ("dark grey", 0x4208), ("clear_screen's 0x003a57", 0x01CA), ("black", 0x0000)):
    flush(d, 40, 8, 40, 8, value)
    print(name, "lit" if o.frame[128 + 40] & 1 else "off")
flush(d, 120, 60, 130, 70, 0xFFFF)  # partly outside: clipped
print("clipped", o.frame[7 * 128 + 127] >> 4, "flushes", o.flushes)

_w = o.panel.write_page
def _boom(*a):
    raise KeyboardInterrupt()
o.panel.write_page = _boom
r = d.ready
try:
    flush(d, 0, 0, 7, 7, 0)
except KeyboardInterrupt:
    print("interrupted flush still ready", d.ready == r + 1)
o.panel.write_page = _w

n = len(bus3.log)
print("brightness", o.set_brightness(50), [x.hex() for x in cmds(bus3, n)], o.set_brightness(300))
n = len(bus3.log)
o.sleep()
o.wake()
o.panel.invert(True)
print("sleep wake invert", [x.hex() for x in cmds(bus3, n)])
