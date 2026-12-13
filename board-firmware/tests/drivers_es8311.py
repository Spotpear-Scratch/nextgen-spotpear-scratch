# ES8311 register sequence (open / set_fs / start), volume mapping and mute.
import machine
import es8311

pa = []
i2c = machine.I2C()
codec = es8311.ES8311(i2c, pa=lambda on: pa.append(on))
codec.init(16000, 16, volume=60)
seq = i2c.writes(0x18)
print("writes", len(seq), "pa", pa)
print("open+set_fs+start @16k:")
for reg, val in seq:
    print("  %02x=%02x" % (reg, val))
print("chip id regs", codec.chip_id(), "rate", codec.rate, "bits", codec.bits)

# 44.1 kHz differs only in the DAC oversampling (reg 0x04) and the clock mult table entry
i2c.log.clear()
codec.set_fs(44100, 16)
clk = [(r, v) for r, v in i2c.writes(0x18) if r in (0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08)]
print("set_fs 44100 clocks", ["%02x=%02x" % rv for rv in clk])
try:
    codec.set_fs(96000)
except ValueError as e:
    print("ValueError:", e)

# volume: esp_codec_dev curve (0..100 -> -50..0 dB) minus 6 dB hardware gain, 2 steps/dB
print("volume regs", [(p, es8311.volume_reg(p)) for p in (0, 1, 25, 50, 75, 100)])
print("volume regs no hw gain", [(p, es8311.volume_reg(p, 0)) for p in (0, 50, 100)])
print("db->reg", es8311.volume_db_to_reg(-95.5), es8311.volume_db_to_reg(0), es8311.volume_db_to_reg(32), es8311.volume_db_to_reg(-6))
i2c.log.clear()
print("set_volume", codec.set_volume(100), codec.set_volume(150), codec.set_volume(-3), i2c.writes(0x18))

# mute keeps the other bits of 0x31 and clears cleanly
i2c.log.clear()
i2c.regs[0x18][0x31] = 0x05
codec.mute(True)
codec.mute(False)
print("mute", i2c.writes(0x18), codec.muted)
print("mic gain", codec.set_mic_gain(20), i2c.writes(0x18)[-1])

# suspend sequence
i2c.log.clear()
pa.clear()
codec.suspend()
print("suspend", ["%02x=%02x" % rv for rv in i2c.writes(0x18)], "pa", pa, "running", codec.running)
