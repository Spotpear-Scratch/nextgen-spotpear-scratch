# board: SPOTPEARC3
# The PDM sound output (decisions 12-17): enable_pdm claims DATA (and CLK), registers "PDM output
# #1", plays sine tones through the C module and streams IMA ADPCM / PCM WAV files from
# assets/sounds through the DMA ring, pumped from the "sent" callback; one voice per board.
import math
import os
import struct
import time

import spotpear as sp
import spotpear_adpcm
import spotpear_engines
import spotpear_pdm
import spotpear_sound

spotpear_sound.SOUND_DIR = "assets/sounds"
for d in ("assets", "assets/sounds", "assets/sounds/Sprite1"):
    try:
        os.mkdir(d)
    except OSError:
        pass

# ---- the decoder against the reference encoder ----------------------------------------------------
ramp = [int(10000 * math.sin(2 * math.pi * 200 * i / 16000)) for i in range(1010)]
block, index = spotpear_adpcm.encode_block(ramp[:505])
print("block", len(block), "index", index, "samples/block", spotpear_adpcm.samples_per_block(256))
pcm = bytearray(1010)
n = spotpear_adpcm.decode_block(block, pcm, 100)
decoded = struct.unpack("<%dh" % n, pcm)
err = max(abs(a - b) for a, b in zip(decoded[100:], ramp[100:505]))  # after the encoder has slewed in
print("decoded", n, "first", decoded[0], "max error once locked under 400", err < 400)
n = spotpear_adpcm.decode_block(block, pcm, 50)
half = struct.unpack("<%dh" % n, pcm)
print("gain 50", half[0], decoded[0] // 2, all(abs(h - d // 2) <= 1 for h, d in zip(half, decoded)))
try:
    spotpear_adpcm.decode_block(block, bytearray(10))
except ValueError as e:
    print("small dst ValueError:", e)
print("scale", bytes(spotpear_adpcm.scale(bytearray(struct.pack("<3h", 1000, -1000, 32767)), 50)) == struct.pack("<3h", 500, -500, 16383))

wav = spotpear_adpcm.encode_wav(ramp, 16000)
with open("assets/sounds/Sprite1/Meow.wav", "wb") as f:
    f.write(wav)
pcm_wav = b"RIFF" + struct.pack("<I", 36 + 4000) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 8000, 16000, 2, 16) \
    + b"data" + struct.pack("<I", 4000) + struct.pack("<2000h", *[(i % 200) * 100 - 10000 for i in range(2000)])
with open("assets/sounds/Pop.wav", "wb") as f:
    f.write(pcm_wav)
with open("assets/sounds/index.json", "w") as f:
    f.write('{"sounds": [{"name": "Meow!", "file": "Sprite1/Meow.wav", "hash": "00000000"}, {"name": "Pop", "file": "Pop.wav", "hash": "0"}]}')
print("safe_name", spotpear_sound.safe_name("Meow!"), spotpear_sound.safe_name("c\u00e9line/2"), spotpear_sound.safe_name(""), len(spotpear_sound.safe_name("x" * 40)))
print("sound_path", spotpear_sound.sound_path("Meow!"), spotpear_sound.sound_path("Pop"), spotpear_sound.sound_path("Sprite1/Meow"),
      spotpear_sound.sound_path("Unknown name"), spotpear_sound.sound_path("raw.wav"))
f, fmt, rate, block_align, end = spotpear_sound.wav_open("assets/sounds/Sprite1/Meow.wav")
print("wav_open adpcm", hex(fmt), rate, block_align, end - f.tell(), "blocks", (end - f.tell()) // block_align)
f.close()
f, fmt, rate, block_align, end = spotpear_sound.wav_open("assets/sounds/Pop.wav")
print("wav_open pcm", fmt, rate, block_align, end - f.tell())
f.close()

# ---- enable_pdm: claims, registration, refusals -----------------------------------------------
try:
    sp.sound_play("Sprite1/Meow")
except RuntimeError as e:
    print("no output RuntimeError:", e)
time.on_sleep.append(lambda ms: spotpear_pdm.drain())  # the DMA keeps draining while a program sleeps
sp.enable_buzzer(1, "IO6")
try:
    sp.sound_play("Sprite1/Meow")
except RuntimeError as e:
    print("buzzer only RuntimeError:", e)
try:
    sp.enable_pdm(2, "IO1")
except RuntimeError as e:
    print("pdm #2 RuntimeError:", e)
try:
    sp.enable_pdm(1, "IO6")
except RuntimeError as e:
    print("pdm on the buzzer pin RuntimeError:", e)
out = sp.enable_pdm(1, "IO1")
print("pdm", type(out).__name__, out.gpio, out.clk, "sampled", out.sampled, "output", sp.sound_output_name(), sp.engines())
print("not started yet", spotpear_pdm.active(), spotpear_pdm.log)

# ---- tones through the C generator --------------------------------------------------------------
sp.set_sound_output("pdm", 1)
spotpear_pdm._reset_log()
sp.set_volume(60)
sp.play_tone(440, 5)
print("tone", spotpear_pdm.log, "rate", out.rate, "volume", spotpear_pdm.state["volume"])
spotpear_pdm._reset_log()
sp.play_note("C4", 5)
sp.tone_start(880)
sp.tone_stop()
print("note + held", spotpear_pdm.log, "still active", spotpear_pdm.active())

# ---- a sound: pumped from the callback, decoded in blocks, one voice --------------------------------
spotpear_pdm._reset_log()
sp.set_volume(100)
sp.sound_play("Sprite1/Meow")
print("play", spotpear_pdm.log, "handler", spotpear_pdm.state["handler"] is not None, "rate", out.rate,
      "queued", spotpear_pdm.queued(), "playing", sp.sound_playing())
spotpear_pdm.drain_all()
print("drained", len(spotpear_pdm.written), "playing", sp.sound_playing(), "handler kept", spotpear_pdm.state["handler"] is not None)
expect = bytearray()
data = wav[wav.index(b"data") + 8:]
for i in range(0, len(data), 256):
    buf = bytearray(1010)
    spotpear_adpcm.decode_block(data[i:i + 256], buf)
    expect += buf
print("stream matches the decoder", bytes(spotpear_pdm.written) == bytes(expect), len(expect))

# wait=True drains through the wait loop when nothing fires the callback
spotpear_pdm._reset_log()
sp.sound_play("Pop", True)
print("pcm wait", spotpear_pdm.log[:2], "written", len(spotpear_pdm.written), "playing", sp.sound_playing())
print("pcm bytes", bytes(spotpear_pdm.written[:8]) == pcm_wav[44:52])

# volume scales PCM too
sp.set_volume(50)
spotpear_pdm._reset_log()
sp.sound_play("Pop", True)
print("pcm at 50", struct.unpack("<4h", bytes(spotpear_pdm.written[:8])), struct.unpack("<4h", pcm_wav[44:52]))
sp.set_volume(100)

# a tone takes the voice from a sound; a new sound replaces the old
spotpear_pdm._reset_log()
sp.sound_play("Sprite1/Meow")
sp.play_tone(220, 5)
print("tone over sound: stopped first", spotpear_pdm.log[:2], "playing", sp.sound_playing())
sp.sound_play("Sprite1/Meow")
sp.sound_play("Pop")
print("replaced", out.rate, "playing", sp.sound_playing())
sp.stop_all_sounds()
print("stop all", sp.sound_playing(), spotpear_pdm.active(), spotpear_pdm.state["handler"])

# a sound that is not on the board says so by name
try:
    sp.sound_play("Nope")
except RuntimeError as e:
    print("missing:", e)

# ---- CLK pin, disable ----------------------------------------------------------------------------
sp.disable("pdm", 1)
out2 = sp.enable_pdm(1, "IO1", "IO7")
sp.set_sound_output("pdm:1")
spotpear_pdm._reset_log()
print("with clk", out2.clk, sp.engines())
sp.play_tone(300, 1)
print("clk passed", spotpear_pdm.log)
sp.disable("pdm", 1)
print("disabled", spotpear_pdm.active(), sp.sound_output_name(), sp.engines())
