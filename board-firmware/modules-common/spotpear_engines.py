# spotpear_engines: numbered bus, PWM and sound-output "engines" on a board's header pins, shared
# by both boards (docs/design-engines-and-packs.md). A program's "enable I2C #1 SDA [IO6] SCL
# [IO7]" block calls enable_i2c(1, 6, 7) once in setup; every block and pack driver that needs
# the bus then asks for i2c(1) and gets the same machine.I2C object. The number indexes a table
# per protocol, not a hardware id: the first entries map onto the hardware controllers the board
# module lists in HW, the rest are software (machine.SoftI2C / SoftSPI). A pin belongs to one
# engine at a time; a second claim raises before anything is touched. Sound outputs (the buzzer,
# the AMOLED codec, an amplifier registered by a pack) share one small interface: tone(freq, ms)
# and set_volume(percent); optionally tone_start(freq) / tone_stop() for held tones, and for
# sampled sound start(rate, channels) / write(buf) -> bytes taken / stop().
#
# Pins are GPIO numbers or silk-screen names ("IO6"); PIN_NAMES (gpio -> silk name) is the set
# of header pads a program may use. The board module fills it in through configure().

import machine
import time

# gpio -> silk name of every header pad; empty on a board without user pads.
PIN_NAMES = {}
# logical pin id (the Pins blocks' value) -> gpio, the board module's PIN_MAP.
PIN_MAP = {}
# protocol -> hardware controller ids used by #1, #2, ... in order; beyond them the protocol is
# software (I2C, SPI) or unavailable (UART, PWM has enough channels for every pad).
HW = {"i2c": (0,), "uart": (1, 0), "spi": ()}
# protocol -> {n: kwargs} instances that exist without an enable_* call (the board default bus).
DEFAULTS = {}
# name -> factory() for outputs the board has without any header pin (the AMOLED codec).
BUILTIN_OUTPUTS = {}
PWM_CHANNELS = 6
I2C_FREQ = 100000
UART_BAUD = 115200
SPI_BAUD = 1000000
PWM_FREQ = 1000
TONE_DUTY = 32768  # 50 % square wave at volume 100

NOTES = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}

_engines = {}  # (kind, n) -> object
_claims = {}  # gpio -> (kind, n, role)
_output = None  # (kind, n) of the current sound output
_volume = 100
_muted = False  # set_mute(): the output's volume is held at 0 while muted, the set volume is kept
MUTE_HOOK = None  # board hook called with the mute state (the S3 boards switch their amplifier)
_sampled_stop = None  # spotpear_sound.sound_stop once that module is imported (one voice, decision 14)


def configure(pin_names=None, hw=None, defaults=None, builtin_outputs=None, pwm_channels=None, pin_map=None,
              mute_hook=None):
    """Called once by the board module with its header pads and hardware controllers."""
    global PWM_CHANNELS, MUTE_HOOK
    if mute_hook is not None:
        MUTE_HOOK = mute_hook
    if pin_names is not None:
        PIN_NAMES.clear()
        PIN_NAMES.update(pin_names)
    if pin_map is not None:
        PIN_MAP.clear()
        PIN_MAP.update(pin_map)
    if hw is not None:
        HW.update(hw)
    if defaults is not None:
        DEFAULTS.clear()
        DEFAULTS.update(defaults)
    if builtin_outputs is not None:
        BUILTIN_OUTPUTS.clear()
        BUILTIN_OUTPUTS.update(builtin_outputs)
    if pwm_channels is not None:
        PWM_CHANNELS = pwm_channels


# ---- pins ----------------------------------------------------------------------------------------

def pin_gpio(pin):
    """GPIO number of a header pad given as a silk name ("IO6") or a logical pin id (2, the value the
    Pins blocks use); RuntimeError otherwise."""
    if isinstance(pin, str):
        name = pin.strip().upper()
        for gpio, silk in PIN_NAMES.items():
            if silk.upper() == name:
                return gpio
        try:
            pin = int(name)
        except ValueError:
            raise RuntimeError("pin %r: this board's header pins are %s" % (pin, _pad_list()))
    gpio = PIN_MAP.get(int(pin))
    if gpio is None:
        raise RuntimeError("pin %r: this board's header pins are %s" % (pin, _pad_list()))
    return gpio


def pin_name(gpio):
    """Silk name of a GPIO number ("IO6"), or "GPIO<n>" for a pad without one."""
    return PIN_NAMES.get(int(gpio), "GPIO%d" % int(gpio))


def _pad_list():
    return ", ".join("%s (%d)" % (PIN_NAMES.get(g, "GPIO%d" % g), n) for n, g in sorted(PIN_MAP.items())) or "(none)"


def _label(kind, n):
    if kind == "pdm":
        return "PDM output #%d" % n
    return "%s #%d" % (kind.upper() if kind in ("i2c", "uart", "spi", "pwm") else kind, n)


def _claim(pins, kind, n):
    """Claim (gpio, role) pairs for an engine; nothing is claimed when any pin is taken."""
    seen = {}
    for gpio, role in pins:
        if gpio in seen:
            raise RuntimeError("%s: %s is both %s and %s" % (_label(kind, n), pin_name(gpio), seen[gpio], role))
        seen[gpio] = role
        owner = _claims.get(gpio)
        if owner is not None and owner[:2] != (kind, n):
            raise RuntimeError("%s is the %s of %s" % (pin_name(gpio), owner[2], _label(owner[0], owner[1])))
    for gpio, role in pins:
        _claims[gpio] = (kind, n, role)


def _release(kind, n):
    for gpio in [g for g, o in _claims.items() if o[:2] == (kind, n)]:
        del _claims[gpio]
    obj = _engines.pop((kind, n), None)
    if obj is not None:
        deinit = getattr(obj, "deinit", None) or getattr(obj, "stop", None)
        if deinit is not None:
            try:
                deinit()
            except Exception:
                pass
    return obj


def engines():
    """[(kind, n, {role: silk name})] of every engine in existence, for tests and diagnostics."""
    out = []
    for kind, n in sorted(_engines, key=lambda k: (k[0], k[1])):
        pins = {}
        for gpio, o in _claims.items():
            if o[:2] == (kind, n):
                pins[o[2]] = pin_name(gpio)
        out.append((kind, n, pins))
    return out


def disable(kind, n=1):
    """Release an engine's pins and object (a sound output falls back to the next one)."""
    global _output
    _release(kind, n)
    if _output == (kind, n):
        _output = None


def _get(kind, n, enable_default=True):
    n = int(n)
    obj = _engines.get((kind, n))
    if obj is None and enable_default and kind in DEFAULTS and n in DEFAULTS[kind]:
        obj = globals()["enable_" + kind](n, **DEFAULTS[kind][n])
    if obj is None:
        have = sorted(k[1] for k in _engines if k[0] == kind)
        raise RuntimeError("%s is not enabled%s" % (_label(kind, n), ("; enabled: %s" % have) if have else ""))
    return obj


def _hw_id(kind, n):
    ids = HW.get(kind, ())
    return ids[n - 1] if 1 <= n <= len(ids) else None


# ---- I2C -----------------------------------------------------------------------------------------

def enable_i2c(n, sda, scl, freq=I2C_FREQ):
    """I2C #n on two header pins; #1.. are the hardware controllers, then machine.SoftI2C. freq in kHz or Hz."""
    n = int(n)
    sda, scl = pin_gpio(sda), pin_gpio(scl)
    freq = int(freq)
    if freq < 1000:
        freq *= 1000
    _release("i2c", n)
    _claim(((sda, "SDA"), (scl, "SCL")), "i2c", n)
    hw = _hw_id("i2c", n)
    if hw is None:
        bus = machine.SoftI2C(scl=machine.Pin(scl), sda=machine.Pin(sda), freq=freq)
    else:
        bus = machine.I2C(hw, scl=machine.Pin(scl), sda=machine.Pin(sda), freq=freq)
    _engines[("i2c", n)] = bus
    return bus


def i2c(n=1):
    """The machine.I2C / SoftI2C object of I2C #n (#1 on the board default pins when never enabled)."""
    return _get("i2c", n)


def i2c_scan(n=1):
    """Addresses answering on I2C #n as hex text ("0x38 0x76"), "" when none."""
    return " ".join("0x%02x" % a for a in sorted(i2c(n).scan()))


def i2c_write(n, addr, data):
    """Write bytes (hex text "0x01 ff 3", a number, or bytes) to a device; returns the byte count."""
    data = _to_bytes(data)
    i2c(n).writeto(int(addr), data)
    return len(data)


def i2c_read(n, addr, nbytes=1):
    """Read nbytes from a device as hex text ("0x58"), "" when nothing came back."""
    return _hex(i2c(n).readfrom(int(addr), int(nbytes)))


def _to_bytes(data):
    if isinstance(data, (bytes, bytearray)):
        return bytes(data)
    if isinstance(data, int):
        return bytes([data & 0xFF])
    out = bytearray()
    for token in str(data).replace(",", " ").split():
        # "0x1f" and "ff" are hex, "31" is decimal
        is_hex = token.lower().startswith("0x") or not token.isdigit()
        out.append(int(token[2:] if token.lower().startswith("0x") else token, 16 if is_hex else 10) & 0xFF)
    return bytes(out)


def _hex(data):
    return " ".join("0x%02x" % b for b in data)


# ---- UART ----------------------------------------------------------------------------------------

def enable_uart(n, tx, rx, baud=UART_BAUD):
    """UART #n on two header pins (the board's hardware UARTs in HW order)."""
    n = int(n)
    hw = _hw_id("uart", n)
    if hw is None:
        raise RuntimeError("%s: this board has %d UARTs" % (_label("uart", n), len(HW.get("uart", ()))))
    tx, rx = pin_gpio(tx), pin_gpio(rx)
    _release("uart", n)
    _claim(((tx, "TX"), (rx, "RX")), "uart", n)
    u = machine.UART(hw, baudrate=int(baud), tx=tx, rx=rx)
    _engines[("uart", n)] = u
    return u


def uart(n=1):
    return _get("uart", n)


def uart_write(n, data):
    """Write text or bytes; returns the byte count."""
    if isinstance(data, str):
        data = data.encode()
    elif not isinstance(data, (bytes, bytearray)):
        data = str(data).encode()
    return uart(n).write(data)


def uart_read(n, max_bytes=256):
    """Whatever has arrived, as text (invalid bytes replaced); "" when nothing has."""
    data = uart(n).read(int(max_bytes))
    return _decode(data)


def uart_readline(n):
    """One line without its newline, "" when no complete line has arrived."""
    u = uart(n)
    data = u.readline()
    return _decode(data).rstrip("\r\n")


def uart_any(n):
    return uart(n).any()


def _decode(data):
    if not data:
        return ""
    try:
        return data.decode()
    except UnicodeError:
        return "".join(chr(b) if b < 128 else "?" for b in data)


# ---- SPI -----------------------------------------------------------------------------------------

def enable_spi(n, sck, mosi, miso=None, baud=SPI_BAUD):
    """SPI #n on header pins; hardware controllers in HW order, then machine.SoftSPI."""
    n = int(n)
    sck, mosi = pin_gpio(sck), pin_gpio(mosi)
    miso = None if miso in (None, "", "none", "None") else pin_gpio(miso)
    pins = [(sck, "CLK"), (mosi, "MOSI")]
    if miso is not None:
        pins.append((miso, "MISO"))
    _release("spi", n)
    _claim(pins, "spi", n)
    kw = dict(baudrate=int(baud), sck=machine.Pin(sck), mosi=machine.Pin(mosi),
              miso=machine.Pin(miso) if miso is not None else None)
    hw = _hw_id("spi", n)
    if hw is not None:
        s = machine.SPI(hw, **kw)
    elif miso is None:
        s = _SoftSPIOut(kw)
    else:
        s = machine.SoftSPI(**kw)
    _engines[("spi", n)] = s
    return s


class _SoftSPIOut:
    """machine.SoftSPI with no MISO pin. SoftSPI needs one, so it reads its MOSI pin back (what it reads is what it
    wrote); each SoftSPI init() makes its MISO an input, so the MOSI pin is made an output again after it."""

    def __init__(self, kw):
        self.mosi = kw["mosi"]
        kw["miso"] = self.mosi
        self._spi = machine.SoftSPI(**kw)
        self.mosi.init(machine.Pin.OUT)

    def init(self, *args, **kw):
        self._spi.init(*args, **kw)
        self.mosi.init(machine.Pin.OUT)

    def __getattr__(self, name):
        return getattr(self._spi, name)


def spi(n=1):
    return _get("spi", n)


def spi_write(n, data):
    """Write bytes (hex text "0x01 ff", a number, or bytes); returns the byte count."""
    data = _to_bytes(data)
    spi(n).write(data)
    return len(data)


def spi_read(n, nbytes, write=0):
    """Read nbytes as hex text, clocking out `write` (0) meanwhile."""
    return _hex(spi(n).read(int(nbytes), int(write)))


# ---- PWM -----------------------------------------------------------------------------------------

def enable_pwm(n, pin, freq=PWM_FREQ):
    """PWM #n on a header pin at freq Hz, duty 0 until pwm_set."""
    n = int(n)
    if not 1 <= n <= PWM_CHANNELS:
        raise RuntimeError("%s: this board has PWM #1..#%d" % (_label("pwm", n), PWM_CHANNELS))
    gpio = pin_gpio(pin)
    _release("pwm", n)
    _claim(((gpio, "pin"),), "pwm", n)
    p = machine.PWM(machine.Pin(gpio), freq=int(freq), duty_u16=0)
    _engines[("pwm", n)] = p
    return p


def pwm(n=1):
    return _get("pwm", n)


def pwm_set(n, duty_0_1023, freq=None):
    """Duty 0..1023 (1023 = always high) and optionally a new frequency in Hz; returns the duty."""
    p = pwm(n)
    duty = max(0, min(1023, int(duty_0_1023)))
    if freq is not None:
        p.freq(int(freq))
    p.duty_u16(duty * 65535 // 1023)
    return duty


def pwm_freq(n, freq):
    """A new frequency in Hz for PWM #n (the duty is kept); returns it."""
    pwm(n).freq(int(freq))
    return int(freq)


# ---- sound outputs -------------------------------------------------------------------------------

class Buzzer:
    """A passive piezo on a header pin: square waves from machine.PWM; tones only."""

    sampled = False

    def __init__(self, gpio):
        self.gpio = gpio
        self.volume = 100
        self._pwm = None

    def tone_start(self, freq):
        freq = int(freq)
        if freq <= 0:
            self.tone_stop()
            return
        duty = TONE_DUTY * max(0, min(100, self.volume)) // 100
        if self._pwm is None:
            self._pwm = machine.PWM(machine.Pin(self.gpio), freq=freq, duty_u16=duty)
        else:
            self._pwm.freq(freq)
            self._pwm.duty_u16(duty)

    def tone_stop(self):
        if self._pwm is not None:
            self._pwm.duty_u16(0)

    def stop(self):
        self.tone_stop()

    def deinit(self):
        if self._pwm is not None:
            self._pwm.deinit()
            self._pwm = None

    def tone(self, freq, ms):
        self.tone_start(freq)
        time.sleep_ms(int(ms))
        self.tone_stop()

    def set_volume(self, percent):
        self.volume = max(0, min(100, int(percent)))


class PdmOutput:
    """One header pin through the I2S PDM transmitter (cmodules/spotpear_pdm): sampled sound and
    sine tones, one voice at a time (decisions 12-15). `clk` is a second pin for PDM-input
    amplifiers; without it the DAC line mode drives a piezo or an RC filter + amplifier."""

    sampled = True
    DEFAULT_RATE = 16000

    def __init__(self, gpio, clk=None):
        import spotpear_pdm

        self._pdm = spotpear_pdm
        self.gpio = gpio
        self.clk = clk
        self.rate = None
        self.volume = 100

    def start(self, rate, channels=1):
        """Run the transmitter at `rate` (a new rate restarts it); mono only."""
        if int(channels) != 1:
            raise RuntimeError("the PDM output plays mono sound")
        rate = int(rate)
        if self.rate != rate or not self._pdm.active():
            self._pdm.stop()
            self._pdm.start(self.gpio, rate, clk=-1 if self.clk is None else self.clk)
            self._pdm.set_volume(self.volume)
            self.rate = rate
        return self

    def write(self, buf):
        return self._pdm.write(buf)

    def on_need(self, handler):
        """The player's pump, scheduled from the DMA "sent" callback (decision 13); None clears it."""
        self._pdm.irq(handler)

    def queued(self):
        return self._pdm.queued()

    def stop(self):
        """Cut everything now: the tone, the pump and the queued samples."""
        self._pdm.tone_stop()
        self._pdm.irq(None)
        self._pdm.stop()
        self.rate = None

    def tone_start(self, freq):
        freq = int(freq)
        if freq <= 0:
            self.tone_stop()
            return
        self.start(self.rate or self.DEFAULT_RATE)
        self._pdm.tone_start(freq)

    def tone_stop(self):
        if self._pdm.active():
            self._pdm.tone_stop()

    def tone(self, freq, ms):
        self.tone_start(freq)
        time.sleep_ms(int(ms))
        self.tone_stop()

    def set_volume(self, percent):
        self.volume = max(0, min(100, int(percent)))
        self._pdm.set_volume(self.volume)

    def deinit(self):
        self.stop()


def enable_pdm(n, pin, clk=None):
    """PDM output #n on a header pin (DATA), optionally with a clock pin (CLK) for PDM-input
    amplifiers; becomes the sound output when there is none. One per I2S controller (HW["pdm"])."""
    n = int(n)
    hw = _hw_id("pdm", n)
    if hw is None:
        count = len(HW.get("pdm", ()))
        raise RuntimeError("%s: this board has %s" % (_label("pdm", n), ("PDM output #1..#%d" % count) if count else "no PDM output"))
    gpio = pin_gpio(pin)
    clk = None if clk in (None, "", "none", "None") else pin_gpio(clk)
    pins = [(gpio, "DATA")]
    if clk is not None:
        pins.append((clk, "CLK"))
    _release("pdm", n)
    _claim(pins, "pdm", n)
    out = PdmOutput(gpio, clk)
    register_sound_output("pdm", n, out)
    return out


def enable_buzzer(n, pin):
    """Buzzer #n on a header pin; becomes the sound output when there is none."""
    n = int(n)
    gpio = pin_gpio(pin)
    _release("buzzer", n)
    _claim(((gpio, "pin"),), "buzzer", n)
    b = Buzzer(gpio)
    register_sound_output("buzzer", n, b)
    return b


def register_sound_output(kind, n, backend):
    """A pack's output object (tone / set_volume / start / write / stop); selected when nothing else is."""
    global _output
    n = int(n)
    _engines[(kind, n)] = backend
    if _output is None:
        _output = (kind, n)
    _apply_volume(backend)
    return backend


def set_sound_output(kind, n=1):
    """Route the Sound blocks to an output: a buzzer, a pack's engine, or a built-in one ("buzzer:2" works too)."""
    global _output
    if isinstance(kind, str) and ":" in kind:
        kind, n = kind.split(":", 1)
    n = int(n)
    if (kind, n) not in _engines:
        factory = BUILTIN_OUTPUTS.get(kind)
        if factory is None or n != 1:
            raise RuntimeError("%s is not a sound output; enabled: %s"
                               % (_label(kind, n), [_label(k, i) for (k, i), o in _engines.items() if hasattr(o, "tone")]))
        _engines[(kind, n)] = factory()
    _output = (kind, n)
    _apply_volume(_engines[_output])


def sound_output():
    """The current output object, or None: the selected one, else the first registered, else a built-in."""
    global _output
    if _output is not None and _output in _engines:
        return _engines[_output]
    _output = None
    for key in sorted(_engines, key=lambda k: (k[0], k[1])):
        if hasattr(_engines[key], "tone"):
            _output = key
            return _engines[key]
    for kind in sorted(BUILTIN_OUTPUTS):
        set_sound_output(kind, 1)
        return _engines[_output]
    return None


def sampled_output():
    """The output for sounds: the current one when it plays samples, else the first registered
    sampled output (a PDM output next to a buzzer needs no routing block); None when there is none."""
    out = sound_output()
    if out is not None and getattr(out, "sampled", False):
        return out
    for key in sorted(_engines, key=lambda k: (k[0], k[1])):
        if getattr(_engines[key], "sampled", False):
            return _engines[key]
    return None


def sound_output_name():
    out = sound_output()
    return _label(_output[0], _output[1]) if out is not None else ""


def _require_output():
    out = sound_output()
    if out is None:
        raise RuntimeError("no sound output: add a buzzer or a sound engine block")
    return out


def _apply_volume(backend):
    if hasattr(backend, "set_volume"):
        backend.set_volume(volume())


def set_volume(percent):
    """Volume 0..100 for every output (applied to the current one now)."""
    global _volume
    _volume = max(0, min(100, int(percent)))
    out = sound_output()
    if out is not None:
        _apply_volume(out)
    return _volume


def volume():
    """The volume in effect: the set volume, or 0 while muted (the sampled outputs use it as their gain)."""
    return 0 if _muted else _volume


def set_mute(on=True):
    """Mute (True) or unmute (False) the sound output (docs/design-lcd-128-box.md decision 10): the
    current output gets volume 0 while muted and the set volume back afterwards; the board's amplifier
    hook, when configured, follows so a muted speaker is really silent."""
    global _muted
    _muted = bool(on)
    out = sound_output()
    if out is not None:
        _apply_volume(out)
    if MUTE_HOOK is not None:
        MUTE_HOOK(_muted)
    return _muted


def muted():
    return _muted


def _stop_sampled():
    """One voice per board (decision 14): a tone takes the output from a playing sound."""
    if _sampled_stop is not None:
        _sampled_stop()


def play_tone(freq, ms):
    """A tone of freq Hz for ms milliseconds on the sound output (blocking)."""
    out = _require_output()
    _stop_sampled()
    out.tone(int(freq), int(ms))


def play_note(note, ms):
    """A note by name (C4, F#5, Bb3, R for a rest) for ms milliseconds."""
    freq = note_frequency(note)
    if freq <= 0:
        time.sleep_ms(int(ms))
        return
    play_tone(freq, ms)


def tone_start(freq):
    """Start a tone and return; tone_stop() ends it. Outputs without tone_start() play 10 s."""
    out = _require_output()
    _stop_sampled()
    if hasattr(out, "tone_start"):
        out.tone_start(int(freq))
    else:
        out.tone(int(freq), 10000)


def tone_stop():
    out = sound_output()
    if out is None:
        return
    if hasattr(out, "tone_stop"):
        out.tone_stop()
    elif hasattr(out, "stop"):
        out.stop()


def stop_all_sounds():
    """Stop the current output (tones and sampled playback)."""
    _stop_sampled()
    tone_stop()


def note_frequency(note):
    """Frequency in Hz of a note name like C4, F#5, Bb3 (A4 = 440 Hz); 0 for a rest ('R' or '-')."""
    note = str(note).strip().upper()
    if note in ("", "R", "-", "REST"):
        return 0
    try:
        return int(float(note))  # a plain number is already a frequency
    except ValueError:
        pass
    name = note[0]
    rest = note[1:]
    if rest.startswith("#"):
        name += "#"
        rest = rest[1:]
    elif rest.startswith("B") and len(rest) > 1 and rest[1:].lstrip("-").isdigit():
        # a flat: one semitone down, spelled as the sharp of the note below
        idx = (NOTES[name] - 1) % 12
        name = [k for k, v in NOTES.items() if v == idx][0]
        rest = rest[1:]
    if name not in NOTES:
        raise RuntimeError("note %r: use C4, F#5, Bb3 or R" % note)
    octave = int(rest) if rest else 4
    semitone = NOTES[name] + (octave - 4) * 12 - 9
    return int(round(440.0 * (2 ** (semitone / 12.0))))
