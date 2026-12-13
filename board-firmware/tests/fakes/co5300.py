# Fake of the co5300 C module: records panel commands instead of touching SPI.
WIDTH = 466
HEIGHT = 466
X_GAP = 8
Y_GAP = 0

instances = []


class Display:
    def __init__(self, sclk=14, d0=9, d1=10, d2=11, d3=12, cs=15, rst=13, te=8, freq=40000000, host=2,
                 queue=2, x_gap=X_GAP, y_gap=Y_GAP, chunk=16384):
        self.pins = (sclk, d0, d1, d2, d3, cs, rst, te)
        self.freq = freq
        self.x_gap = x_gap
        self.y_gap = y_gap
        self.log = []
        self._brightness = 255
        self.buffers = []
        instances.append(self)

    def init(self):
        self.log.append(("init",))

    def deinit(self):
        self.log.append(("deinit",))

    def brightness(self, v=None):
        if v is None:
            return self._brightness
        if not 0 <= v <= 255:
            raise ValueError("brightness must be 0..255")
        self._brightness = v
        self.log.append(("brightness", v))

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

    def read_cmd(self, cmd, n, sio=True):
        self.log.append(("read", cmd, n, sio))
        return bytes(n)

    def write_cmd(self, cmd, data=None):
        self.log.append(("cmd", cmd, None if data is None else bytes(data)))
