# board: SPOTPEARS3LCD128BOX
# spotpear_sound._pump() is not re-entrant: the 20 ms timer that feeds an output without on_need (the codec)
# runs between two bytecodes of the main thread's pump; when the nested call drains and closes a short file
# the outer one must not ask for the handle again (KeyError: f on the 1.28 BOX playing "Meow", session 14).
import os
import struct
import machine
import spotpear as sp
import spotpear_engines
import spotpear_sound

spotpear_sound.SOUND_DIR = "assets/sounds"
for d in ("assets", "assets/sounds"):
    try:
        os.mkdir(d)
    except OSError:
        pass
pcm = struct.pack("<%dh" % 3000, *([1000, -1000] * 1500))
wav = b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 16000, 32000, 2, 16) \
    + b"data" + struct.pack("<I", len(pcm)) + pcm
with open("assets/sounds/Meow.wav", "wb") as f:
    f.write(wav)
with open("assets/sounds/index.json", "w") as f:
    f.write('{"sounds": [{"name": "Meow", "file": "Meow.wav", "hash": "0"}]}')

out = spotpear_engines.sampled_output()
print("output", type(out).__name__, "has on_need", hasattr(out, "on_need"))
_write = out.write
nested = []


def racing_write(buf):
    # the timer fires in the middle of the outer pump: with the guard the nested call returns at once
    nested.append(spotpear_sound._pumping)
    spotpear_sound._pump()
    return _write(buf)


out.write = racing_write
sp.sound_play("Meow", True)
st = spotpear_sound._cur
print("played without error: done", st["done"], "file closed", "f" not in st, "nested calls saw the guard", all(nested), len(nested) > 0)
print("read_chunk on a closed state", spotpear_sound._read_chunk({"end": 10}), "pumping flag reset", spotpear_sound._pumping)
print("i2s written bytes", machine.I2S.instances[-1].bytes_written(), "== pcm", machine.I2S.instances[-1].bytes_written() == len(pcm))
