# CST820 packet decode (gestures, events, mirroring) and the driver's bus traffic.
import machine
import cst820

def show(buf, **kw):
    print(["%02x" % b for b in buf], "->", cst820.decode(bytes(buf), **kw))

show([0x00, 0, 0x40, 0, 0x00, 0])            # no finger
show([0x00, 1, 0x80, 100, 0x00, 200])        # contact at raw (100,200) -> mirrored
show([0x00, 1, 0x40, 100, 0x00, 200])        # lift-up event: not pressed
show([0x00, 1, 0x00, 100, 0x00, 200])        # press-down event
show([0x00, 1, 0x81, 0xD2, 0x01, 0xD2])      # raw (466,466) -> (0,0)
show([0x00, 1, 0x80, 0, 0x00, 0])            # raw (0,0) -> clamped (466,466)
show([0x00, 1, 0x80, 100, 0x00, 200], mirror=False)
for g in (0x01, 0x02, 0x03, 0x04, 0x05, 0x0B, 0x0C, 0x7F):
    print("gesture 0x%02x" % g, cst820.gesture_name(g))

i2c = machine.I2C()
i2c.script[(0x15, 0xA7)] = b"\xb7"
i2c.script[(0x15, 0x01)] = bytes([0x0C, 1, 0x80, 10, 0x00, 20])
t = cst820.CST820(i2c)
print("reset pin", machine.Pin.created[-1], "level", machine.Pin.levels[16])
print("chip id 0x%02x" % t.chip_id())
print("read", t.read(), "last", t.last)
print("bus", i2c.log[-1])
# A lift keeps the last touched point (TODO 120, bench 2026-12-13): the generated code reads the touch once per
# reporter, so draw circle at (touch x, touch y) read x while pressed and y after the finger lifted, and the (0, 0) of
# a lift put a stray dot at the top edge. Like Scratch's mouse x / y, x and y now stay at the last point.
i2c.script[(0x15, 0x01)] = bytes([0x05, 0, 0x40, 0xC2, 0x00, 0xA8])  # the BOX's real lift packet: click, 0 fingers, up
print("lift", t.read(), "last", t.last)
i2c.script[(0x15, 0x01)] = bytes([0x00, 1, 0x80, 100, 0x00, 200])
print("next press", t.read())
got = []
t.irq(lambda *a: got.append(a))
print("irq pin", machine.Pin.created[-1], "handler", 17 in machine.Pin.handlers)
machine.Pin.trigger(17)
for _ in range(5):
    pass
print("delivered", got)
t.irq(None)
print("handler removed", 17 not in machine.Pin.handlers)
t.sleep()
print("sleep", i2c.log[-1])
