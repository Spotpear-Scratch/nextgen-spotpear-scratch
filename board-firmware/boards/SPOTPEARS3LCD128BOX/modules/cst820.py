# cst820.py - CST820 capacitive touch controller (I2C 0x15) with gesture decode.
#
# Register map (CST8xx family, matches the vendor bsp read): 0x01 gesture id, 0x02 finger count,
# 0x03/0x04 X (event in the top two bits of 0x03, 12-bit X in the low nibble + 0x04),
# 0x05/0x06 Y, 0xA5 sleep control, 0xA7 chip id. The vendor reads 0x02..0x03 then 0x03..0x06 and
# reports a touch when finger count != 0 and the event is not "lift up" (1); the point is mirrored
# (466 - x, 466 - y) to match the panel's MADCTL 0xC0 orientation. Gesture ids are the CST816S
# values (not exercised by the vendor code; verify on the CST820).
import machine
import time
import micropython
from micropython import const

ADDR = const(0x15)
REG_GESTURE = const(0x01)
REG_FINGERS = const(0x02)
REG_XH = const(0x03)
REG_SLEEP = const(0xA5)
REG_CHIP_ID = const(0xA7)

RST_PIN = const(16)
INT_PIN = const(17)

EVENT_DOWN = const(0)
EVENT_UP = const(1)
EVENT_CONTACT = const(2)

GESTURE_NONE = const(0x00)
GESTURE_SWIPE_UP = const(0x01)
GESTURE_SWIPE_DOWN = const(0x02)
GESTURE_SWIPE_LEFT = const(0x03)
GESTURE_SWIPE_RIGHT = const(0x04)
GESTURE_CLICK = const(0x05)
GESTURE_DOUBLE_CLICK = const(0x0B)
GESTURE_LONG_PRESS = const(0x0C)

GESTURE_NAMES = {
    GESTURE_NONE: "none",
    GESTURE_SWIPE_UP: "up",
    GESTURE_SWIPE_DOWN: "down",
    GESTURE_SWIPE_LEFT: "left",
    GESTURE_SWIPE_RIGHT: "right",
    GESTURE_CLICK: "click",
    GESTURE_DOUBLE_CLICK: "double",
    GESTURE_LONG_PRESS: "long",
}


def gesture_name(g):
    return GESTURE_NAMES.get(g, "0x%02x" % g)


def decode(buf, width=466, height=466, mirror=True):
    """Decode the 6 bytes read from register 0x01.

    Returns (pressed, x, y, gesture, fingers, event) with the panel mapping applied."""
    gesture = buf[0]
    fingers = buf[1]
    event = buf[2] >> 6
    x = ((buf[2] & 0x0F) << 8) | buf[3]
    y = ((buf[4] & 0x0F) << 8) | buf[5]
    pressed = fingers != 0 and event != EVENT_UP
    if not pressed:
        return False, 0, 0, gesture, fingers, event
    if mirror:
        x = width - x
        y = height - y
    if x < 0:
        x = 0
    elif x > width:
        x = width
    if y < 0:
        y = 0
    elif y > height:
        y = height
    return pressed, x, y, gesture, fingers, event


class CST820:
    def __init__(self, i2c, addr=ADDR, rst=RST_PIN, irq=INT_PIN, width=466, height=466, mirror=True):
        self.i2c = i2c
        self.addr = addr
        self.width = width
        self.height = height
        self.mirror = mirror
        self._rst = machine.Pin(rst, machine.Pin.OUT, value=1) if rst is not None else None
        self._irq_pin = irq
        self._irq = None
        self._cb = None
        self._buf = bytearray(6)
        self.last = (False, 0, 0, GESTURE_NONE)
        self.reset()

    def reset(self):
        """Vendor reset pulse: high 200 ms, low 200 ms, high 200 ms."""
        if self._rst is None:
            return
        self._rst.value(1)
        time.sleep_ms(200)
        self._rst.value(0)
        time.sleep_ms(200)
        self._rst.value(1)
        time.sleep_ms(200)

    def chip_id(self):
        return self.i2c.readfrom_mem(self.addr, REG_CHIP_ID, 1)[0]

    def read_raw(self):
        self.i2c.readfrom_mem_into(self.addr, REG_GESTURE, self._buf)
        return decode(self._buf, self.width, self.height, self.mirror)

    def read(self):
        """(pressed, x, y, gesture). Also stored in .last. After a lift, x and y stay at the last touched point (like
        Scratch's mouse x / y): the generated code reads once per reporter, and the (0, 0) of a lift between the x and
        the y read put a stray dot at the top edge (TODO 120, bench 2026-12-13)."""
        pressed, x, y, gesture, _, _ = self.read_raw()
        if not pressed:
            x, y = self.last[1], self.last[2]
        self.last = (pressed, x, y, gesture)
        return self.last

    def sleep(self):
        self.i2c.writeto_mem(self.addr, REG_SLEEP, b"\x03")

    # ---- interrupt driven callback ----------------------------------------------------------
    def _isr(self, pin):
        micropython.schedule(self._deliver, 0)

    def _deliver(self, _):
        try:
            t = self.read()
        except OSError:
            return
        if self._cb is not None:
            self._cb(*t)

    def irq(self, callback):
        """Call callback(pressed, x, y, gesture) on every INT edge (touch down, move, up)."""
        self._cb = callback
        if callback is None:
            if self._irq is not None:
                self._irq.irq(handler=None)
            return
        if self._irq is None and self._irq_pin is not None:
            self._irq = machine.Pin(self._irq_pin, machine.Pin.IN, machine.Pin.PULL_UP)
        if self._irq is not None:
            self._irq.irq(trigger=machine.Pin.IRQ_FALLING, handler=self._isr)
