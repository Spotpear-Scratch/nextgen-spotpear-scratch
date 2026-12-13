# board: SPOTPEARS3LCD128BOX
# record_wav records into memory and writes the file at the end (TODO 117, measured on the BOX 2026-12-13): a flash
# write of a 4 KB chunk (64 ms of sound) took 92 ms, so writing as the sound came let the input overflow and the
# recording had gaps. (The tone feed's tearing waits for the C audio feed, TODO 119.)
import machine
import spotpear as sp

events = []
class FakeFile:
    def __init__(self, path, mode):
        self.data = bytearray()
    def __enter__(self):
        return self
    def __exit__(self, *a):
        pass
    def write(self, b):
        events.append(("write", len(b), machine.I2S.instances[-1].reads))
        self.data += bytes(b)
        return len(b)
    def seek(self, *a):
        pass
files = []
def fake_open(path, mode="r"):
    f = FakeFile(path, mode)
    files.append(f)
    return f
sp.open = fake_open
n = sp.record_wav("/rec.wav", 1000)
del sp.open
rx = machine.I2S.instances[-1]
data_writes = [e for e in events if e[1] > 44]
print("record_wav: all reads before the data is written", bool(data_writes) and all(e[2] == rx.reads for e in data_writes),
      "| bytes", n == 16000 * 4, "| file = header + data", len(files[-1].data) == 44 + n)
