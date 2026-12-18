# Fake `machine` for the host test set: records every hardware access and lets tests script
# inputs. Only the subset the board modules use is implemented.
import sys

PWRON_RESET = 1
HARD_RESET = 2
WDT_RESET = 3
DEEPSLEEP_RESET = 4
SOFT_RESET = 5

_reset_cause = PWRON_RESET
log = []  # ("reset",) ("soft_reset",) ("lightsleep", ms) ...


def set_reset_cause(v):
    global _reset_cause
    _reset_cause = v


def reset_cause():
    return _reset_cause


def reset():
    log.append(("reset",))


def soft_reset():
    log.append(("soft_reset",))


def lightsleep(ms=None):
    log.append(("lightsleep", ms))


def deepsleep(ms=None):
    log.append(("deepsleep", ms))


def unique_id():
    return b"\x01\x02\x03\x04\x05\x06"


def idle():
    pass


class Pin:
    IN = 1
    OUT = 3
    OPEN_DRAIN = 7
    PULL_UP = 2
    PULL_DOWN = 1
    IRQ_RISING = 1
    IRQ_FALLING = 2

    levels = {}  # pin id -> level shared by every Pin instance of that id
    created = []  # (id, mode, pull)
    handlers = {}  # id -> (trigger, handler)

    def __init__(self, id, mode=-1, pull=-1, value=None):
        self.id = id
        self.mode = mode
        self.pull = pull
        Pin.created.append((id, mode, pull))
        if value is not None:
            Pin.levels[id] = 1 if value else 0
        elif id not in Pin.levels:
            # inputs with a pull-up read high, everything else low
            Pin.levels[id] = 1 if pull == Pin.PULL_UP else 0
        self._trigger = None

    def init(self, mode=-1, pull=-1, value=None):
        self.mode = mode
        self.pull = pull
        if value is not None:
            Pin.levels[self.id] = 1 if value else 0

    def value(self, v=None):
        if v is None:
            return Pin.levels[self.id]
        Pin.levels[self.id] = 1 if v else 0

    __call__ = value

    def on(self):
        Pin.levels[self.id] = 1

    def off(self):
        Pin.levels[self.id] = 0

    def irq(self, handler=None, trigger=3, *a, **k):
        if handler is None:
            Pin.handlers.pop(self.id, None)
        else:
            Pin.handlers[self.id] = (trigger, handler)
        return self

    # test helpers
    @staticmethod
    def set_level(id, level):
        Pin.levels[id] = 1 if level else 0

    @staticmethod
    def trigger(id):
        """Call the IRQ handler registered on a pin with a Pin object for it."""
        trig, handler = Pin.handlers[id]
        handler(Pin(id))

    def __eq__(self, other):
        return isinstance(other, Pin) and other.id == self.id

    def __hash__(self):
        return self.id

    def __repr__(self):
        return "Pin(%d)" % self.id


class I2C:
    """Register-map I2C: writes land in regs[addr][reg], reads come from `script` first."""

    instances = []
    # bus id -> {"regs": {addr: {reg: value}}, "script": {(addr, reg): bytes}, "error": Exception}
    # applied by the constructor, so code that creates its own bus (spotpear_board.probe) can be
    # scripted before the call.
    presets = {}

    def __init__(self, id=0, scl=None, sda=None, freq=400000):
        self.id = id
        self.scl = scl
        self.sda = sda
        self.freq = freq
        self.regs = {}
        self.script = {}  # (addr, reg) -> bytes returned by reads
        self.log = []  # ("w", addr, reg, bytes) / ("r", addr, reg, n)
        I2C.instances.append(self)
        preset = I2C.presets.get(id)
        if preset:
            if preset.get("error") is not None:
                raise preset["error"]
            for addr, regs in preset.get("regs", {}).items():
                self.regs[addr] = dict(regs)
            self.script.update(preset.get("script", {}))

    def _dev(self, addr):
        if addr not in self.regs:
            self.regs[addr] = {}
        return self.regs[addr]

    def scan(self):
        return sorted(self.regs.keys())

    def writeto_mem(self, addr, reg, buf, addrsize=8):
        d = self._dev(addr)
        for i, b in enumerate(bytes(buf)):
            d[reg + i] = b
        self.log.append(("w", addr, reg, bytes(buf)))

    def readfrom_mem(self, addr, reg, n, addrsize=8):
        self.log.append(("r", addr, reg, n))
        s = self.script.get((addr, reg))
        if s is not None:
            if isinstance(s, Exception):
                raise s
            return bytes(s[:n]) + bytes(n - len(s[:n]))
        if addr not in self.regs:
            raise OSError(19, "ENODEV")
        d = self._dev(addr)
        return bytes(d.get(reg + i, 0) for i in range(n))

    def readfrom_mem_into(self, addr, reg, buf, addrsize=8):
        data = self.readfrom_mem(addr, reg, len(buf))
        buf[:] = data
        return len(buf)

    def writeto(self, addr, buf):
        self.log.append(("wt", addr, bytes(buf)))

    def readfrom(self, addr, n):
        self.log.append(("rf", addr, n))
        return bytes(n)

    # test helpers
    def writes(self, addr):
        """[(reg, value)] of single-byte writes to a device, in order."""
        return [(reg, b[0]) for op, a, reg, b in
                ((e[0], e[1], e[2], e[3]) for e in self.log if e[0] == "w") if a == addr and len(b) == 1]


class SoftI2C(I2C):
    """Bit-banged bus on any pins; presets are keyed by id "soft"."""

    def __init__(self, scl=None, sda=None, freq=400000):
        I2C.__init__(self, "soft", scl, sda, freq)


class SPI:
    instances = []

    def __init__(self, id, baudrate=1000000, polarity=0, phase=0, bits=8, firstbit=0, sck=None, mosi=None, miso=None):
        self.id = id
        self.baudrate = baudrate
        # Which pins the bus claims: a bus that grabs a default MISO steals the display's chip select.
        self.sck, self.mosi, self.miso = sck, mosi, miso
        self.written = []
        self.alive = True
        SPI.instances.append(self)

    def init(self, **kw):
        pass

    def write(self, buf):
        self.written.append(bytes(buf))

    def read(self, n, write=0):
        return bytes(n)

    def deinit(self):
        self.alive = False


class SoftSPI(SPI):
    """Bit-banged SPI on any pins; id "soft". As MicroPython's, it needs three pins (None is no pin), and each init()
    makes SCK and MOSI outputs and MISO an input."""

    def __init__(self, baudrate=500000, polarity=0, phase=0, bits=8, firstbit=0, sck=None, mosi=None, miso=None):
        if not all(isinstance(p, Pin) for p in (sck, mosi, miso)):
            raise ValueError("invalid pin")
        SPI.__init__(self, "soft", baudrate, polarity, phase, bits, firstbit, sck, mosi, miso)
        self._pins()

    def init(self, **kw):
        self._pins()

    def _pins(self):
        self.sck.init(Pin.OUT)
        self.mosi.init(Pin.OUT)
        self.miso.init(Pin.IN)


class PWM:
    """LEDC-style PWM: records freq / duty_u16 / deinit per instance."""

    instances = []

    def __init__(self, pin, freq=5000, duty_u16=None, duty=None):
        self.pin = pin
        self._freq = freq
        self.duty = 0
        self.alive = True
        self.log = []
        if duty_u16 is not None:
            self.duty = duty_u16
        elif duty is not None:
            self.duty = duty << 6
        PWM.instances.append(self)

    def init(self, freq=None, duty_u16=None, duty=None):
        if freq is not None:
            self._freq = freq
        if duty_u16 is not None:
            self.duty = duty_u16
        self.alive = True

    def duty_u16(self, v=None):
        if v is None:
            return self.duty
        if not 0 <= v <= 65535:
            raise ValueError("duty_u16 must be from 0 to 65535")
        self.duty = v
        self.log.append(("duty_u16", v))

    def freq(self, f=None):
        if f is None:
            return self._freq
        self._freq = f
        self.log.append(("freq", f))

    def deinit(self):
        self.alive = False
        self.log.append(("deinit",))


class ADC:
    ATTN_0DB = 0
    ATTN_2_5DB = 1
    ATTN_6DB = 2
    ATTN_11DB = 3
    WIDTH_12BIT = 12

    uv = 1900000  # microvolts returned by read_uv() when the pin has no entry in `values`
    values = {}  # pin id -> raw 16-bit reading (read_u16)
    instances = []

    def __init__(self, pin, atten=None):
        self.pin = pin
        self.atten = atten
        ADC.instances.append(self)

    def _id(self):
        return getattr(self.pin, "id", self.pin)

    def read_uv(self):
        if self._id() in ADC.values:
            return int(ADC.values[self._id()] * 3300000 / 65535)
        return ADC.uv

    def read_u16(self):
        if self._id() in ADC.values:
            return ADC.values[self._id()]
        return int(ADC.uv / 3300000 * 65535)

    def read(self):
        return self.read_u16() >> 4


class TouchPad:
    """ESP32-S3 style touch pad: read() grows when the pad is touched."""

    values = {}  # pin id -> raw reading
    instances = []
    # The S3 measured on the BOX (2026-12-19): a channel's first reads can return a stale value (60074 where the
    # pad reads 13920) until its first measurement is done. With `warmup` set, a new channel reads `warmup` until
    # the program sleeps (time.sleep_ms).
    warmup = None
    _ready = {}

    def __init__(self, pin):
        self.pin = pin
        TouchPad.instances.append(self)
        if TouchPad.warmup is not None and pin.id not in TouchPad._ready:
            TouchPad._ready[pin.id] = False
            import time

            def settle(ms, pid=pin.id):
                TouchPad._ready[pid] = True
            time.on_sleep.append(settle)

    def read(self):
        if TouchPad.warmup is not None and not TouchPad._ready.get(self.pin.id, True):
            return TouchPad.warmup
        return TouchPad.values.get(self.pin.id, 20000)

    def config(self, value):
        self.threshold = value


class SDCard:
    """machine.SDCard stand-in: present == False raises like an empty slot."""

    present = False
    instances = []
    # The keywords the firmware's SDCard takes: MicroPython 1.24.1's plus cmd= / data= (patch 0006, SD mode pins
    # through the S3's GPIO matrix). Any other raises as the firmware does: the BOX's boot once passed d0= and,
    # swallowing the TypeError, never mounted a card (bench 2026-12-13).
    ALLOWED = ("slot", "width", "cd", "wp", "miso", "mosi", "sck", "cs", "freq", "cmd", "data")
    error = None  # an exception the next card raises (a card that fails in an unexpected way)

    def __init__(self, **kw):
        if any(k not in SDCard.ALLOWED for k in kw):
            raise TypeError("extra keyword arguments given")
        self.kw = kw
        SDCard.instances.append(self)
        if SDCard.error is not None:
            raise SDCard.error
        if not SDCard.present:
            raise OSError(19, "no SD card")

    def __repr__(self):
        return "SDCard(%s)" % ", ".join("%s=%r" % (k, self.kw[k]) for k in sorted(self.kw))

    def info(self):
        return (4 * 1024 * 1024 * 1024, 512)


class Timer:
    ONE_SHOT = 0
    PERIODIC = 1

    instances = []

    def __init__(self, id=-1):
        self.id = id
        self.mode = None
        self.period = None
        self.callback = None
        self.inits = 0
        Timer.instances.append(self)

    def init(self, mode=PERIODIC, period=-1, callback=None, freq=None):
        self.mode = mode
        self.period = period
        self.callback = callback
        self.inits += 1

    def deinit(self):
        self.callback = None

    # test helper
    def fire(self):
        if self.callback:
            self.callback(self)


class I2S:
    RX = 0
    TX = 1
    MONO = 0
    STEREO = 1

    instances = []
    rx_pattern = b"\x00\x00\x00\x00"  # bytes cycled into readinto()

    def __init__(self, id, sck=None, ws=None, sd=None, mck=None, mode=TX, bits=16, format=STEREO, rate=16000, ibuf=4096):
        self.id = id
        self.sck = sck
        self.ws = ws
        self.sd = sd
        self.mck = mck
        self.mode = mode
        self.bits = bits
        self.format = format
        self.rate = rate
        self.ibuf = ibuf
        self.written = []
        self.reads = 0
        self.alive = True
        self.handler = None  # irq(): the real write() is then non-blocking and the handler runs when a buffer is out
        I2S.instances.append(self)

    def irq(self, handler):
        self.handler = handler

    def write(self, buf):
        self.written.append(bytes(buf))
        return len(buf)

    def readinto(self, buf):
        # fill raw bytes whatever the element type of buf (bytearray, memoryview, array('h'))
        import struct
        n = len(bytes(buf))
        p = I2S.rx_pattern
        for i in range(n):
            struct.pack_into("B", buf, i, p[i % len(p)])
        self.reads += 1
        return n

    def deinit(self):
        self.alive = False

    def bytes_written(self):
        return sum(len(b) for b in self.written)


class UART:
    """Records constructor arguments and writes; read() serves the bytes queued in rx."""

    instances = []

    def __init__(self, id, baudrate=115200, tx=None, rx=None, **kw):
        self.id = id
        self.baudrate = baudrate
        self.tx, self.rx_pin = tx, rx
        self.written = []
        self.rx = b""
        self.alive = True
        UART.instances.append(self)

    def init(self, baudrate=None, tx=None, rx=None, **kw):
        if baudrate is not None:
            self.baudrate = baudrate

    def write(self, b):
        self.written.append(bytes(b))
        return len(b)

    def any(self):
        return len(self.rx)

    def read(self, n=None):
        if not self.rx:
            return None
        n = len(self.rx) if n is None else n
        out, self.rx = self.rx[:n], self.rx[n:]
        return out

    def readline(self):
        if not self.rx:
            return None
        i = self.rx.find(b"\n")
        n = len(self.rx) if i < 0 else i + 1
        return self.read(n)

    def deinit(self):
        self.alive = False


def bootloader():
    log.append(("bootloader",))
