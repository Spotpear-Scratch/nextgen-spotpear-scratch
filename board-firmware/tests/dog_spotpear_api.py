# board: SPOTPEARS3AIDOG
# The dog's spotpear.py: the display through LVGL and the OLED, the show-image grid on a 64-pixel-high screen, the
# battery on IO2 (x2), the NS4168 on I2S (no MCLK, mono, the volume as the samples' amplitude), no pads.
import machine
import lvgl as lv
import spotpear as sp
import spotpear_engines

print(sp.BOARD, sp.API_VERSION, sp.SCREEN_WIDTH, sp.SCREEN_HEIGHT, "require 1.10", sp.require_api("1.10"))
sp.init_display()
d = sp._display
print("display", d.width, d.height, "i2c(1) is the OLED's bus", sp.i2c(1) is d.panel.i2c)
print("canvas", sp._canvas.width, sp._canvas.height, len(sp._canvas.buf))

# the show-image block's 16x16 heart at the legacy 128x128: a 64x64 square centred, 4-pixel cells, no border
print("grid area", sp._grid_area(128, 128), sp.grid_geometry(16, 2, 128, 128), sp._grid_area(32, 32))
grid = [[1] * 16 for _ in range(16)]
sp.draw_grid(grid, 2, 0xFFFFFF, 128, 128)
fb = sp._canvas.fb
print("grid pixels", fb.pixel(32, 0) != 0, fb.pixel(31, 0) != 0, fb.pixel(95, 63) != 0, fb.pixel(96, 0) != 0)

print("brightness", sp.set_brightness(40))

machine.ADC.values = {2: 39718}  # 2.0 V at the pin -> 4.0 V battery
print("battery", sp.battery_voltage(), sp.battery_percent(), sp.is_charging(), machine.ADC.instances[-1].pin)

for f in (lambda: sp.set_pin(1, 1), lambda: sp.read_analog(1), lambda: sp.pin_touched(1)):
    try:
        f()
    except RuntimeError as e:
        print("RuntimeError", e)

print("sound output", spotpear_engines.sound_output_name())
sp.set_volume(50)
sp.play_tone(1000, 100)
i2s = machine.I2S.instances[-1]
print("i2s", i2s.id, i2s.sck, i2s.ws, i2s.sd, "mck", i2s.mck, "mono", i2s.format == machine.I2S.MONO, i2s.rate)
peak = max(abs(v) for v in sp.tone_samples(1000, 16000, sp._tone_amplitude()))
print("tone at 50 %: peak", peak, "frames written >= 100 ms", sum(len(b) for b in i2s.written) // 2 >= 1600)
sp.set_speaker_mute(1)
print("muted amplitude", sp._tone_amplitude())
sp.set_speaker_mute(0)
sp.tone_start(440)
t = machine.Timer.instances[-1]
print("tone_start feed timer", t.period, "primed", len(machine.I2S.instances[-1].written) >= 2)
sp.tone_stop()
print("tone_stop released", not machine.I2S.instances[-1].alive)
sp.audio_off()
print("functions", all(hasattr(sp, n) for n in ("set_leg", "move_leg", "leg_angle", "dog_pose", "dog_walk",
                                                 "dog_wave", "relax_legs", "set_leg_trim", "sound_play")),
      "none of", [n for n in ("touch_get", "mic_level", "record_wav", "set_led", "codec_volume") if hasattr(sp, n)])
