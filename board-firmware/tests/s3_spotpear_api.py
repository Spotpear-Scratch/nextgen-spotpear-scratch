# Every spotpear.py API function of the S3 AMOLED board (same names as the C3) plus the
# extensions, against the fake machine / lvgl / co5300 modules.
import machine
import lvgl as lv
import co5300
import spotpear as sp

# ---- colour helper / parse_matrix: identical to the C3 --------------------------------------
print("rbg_to_rgb", "0x%06x" % sp.rbg_to_rgb(0x123456))
print(sp.parse_matrix("101:010:101"))

# ---- display init -----------------------------------------------------------------------------
# CST820 registers: chip id, no touch
i2c_script = {(0x15, 0xA7): b"\xb7", (0x15, 0x01): b"\x00\x00\x00\x00\x00\x00"}
sp.init_display()
i2c = machine.I2C.instances[-1]
i2c.script.update(i2c_script)
panel = co5300.instances[-1]
print("panel pins", panel.pins, "freq", panel.freq, "gap", panel.x_gap, panel.y_gap)
print("panel log", panel.log[:2], "buffers", panel.buffers)
d = lv.displays[-1]
print("display", d.w, d.h, d.calls)
print("i2c", i2c.id, i2c.scl, i2c.sda, i2c.freq, "touch reset pin", 16 in machine.Pin.levels)
print("touch attached", sp._touch is not None, sp._display.indev is not None)

# flush path: LVGL area -> panel.flush with byte swap
d.simulate_flush(0, 0, 465, 23)
print("flush", panel.log[-1], "ready", d.ready)
a = d.invalidate(3, 5, 10, 12)
print("rounded", a)

# ---- drawing: the shared canvas (spotpear_draw), 466x466 -------------------------------------
import framebuf
lv.reset_records()
scr = lv.screen_active()
cv = sp._canvas
print("canvas", scr.children[0] is cv.obj, cv.obj.call("set_buffer"), "buf", len(cv.buf))
fb = framebuf.FrameBuffer(cv.buf, 466, 466, framebuf.RGB565)
sp.clear_screen(0x112233)
sp.draw_pixel(5, 6, 0xFF0000)
sp.draw_rectangle(10, 20, 30, 40, 0x00FF00)
sp.draw_line(1, 2, 3, 4, 0x0000FF, 3)
sp.draw_circle(50, 60, 10, 0x123456)
sp.display_text_at_position("Hi", 7, 8, 0xFFFFFF, 16)
print("pixel 0x%04x rect 0x%04x circle 0x%04x bg 0x%04x" % (fb.pixel(5, 6), fb.pixel(39, 59), fb.pixel(50, 60), fb.pixel(465, 465)))
print("draw calls", [(k, d.get("width"), d.get("font"), c) for k, d, c in lv.draw_calls])
print("created kinds", [w.kind for w in lv.created])

# ---- draw_grid: legacy 128x128 request scales to the 466 canvas ------------------------------
print("geometry legacy", sp.grid_geometry(5, 5, 128, 128), "explicit", sp.grid_geometry(5, 5, 128, 129))
sp.SCALE_LEGACY_GRID = False
print("geometry unscaled", sp.grid_geometry(5, 5, 128, 128))
sp.SCALE_LEGACY_GRID = True
lv.reset_records()
sp.clear_screen(0)
sp.draw_grid(sp.parse_matrix("1010101010101010:0101010101010101:1010101010101010:0101010101010101:"
                             "1010101010101010:0101010101010101:1010101010101010:0101010101010101:"
                             "1010101010101010:0101010101010101:1010101010101010:0101010101010101:"
                             "1010101010101010:0101010101010101:1010101010101010:0101010101010101"),
             1, 0xFF0000, 128, 128)
cw, ch = sp.grid_geometry(16, 1, 128, 128)
print("16x16 scaled cell", (cw, ch), "cell(0,0) fill 0x%04x border 0x%04x" % (fb.pixel(2, 2), fb.pixel(1, 1)),
      "cell(0,1) dark 0x%04x" % fb.pixel(1 + (cw + 1) + 1, 2), "last cell 0x%04x" % fb.pixel(1 + 15 * (cw + 1) + 1, 1 + 15 * (ch + 1) + 1),
      "objects", len(lv.created))

# ---- brightness ---------------------------------------------------------------------------------
print("brightness", sp.set_brightness(50), panel.log[-1], sp.set_brightness(150), panel.log[-1])

# ---- timers 1..5 (same mapping as the C3) ---------------------------------------------------------
for n in range(1, 6):
    sp.set_timer(n, 100 * n, lambda t: None)
print("timer periods", [t.period for t in (sp.timer1, sp.timer2, sp.timer3, sp.timer4, sp.timer5)])

# ---- LED / pins -----------------------------------------------------------------------------------
sp.set_led(1)
print("led on ->", machine.Pin.levels[5])
sp.set_led(0)
print("led off ->", machine.Pin.levels[5])
try:
    sp.set_pin(1, 1)
except RuntimeError as e:
    print("set_pin:", str(e)[:60])
sp.PIN_MAP[1] = 47
sp.set_pin(1, 1)
print("mapped pin 1 -> GPIO47 level", machine.Pin.levels[47])
sp.set_pin(1, 0)
print("mapped pin 1 -> GPIO47 level", machine.Pin.levels[47])
del sp.PIN_MAP[1]

# ---- button: click / long / double through the debounced state machine -------------------------
events = []
sp.set_button_callback(1, lambda: events.append("cb1"))
sp.set_button_callback(2, lambda: events.append("cb2"))
sp.set_button_callback(3, lambda: events.append("both"))
sp.button_setup_event_handler()
b = sp._button
print("button timer", b._timer.period, b._timer.mode)

def press(t, hold):
    machine.Pin.set_level(0, 0)
    b.poll(t); b.poll(t + 40)
    machine.Pin.set_level(0, 1)
    b.poll(t + hold); b.poll(t + hold + 40)
    return t + hold + 40

t = press(1000, 100)
b.poll(t + 400)  # single click confirmed after the double-click window
print("click ->", events, "get_button(1)", sp.get_button(1), sp.get_button(1))
events.clear()
t = press(5000, 100)
t = press(t + 50, 100)
b.poll(t + 10)
print("double ->", events, "get_button(3)", sp.get_button(3))
events.clear()
machine.Pin.set_level(0, 0)
b.poll(9000); b.poll(9040); b.poll(9900)
machine.Pin.set_level(0, 1)
b.poll(9950); b.poll(9990); b.poll(10400)
print("long ->", events, "get_button(2)", sp.get_button(2), sp.get_button(1))

# ---- touch ------------------------------------------------------------------------------------
print("touch idle", sp.touch_get())
i2c.script[(0x15, 0x01)] = bytes([0x05, 1, 0x80 | 0x00, 100, 0x00, 200])
print("touch pressed", sp.touch_get())
got = []
sp.set_touch_callback(lambda p, x, y, g: got.append((p, x, y, g)))
print("touch irq pin", 17 in machine.Pin.handlers)
machine.Pin.trigger(17)
for _ in range(5):
    pass
print("touch callback", got)
print("indev", sp._display.indev.read())

# ---- audio out ------------------------------------------------------------------------------------
sp.set_volume(80)
sp.play_tone(1000, 50)
tx = machine.I2S.instances[-1]
print("i2s tx", tx.id, tx.mode == machine.I2S.TX, tx.rate, tx.format == machine.I2S.STEREO, tx.sck.id, tx.ws.id, tx.sd.id, tx.mck.id)
print("tone bytes >=", tx.bytes_written() >= 16000 * 4 * 50 // 1000, "codec LDO", machine.Pin.levels[18], "PA", machine.Pin.levels[46])
w = i2c.writes(0x18)
print("es8311 writes", len(w), "first", w[:3], "volume reg", [v for r, v in w if r == 0x32][-1])
print("set_volume ->", sp.set_volume(100), [v for r, v in i2c.writes(0x18) if r == 0x32][-1])
samples = sp.tone_samples(440, 16000)
print("tone samples", len(samples) % (2 * (16000 // 440)) == 0, max(samples), min(samples))

# ---- WAV record / play ----------------------------------------------------------------------------
machine.I2S.rx_pattern = bytes([0x00, 0x10, 0x00, 0xF0])  # L=+4096, R=-4096
n = sp.record_wav("rec.wav", 100)
rx = machine.I2S.instances[-1]
print("record", n, rx.mode == machine.I2S.RX, rx.sd.id, rx.rate, "tx released", not tx.alive)
with open("rec.wav", "rb") as f:
    print("wav", sp.wav_info(f))
print("es7210 writes", len(i2c.writes(0x40)) > 20)
played = sp.play_wav("rec.wav")
tx2 = machine.I2S.instances[-1]
print("play", played, tx2.mode == machine.I2S.TX, tx2.format == machine.I2S.STEREO, tx2.bytes_written() == n, "rx released", not rx.alive)
try:
    with open("bad.wav", "wb") as f:
        f.write(b"RIFF\x00\x00\x00\x00WAVX")
    sp.play_wav("bad.wav")
except ValueError as e:
    print("ValueError:", e)

# ---- mic level ------------------------------------------------------------------------------------
print("mic level", sp.mic_level(), "rms 0", sp.rms_level([0, 0, 0]), "rms full", sp.rms_level([8000, -8000]))
sp.audio_off()
print("audio off", machine.Pin.levels[18], machine.Pin.levels[46])

# ---- battery / info ---------------------------------------------------------------------------------
machine.ADC.uv = 1950000
print("battery", sp.battery_voltage(), sp.battery_percent(), "charging", sp.is_charging())
machine.Pin.set_level(7, 0)
print("charging now", sp.is_charging())
import json
info = json.loads(sp.board_info())
print("board_info", info["board"], sorted(info.keys()))

# ---- fs helpers -------------------------------------------------------------------------------------
with open("a.txt", "w") as f:
    f.write("abc\n")
sp.fs_cat("a.txt")
sp.fs_rm("a.txt")
import os
print("removed", "a.txt" not in os.listdir())

# ---- board_setup -------------------------------------------------------------------------------------
import esp32
sp.board_setup()
print("board_setup: marked valid", esp32.Partition.marked_valid, "led", machine.Pin.levels[5], "log", machine.log)
machine.set_reset_cause(machine.SOFT_RESET)
sp.board_setup()
print("soft reset ->", machine.log)
# A generated program calls init_display() only; after a soft reset (the end of every upload) LVGL
# cannot be re-created (measured, TODO 50), so init_display() itself forces the hard reset.
machine.log.clear()
sp.init_display()
print("init_display on soft reset ->", machine.log)
machine.set_reset_cause(machine.HARD_RESET)
machine.log.clear()
sp.init_display()
print("init_display on hard reset ->", machine.log)

# ---- floats from block arithmetic (e.g. 90 / 2) are accepted everywhere a pixel or period is ----
lv.reset_records()
fb = framebuf.FrameBuffer(sp._canvas.buf, 466, 466, framebuf.RGB565)  # board_setup() above made a new screen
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
