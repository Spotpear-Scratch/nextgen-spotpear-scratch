# Fake of the gc9a01 C module: records panel commands instead of touching SPI.
WIDTH = 240
HEIGHT = 240
MADCTL_DEFAULT = 0x48

instances = []


class Display:
    def __init__(self, sclk=4, mosi=2, cs=5, dc=47, rst=38, freq=40000000, host=2, queue=2, x_gap=0, y_gap=0,
                 chunk=16384, madctl=MADCTL_DEFAULT, invert=True):
        self.pins = (sclk, mosi, cs, dc, rst)
        self.freq = freq
        self.x_gap = x_gap
        self.y_gap = y_gap
        self._madctl = madctl
        self._invert = invert
        self.log = []
        self.buffers = []
        instances.append(self)

    def init(self):
        self.log.append(("init", self._madctl, self._invert))

    def deinit(self):
        self.log.append(("deinit",))

    def madctl(self, v=None):
        if v is None:
            return self._madctl
        self._madctl = v
        self.log.append(("madctl", v))

    def invert(self, on):
        self._invert = bool(on)
        self.log.append(("invert", self._invert))

    def set_window(self, x0, y0, x1, y1):
        self.log.append(("set_window", x0 + self.x_gap, y0 + self.y_gap, x1 + self.x_gap, y1 + self.y_gap))

    def flush(self, x0, y0, x1, y1, buf, swap=False, wait=True):
        need = (x1 - x0 + 1) * (y1 - y0 + 1) * 2
        if len(buf) < need:
            raise ValueError("buffer too small for window")
        self.log.append(("flush", x0, y0, x1, y1, need, swap))

    def wait(self):
        pass

    def done(self):
        return True

    def sleep(self):
        self.log.append(("sleep",))

    def wake(self):
        self.log.append(("wake",))

    def alloc_buffer(self, n, internal=True):
        b = bytearray(n)
        self.buffers.append(n)
        return b

    def is_dma(self, buf):
        return True

    def size(self):
        return (WIDTH, HEIGHT)

    def write_cmd(self, cmd, data=None):
        self.log.append(("cmd", cmd, None if data is None else bytes(data)))
