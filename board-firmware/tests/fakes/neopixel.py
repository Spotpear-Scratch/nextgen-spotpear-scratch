# Fake of micropython-lib's neopixel: records the colours written to the strip.
class NeoPixel:
    instances = []

    def __init__(self, pin, n, bpp=3, timing=1):
        self.pin = pin
        self.n = n
        self.bpp = bpp
        self.buf = [(0,) * bpp] * n
        self.writes = []
        NeoPixel.instances.append(self)

    def __setitem__(self, i, v):
        self.buf[i] = tuple(v)

    def __getitem__(self, i):
        return self.buf[i]

    def __len__(self):
        return self.n

    def fill(self, v):
        self.buf = [tuple(v)] * self.n

    def write(self):
        self.writes.append(list(self.buf))
