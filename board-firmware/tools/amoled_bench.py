#!/usr/bin/env python3
"""Bench checks for the SpotPear S3 AMOLED 1.43 board over its USB-Serial-JTAG port.

Each check is a MicroPython snippet run through the raw REPL of the image already on the board
(nothing is uploaded), so the output is the board's own word: an exception in a driver shows up
as its traceback. Run with the pyserial that ships with the ESP-IDF environment, then put the
port back for the browser:

    ~/.espressif/python_env/idf5.5_py3.13_env/bin/python tools/amoled_bench.py --port /dev/ttyACM0 info i2c
    tools/amoled_bench.py display          # raw panel fills (red, green, blue), then the block API
    tools/amoled_bench.py touch --seconds 10
    tools/amoled_bench.py battery led sound mic
    make serial-ready PORT=/dev/ttyACM0    # done automatically at exit unless --no-serial-ready

Checks: info, i2c, display, touch, battery, led, sound, mic, all. `--reset` pulses the chip
before the checks (RTS low pulse, the sequence tools/serial_ready.py uses) and waits for the
banner; never write to the port in the first half second after a reset on an image without the
USB-Serial-JTAG drain (board-firmware/patches/0003; 0004 in the MicroPython 1.24.1 set).
"""

import argparse
import os
import subprocess
import sys
import time

try:
    import serial
except ImportError:
    sys.exit("pyserial is needed: run with ~/.espressif/python_env/idf5.5_py3.13_env/bin/python")

HERE = os.path.dirname(os.path.abspath(__file__))

CHECKS = {}


def check(name):
    def deco(fn):
        CHECKS[name] = fn
        return fn
    return deco


class Board:
    def __init__(self, port, baud=115200, verbose=False):
        self.ser = serial.Serial(port, baud, timeout=0.2, write_timeout=2)
        self.verbose = verbose

    def close(self):
        try:
            self.ser.write(b"\x02")  # back to the friendly REPL
            time.sleep(0.1)
        finally:
            self.ser.close()

    def reset(self):
        """RTS pulse (EN low) with DTR released, then wait for the banner."""
        self.ser.dtr = False
        self.ser.rts = True
        time.sleep(0.15)
        self.ser.rts = False
        t0 = time.time()
        text = b""
        while time.time() - t0 < 4:
            text += self.ser.read(256)
            if b">>>" in text or b"MicroPython" in text:
                break
        time.sleep(0.6)
        return text.decode("utf-8", "replace")

    def _read_until(self, marker, timeout):
        t0 = time.time()
        buf = b""
        while time.time() - t0 < timeout:
            chunk = self.ser.read(256)
            if chunk:
                buf += chunk
                if marker in buf:
                    return buf, True
        return buf, False

    def raw_repl(self):
        self.ser.write(b"\r\x03\x03")  # interrupt a running program
        time.sleep(0.2)
        self.ser.reset_input_buffer()
        self.ser.write(b"\r\x01")
        buf, ok = self._read_until(b"raw REPL; CTRL-B to exit\r\n>", 3)
        if not ok:
            raise RuntimeError("no raw REPL prompt (got %r): is the port held by the editor? fuser -v <port>" % buf[-120:])

    def run(self, code, timeout=30):
        """Run a snippet in the raw REPL; returns (stdout, stderr-ish traceback)."""
        # No flow control in the raw REPL: the USB-Serial-JTAG FIFO drops bytes of a long snippet
        # sent in one write (seen as SyntaxErrors in the middle of the text), so feed it slowly.
        data = code.encode()
        for i in range(0, len(data), 32):
            self.ser.write(data[i:i + 32])
            time.sleep(0.01)
        self.ser.write(b"\x04")
        buf, ok = self._read_until(b"OK", 3)
        if not ok:
            raise RuntimeError("board did not accept the snippet: %r" % buf[-120:])
        # output may already follow the OK in the same read: keep it
        out = buf[buf.index(b"OK") + 2:]
        if b"\x04>" not in out:
            more, ok = self._read_until(b"\x04>", timeout)
            out += more
            if not ok:
                raise RuntimeError("timeout waiting for the snippet to finish; got %r" % out[-200:])
        out = out[: out.index(b"\x04>")]
        stdout, _, stderr = out.partition(b"\x04")
        return stdout.decode("utf-8", "replace"), stderr.decode("utf-8", "replace")

    def show(self, title, code, timeout=30):
        print("--- %s" % title)
        if self.verbose:
            print(code.strip())
        stdout, stderr = self.run(code, timeout)
        if stdout.strip():
            print(stdout.rstrip())
        if stderr.strip():
            print("!! " + stderr.rstrip().replace("\n", "\n!! "))
        return stdout, stderr


@check("info")
def _info(b, args):
    b.show("identity", """
import os, gc, esp32, spotpear_board
print(os.uname().machine)
print(spotpear_board.info())
gc.collect(); print("mem_free", gc.mem_free())
print("running partition", esp32.Partition(esp32.Partition.RUNNING).info()[4])
print("assets mounted", "assets" in os.listdir("/"))
try:
    os.stat("ble.off"); print("ble.off present: BLE direct mode off")
except OSError:
    print("no ble.off: BLE direct mode starts at boot")
""")


@check("i2c")
def _i2c(b, args):
    b.show("i2c scan + chip ids (audio rail on)", """
import machine, power
power.codec_power(True)
i2c = machine.I2C(0, scl=machine.Pin(48), sda=machine.Pin(47), freq=400000)
addrs = i2c.scan(); print("scan", [hex(a) for a in addrs], "expect 0x15 CST820, 0x18 ES8311, 0x40 ES7210")
def rd(addr, reg):
    try:
        return "0x%02x" % i2c.readfrom_mem(addr, reg, 1)[0]
    except OSError as e:
        return "err %s" % e
print("CST820 0xA7", rd(0x15, 0xA7), "expect 0xb7")
print("ES8311 0xFD/0xFE", rd(0x18, 0xFD), rd(0x18, 0xFE), "expect 0x83 0x11")
print("ES7210 0xFD/0xFE", rd(0x40, 0xFD), rd(0x40, 0xFE), "expect 0x72 0x10")
""")


@check("display")
def _display(b, args):
    b.show("raw panel: co5300.Display init + solid fills (no LVGL)", """
import co5300, time, gc
try:
    import spotpear
    if spotpear._display is not None:
        raise SystemExit("init_display() already holds the panel in this session: rerun with --reset")
except ImportError:
    pass
d = co5300.Display(x_gap=%d)
print(d)
d.init()
d.brightness(200)
buf = d.alloc_buffer(466 * 8 * 2)
print("dma buffer", d.is_dma(buf))
for name, c in (("red", 0xF800), ("green", 0x07E0), ("blue", 0x001F), ("white", 0xFFFF)):
    hi, lo = c >> 8, c & 0xFF
    for i in range(0, len(buf), 2):
        buf[i] = hi; buf[i + 1] = lo
    t0 = time.ticks_ms()
    for y in range(0, 466, 8):
        d.flush(0, y, 465, min(y + 7, 465), buf)
    print(name, "%%d ms per frame" %% time.ticks_diff(time.ticks_ms(), t0))
    time.sleep(1)
# a 2-px frame at the edges: a shifted picture shows as a missing or doubled column
for i in range(0, len(buf), 2):
    buf[i] = 0x00; buf[i + 1] = 0x00
for y in range(0, 466, 8):
    d.flush(0, y, 465, min(y + 7, 465), buf)
for i in range(0, len(buf), 2):
    buf[i] = 0xFF; buf[i + 1] = 0xE0
d.flush(0, 0, 465, 1, buf); d.flush(0, 464, 465, 465, buf)
for y in range(0, 466, 8):
    d.flush(0, y, 1, min(y + 7, 465), buf); d.flush(464, y, 465, min(y + 7, 465), buf)
print("yellow 2-px frame drawn: check that all four edges are visible and equal")
d.brightness(40); time.sleep(0.5); d.brightness(255)
# a powered, running panel pulses TE (GPIO8) once per frame; a dead one leaves it flat
import machine
te = machine.Pin(8, machine.Pin.IN)
print("TE edges in 200 ms:", sum(1 for _ in range(20000) if te.value()) and "high seen" or "flat low",
      "| a flat TE with no picture = panel unpowered (VBAT), not a driver problem")
d.deinit(); gc.collect()
""" % args.x_gap, timeout=60)
    b.show("block API: init_display + colour bars + text", """
from spotpear import *
import gc, time
init_display()
for c in (0xff0000, 0x00ff00, 0x0000ff):
    clear_screen(c); time.sleep(0.7)
clear_screen(0x000000)
w = SCREEN_WIDTH // 8
for i, c in enumerate((0xffffff, 0xffff00, 0x00ffff, 0x00ff00, 0xff00ff, 0xff0000, 0x0000ff, 0x000000)):
    draw_rectangle(i * w, 0, w, 300, c)
display_text_at_position("SpotPear AMOLED", 120, 340, 0xffffff, 24)
draw_circle_outline(233, 233, 230, 0xff0000, 2)
set_brightness(50); time.sleep(0.5); set_brightness(100)
gc.collect(); print("colour bars + text drawn; mem_free", gc.mem_free())
""", timeout=60)


@check("touch")
def _touch(b, args):
    b.show("touch: press the corners and the centre, swipe (%d s)" % args.seconds, """
from spotpear import *
import time, cst820
init_display()
clear_screen(0x202020)
t0 = time.ticks_ms(); last = None; n = 0
while time.ticks_diff(time.ticks_ms(), t0) < %d:
    v = touch_get()
    if v != last:
        last = v; n += 1
        if v[0]:
            print("touch", v[1], v[2], "gesture", cst820.gesture_name(v[3]))
            draw_circle(v[1], v[2], 6, 0x00ff00)
        else:
            print("release gesture", cst820.gesture_name(v[3]))
    time.sleep_ms(20)
print("changes", n)
""" % (args.seconds * 1000), timeout=args.seconds + 30)


@check("softreset")
def _softreset(b, args):
    """The editor's upload sequence: a soft reset in the raw REPL, the program's init_display(),
    then a friendly-REPL soft reset (this is where main.py would start) and init_display() again."""
    b.show("init_display() after a raw-REPL soft reset (as the upload does before writing main.py)", """
import time, gc
t0 = time.ticks_ms()
from spotpear import *
init_display(); clear_screen(0xff0000)
print("init_display ok in", time.ticks_diff(time.ticks_ms(), t0), "ms; mem_free", gc.mem_free())
""", timeout=40)
    print("--- soft reset from the friendly REPL (Ctrl-B, Ctrl-D), as the upload's last step")
    b.ser.write(b"\x02"); time.sleep(0.3); b.ser.reset_input_buffer()
    b.ser.write(b"\r\x04")
    buf, ok = b._read_until(b">>>", 15)
    text = buf.decode("utf-8", "replace")
    print(text.strip()[-600:] if text.strip() else "(nothing)")
    print("prompt back after the soft reset:", ok)
    if not ok:
        print("!! the board did not come back within 15 s: this is the hang")
        return
    b.raw_repl()
    b.show("init_display() again after that soft reset (as main.py does)", """
import time, gc, machine
print("reset cause", machine.reset_cause(), "(SOFT_RESET =", machine.SOFT_RESET, ")")
t0 = time.ticks_ms()
from spotpear import *
init_display(); clear_screen(0x00ff00)
print("init_display ok in", time.ticks_diff(time.ticks_ms(), t0), "ms; mem_free", gc.mem_free())
    """, timeout=40)


@check("battery")
def _battery(b, args):
    b.show("battery + charger", """
import battery, machine
bt = battery.Battery()
print("adc uv (x1)", bt._adc.read_uv(), "battery mV", bt.voltage_mv(), "percent", bt.percent())
print("STAT pin", bt._stat.value(), "-> charging", bt.is_charging(), "(low = charging)")
""")


@check("led")
def _led(b, args):
    b.show("led: blinks 3 times (on 0.5 s, off 0.5 s), pin levels printed", """
import led, machine, time
for _ in range(3):
    led.on(); print("on: pin", machine.Pin(5).value()); time.sleep(0.5)
    led.off(); print("off: pin", machine.Pin(5).value()); time.sleep(0.5)
print("ACTIVE_HIGH", led.ACTIVE_HIGH, "- if the LED was lit during 'off', flip led.ACTIVE_HIGH")
""", timeout=20)


@check("sound")
def _sound(b, args):
    b.show("sound: 440 Hz for 1 s through the codec at 60 %, then 20 %", """
from spotpear import *
import power
set_volume(60)
play_tone(440, 1000)
print("rail", power.codec_powered(), "pa", power.amplifier_on())
set_volume(20)
play_tone(880, 500)
audio_off()
print("done: rail", power.codec_powered(), "pa", power.amplifier_on())
""", timeout=30)


@check("mic")
def _mic(b, args):
    b.show("mic: level for 2 s (speak), then a 1 s recording played back", """
from spotpear import *
import time
for _ in range(4):
    print("level", mic_level()); time.sleep_ms(300)
record_wav("/rec.wav", 1000)
import os; print("rec.wav", os.stat("/rec.wav")[6], "bytes")
play_wav("/rec.wav")
audio_off()
""", timeout=40)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("checks", nargs="*", default=["info"], help="info i2c display touch battery led sound mic all")
    ap.add_argument("--port", default="/dev/ttyACM0")
    ap.add_argument("--reset", action="store_true", help="pulse EN and wait for the banner first")
    ap.add_argument("--seconds", type=int, default=10, help="duration of the touch check")
    ap.add_argument("--x-gap", type=int, default=8, help="column gap for the raw display check (8 vendor, 6 init table)")
    ap.add_argument("--no-serial-ready", action="store_true", help="do not restore VMIN for the browser at exit")
    ap.add_argument("--snippet", action="append", default=[], metavar="FILE",
                    help="run this MicroPython file on the board as an extra check (repeatable)")
    ap.add_argument("-v", "--verbose", action="store_true", help="print each snippet before its output")
    args = ap.parse_args()
    for path in args.snippet:
        code = open(path).read()
        CHECKS[path] = (lambda code, path: lambda b, a: b.show(path, code, timeout=120))(code, path)
        args.checks.append(path)
    names = list(CHECKS) if "all" in args.checks else args.checks
    unknown = [n for n in names if n not in CHECKS]
    if unknown:
        sys.exit("unknown check(s): %s (have %s)" % (" ".join(unknown), " ".join(CHECKS)))
    board = Board(args.port, verbose=args.verbose)
    try:
        if args.reset:
            print(board.reset().rstrip())
        board.raw_repl()
        for n in names:
            CHECKS[n](board, args)
    finally:
        board.close()
        if not args.no_serial_ready:
            subprocess.call([sys.executable, os.path.join(HERE, "serial_ready.py"), "--port", args.port])


if __name__ == "__main__":
    main()
