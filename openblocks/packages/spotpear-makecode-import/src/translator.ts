/**
 * MakeCode TypeScript -> MicroPython for the micro:bit V2, and `//%` annotations -> SpotPear blocks.
 *
 * The extension's files are parsed with the TypeScript compiler (handed in, so this module never loads it) through
 * an in-memory compiler host: nothing is read from a disk and nothing of the extension is run.
 */
import type { BoardArgument, BoardBlock, BoardMenu } from '@spotpear/boards'
import type * as TS from 'typescript'
import type { EventFunction, FlaggedItem, NativeFunction, TypeScriptModule } from './types'

/** A block before grouping: MakeCode orders blocks by weight and separates groups. */
export interface DraftBlock {
  block: BoardBlock
  group: string
  weight: number
}

export interface Translation {
  /** The namespace whose blocks became the pack. */
  namespace: string
  /** The Python module the blocks import (the driver's file name without `.py`). */
  moduleName: string
  category: { id: string; name: string; color1: string; color2: string; color3: string }
  blocks: DraftBlock[]
  /** Hats made from event functions (`irCallBack(handler)`), in the pack's `hats`. */
  hats: BoardBlock[]
  menus: Partial<Record<string, BoardMenu>>
  python: string
  /** The driver in parts, for a driver for another target (esp32.ts): its imports, helpers and the rest. */
  parts: DriverParts
  /** opcode -> the `_locales` key of its block text and how its placeholders map to argument names. */
  blockTexts: Record<string, { key: string; placeholder: Record<string, string> }>
  /** menu name -> the `_locales` key prefix of its items (`pybit.PybitWheels`) and its members. */
  menuTexts: Record<string, { prefix: string; members: string[] }>
  translated: string[]
  flagged: FlaggedItem[]
  native: NativeFunction[]
  events: EventFunction[]
  warnings: string[]
}

/** A driver before it is put together: `python` is its imports, then its helpers, then `body`. */
export interface DriverParts {
  imports: string[]
  /** The keys of the HELPERS it uses, in the order they are written. */
  helpers: string[]
  body: string[]
}

/** Raised when an extension has nothing the importer can turn into blocks. */
export class ImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImportError'
  }
}

type Attrs = Partial<Record<string, string>>

/**
 * A C++ function's name in its native module: `@spotpear/native-build`'s `snake()`, which the driver's calls must match.
 * @param s the C++ name (`readIRCode`)
 * @returns the Python name (`read_ircode`)
 */
export const nativeSnake = (s: string): string => s.replace(/(?<=[a-z0-9])([A-Z])/g, '_$1').toLowerCase()

export const snake = (s: string): string =>
  s
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()

const PY_KEYWORDS = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except',
  'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise',
  'return', 'try', 'while', 'with', 'yield', 'None', 'True', 'False',
]) // prettier-ignore
const PY_RESERVED = new Set([
  ...PY_KEYWORDS,
  // builtins and micro:bit names the generated code calls
  'str', 'int', 'float', 'len', 'abs', 'min', 'max', 'round', 'print', 'range', 'list', 'bytes', 'bytearray', 'ord',
  'chr', 'sleep', 'display', 'i2c', 'spi', 'uart', 'math', 'utime', 'machine', 'ustruct', 'music', 'random', 'id',
  'type', 'pin0', 'pin1', 'pin2', 'button_a', 'button_b', 'self', 'accelerometer', 'Image', 'sum', 'compass',
  'temperature', 'microphone', 'pin_logo', 'set_volume', 'radio', 'neopixel', 'run_every', 'any', 'callable',
  'isinstance', 'setattr', 'hasattr', 'next', 'bool', 'tuple', 'dict', 'iter',
]) // prettier-ignore
const pyName = (n: string): string => {
  const clean = n.replace(/\$/g, '_S')
  return PY_RESERVED.has(clean) ? `${clean}_` : clean
}
/**
 * An attribute name: only Python's keywords need a change (`effect.None`, `e.from`).
 * @param n - the TypeScript name
 * @returns the Python name
 */
const pyAttr = (n: string): string => (PY_KEYWORDS.has(n) ? `${n}_` : n)
const pyString = (s: string): string => JSON.stringify(s)

/** micro:bit V2 edge connector pins MicroPython names `pin0`..`pin20`. */
const MICROBIT_PINS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 19, 20]
const ANALOG_PINS = [0, 1, 2, 3, 4, 10]
/**
 * MakeCode's pin types, shown as the board's own pins (a menu filled from the board's manifest, whose values are
 * the board's pin numbers: the driver's `_pin()` turns them into pins), and the micro:bit pins a hat offers.
 */
const PIN_MENUS: Partial<Record<string, { source: string; pins: number[] }>> = {
  DigitalPin: { source: 'pins', pins: MICROBIT_PINS },
  AnalogPin: { source: 'pins:pwm', pins: MICROBIT_PINS },
  AnalogInPin: { source: 'pins:adc', pins: ANALOG_PINS },
}
const PIN = (n: string): string | null => {
  const m = /^(?:DigitalPin|AnalogPin|AnalogInPin|SerialPin|TouchPin)\.P(\d+)$/.exec(n)
  return m ? `pin${m[1]}` : null
}
const PULL: Record<string, string> = {
  'PinPullMode.PullUp': 'PULL_UP',
  'PinPullMode.PullDown': 'PULL_DOWN',
  'PinPullMode.PullNone': 'NO_PULL',
}
/** MakeCode's IconNames -> MicroPython's Image constants. */
const ICONS: Record<string, string> = {
  Heart: 'HEART', SmallHeart: 'HEART_SMALL', Yes: 'YES', No: 'NO', Happy: 'HAPPY', Sad: 'SAD', Confused: 'CONFUSED',
  Angry: 'ANGRY', Asleep: 'ASLEEP', Surprised: 'SURPRISED', Silly: 'SILLY', Fabulous: 'FABULOUS', Meh: 'MEH',
  TShirt: 'TSHIRT', Rollerskate: 'ROLLERSKATE', Duck: 'DUCK', House: 'HOUSE', Tortoise: 'TORTOISE',
  Butterfly: 'BUTTERFLY', StickFigure: 'STICKFIGURE', Ghost: 'GHOST', Sword: 'SWORD', Giraffe: 'GIRAFFE',
  Skull: 'SKULL', Umbrella: 'UMBRELLA', Snake: 'SNAKE', Rabbit: 'RABBIT', Cow: 'COW', QuarterNote: 'MUSIC_CROTCHET',
  EigthNote: 'MUSIC_QUAVER', Pitchfork: 'PITCHFORK', Target: 'TARGET', Triangle: 'TRIANGLE',
  LeftTriangle: 'TRIANGLE_LEFT', Chessboard: 'CHESSBOARD', Diamond: 'DIAMOND', SmallDiamond: 'DIAMOND_SMALL',
  Square: 'SQUARE', SmallSquare: 'SQUARE_SMALL', Scissors: 'SCISSORS',
} // prettier-ignore
/** MakeCode's `Note` enum: the frequency of each note, octaves 3 to 5 (`C` and `C4` are middle C). */
const NOTES: Partial<Record<string, number>> = (() => {
  const names = ['C', 'CSharp', 'D', 'Eb', 'E', 'F', 'FSharp', 'G', 'GSharp', 'A', 'Bb', 'B']
  const out: Record<string, number> = {}
  for (const octave of [3, 4, 5]) {
    names.forEach((n, i) => {
      const hz = Math.round(440 * 2 ** ((12 * (octave + 1) + i - 69) / 12))
      out[`${n}${octave}`] = hz
      if (octave === 4) out[n] = hz
    })
  }
  return out
})()
/** Values of runtime enums an extension uses as constants (CODAL's event ids among them). */
const RUNTIME_CONSTANTS: Partial<Record<string, number | string>> = {
  'BeatFraction.Whole': 1, 'BeatFraction.Half': 2, 'BeatFraction.Quarter': 4, 'BeatFraction.Eighth': 8,
  'BeatFraction.Sixteenth': 16, 'BeatFraction.Double': 32, 'BeatFraction.Breve': 64,
  'Delimiters.NewLine': '\n', 'Delimiters.Comma': ',', 'Delimiters.Dollar': '$', 'Delimiters.Colon': ':',
  'Delimiters.Fullstop': '.', 'Delimiters.Hash': '#', 'Delimiters.CarriageReturn': '\r', 'Delimiters.Space': ' ',
  'Delimiters.Tab': '\t', 'Delimiters.Pipe': '|', 'Delimiters.SemiColon': ';',
  'Button.A': 'A', 'Button.B': 'B', 'Button.AB': 'AB',
  'ArrowNames.North': 0, 'ArrowNames.NorthEast': 1, 'ArrowNames.East': 2, 'ArrowNames.SouthEast': 3,
  'ArrowNames.South': 4, 'ArrowNames.SouthWest': 5, 'ArrowNames.West': 6, 'ArrowNames.NorthWest': 7,
  'Gesture.Shake': 'shake', 'Gesture.LogoUp': 'up', 'Gesture.LogoDown': 'down', 'Gesture.ScreenUp': 'face up',
  'Gesture.ScreenDown': 'face down', 'Gesture.TiltLeft': 'left', 'Gesture.TiltRight': 'right',
  'Gesture.FreeFall': 'freefall', 'Gesture.ThreeG': '3g', 'Gesture.SixG': '6g', 'Gesture.EightG': '8g',
  'EventBusValue.MICROBIT_EVT_ANY': 0, 'EventBusValue.MES_EVT_ANY': 0,
  'EventBusValue.MICROBIT_PIN_EVT_RISE': 2, 'EventBusValue.MICROBIT_PIN_EVT_FALL': 3,
  'EventBusValue.MICROBIT_PIN_EVT_PULSE_HI': 4, 'EventBusValue.MICROBIT_PIN_EVT_PULSE_LO': 5,
  'EventBusValue.MICROBIT_BUTTON_EVT_DOWN': 1, 'EventBusValue.MICROBIT_BUTTON_EVT_UP': 2,
  'EventBusValue.MICROBIT_BUTTON_EVT_CLICK': 3, 'EventBusValue.MICROBIT_BUTTON_EVT_LONG_CLICK': 4,
  'EventBusValue.MICROBIT_BUTTON_EVT_HOLD': 5, 'EventBusValue.MICROBIT_BUTTON_EVT_DOUBLE_CLICK': 6,
  'EventBusSource.MICROBIT_ID_BUTTON_A': 1, 'EventBusSource.MICROBIT_ID_BUTTON_B': 2,
  'EventBusSource.MICROBIT_ID_BUTTON_AB': 3,
  'PinEventType.Edge': 1, 'PinEventType.Pulse': 2, 'PinEventType.Touch': 3, 'PinEventType.None': 0,
  'NeoPixelMode.RGB': 1, 'NeoPixelMode.RGBW': 2, 'NeoPixelMode.RGB_RGB': 3,
  'NeoPixelColors.Red': 0xff0000, 'NeoPixelColors.Orange': 0xffa500, 'NeoPixelColors.Yellow': 0xffff00,
  'NeoPixelColors.Green': 0x00ff00, 'NeoPixelColors.Blue': 0x0000ff, 'NeoPixelColors.Indigo': 0x4b0082,
  'NeoPixelColors.Violet': 0x8a2be2, 'NeoPixelColors.Purple': 0xff00ff, 'NeoPixelColors.White': 0xffffff,
  'NeoPixelColors.Black': 0,
} // prettier-ignore
const NUMBER_FORMAT: Record<string, string> = {
  Int8LE: '<b', UInt8LE: '<B', Int16LE: '<h', UInt16LE: '<H', Int32LE: '<i', UInt32LE: '<I', Float32LE: '<f',
  Float64LE: '<d', Int8BE: '>b', UInt8BE: '>B', Int16BE: '>h', UInt16BE: '>H', Int32BE: '>i', UInt32BE: '>I',
  Float32BE: '>f', Float64BE: '>d',
} // prettier-ignore
/** Calls whose function argument runs in the background: it is translated as a generator (HELPERS._tasks). */
const BACKGROUND_CALLS = new Set([
  'control.inBackground',
  'control.runInBackground',
  'control.runInParallel',
  'basic.forever',
  'loops.everyInterval',
])
/** MakeCode namespaces of the micro:bit runtime: a call into them without a mapping below is flagged. */
const RUNTIME_NAMESPACES =
  /^(pins|control|basic|serial|input|led|music|radio|bluetooth|game|images|Math|console|loops|power)$/

/** Helpers added to the driver when a translated call needs them. */
export const HELPERS: Record<string, string> = {
  _i2c_read_number: `def _i2c_read_number(addr, fmt, repeat=False):
    return ustruct.unpack(fmt, i2c.read(addr, ustruct.calcsize(fmt), repeat))[0]`,
  _i2c_write_number: `def _i2c_write_number(addr, value, fmt, repeat=False):
    i2c.write(addr, ustruct.pack(fmt, int(value)), repeat)`,
  _buf_get: `def _buf_get(buf, fmt, offset):
    return ustruct.unpack_from(fmt, buf, offset)[0]`,
  _buf_set: `def _buf_set(buf, fmt, offset, value):
    ustruct.pack_into(fmt, buf, offset, int(value))`,
  _pulse_in: `def _pulse_in(pin, level, timeout=2000000):
    t = machine.time_pulse_us(pin, level, timeout)
    return t if t > 0 else 0`,
  _servo_write: `def _servo_write(pin, angle):
    pin.set_analog_period(20)
    pin.write_analog(int((0.5 + max(0, min(180, angle)) / 90) * 1023 / 20))`,
  _servo_pulse: `def _servo_pulse(pin, micros):
    pin.set_analog_period(20)
    pin.write_analog(int(micros * 1023 / 20000))`,
  _map: `def _map(value, from_low, from_high, to_low, to_high):
    return (value - from_low) * (to_high - to_low) / (from_high - from_low) + to_low`,
  _index_of: `def _index_of(seq, item):
    try:
        return seq.index(item)
    except ValueError:
        return -1`,
  _spi_init: `_spi_config = {}


def _spi_init(**settings):
    # MakeCode sets frequency, format and pins one at a time; spi.init() takes them all at once.
    _spi_config.update(settings)
    spi.init(**_spi_config)`,
  _spi_write: `def _spi_write(value):
    buf = bytearray(1)
    spi.write_readinto(bytes([value & 0xFF]), buf)
    return buf[0]`,
  _todo: `def _todo(what):
    raise NotImplementedError("not translated from MakeCode yet: " + what)`,
  _image: `def _image(text):
    # MakeCode's LED picture ("# . # . #" rows) as an Image.
    rows = [r.replace(" ", "") for r in str(text).strip().split("\\n")]
    return Image(":".join("".join("0" if c in ".0" else "9" for c in r) for r in rows if r))`,
  _obj: `class _obj:
    # A TypeScript object literal: its keys become attributes.
    def __init__(self, **fields):
        for k in fields:
            setattr(self, k, fields[k])`,
  _typeof: `def _typeof(value):
    if value is None:
        return "undefined"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, (int, float)):
        return "number"
    if isinstance(value, str):
        return "string"
    return "function" if callable(value) else "object"`,
  _tasks: `try:
    from microbit import run_every as _run_every
except ImportError:
    _run_every = None
_tasks = []
_scheduled = []


def _step():
    # The extension's background work, as MakeCode runs it in fibers: each task runs until it pauses.
    now = utime.ticks_ms()
    for task in _tasks[:]:
        if utime.ticks_diff(now, task[1]) < 0:
            continue
        try:
            task[1] = utime.ticks_add(now, int(next(task[0]) or 0))
        except StopIteration:
            _tasks.remove(task)
        except Exception as e:
            _tasks.remove(task)
            print("background task stopped:", e)


def _background(fn):
    work = fn()
    if work is None or not hasattr(work, "send"):
        return
    _tasks.append([work, 0])
    if _run_every and not _scheduled:
        _scheduled.append(1)
        _run_every(_step, ms=10)


def _poll():
    # Without run_every (MicroPython before 2.1) the tasks run when a hat asks for its event.
    if not _run_every:
        _step()`,
  _forever: `def _forever(fn, ms=20):
    def loop():
        while True:
            work = fn()
            if work is not None and hasattr(work, "send"):
                yield from work
            yield ms
    _background(loop)`,
  _when: `_pending = []
_watched = []


def _when(key, register):
    # A hat asks whether its event happened since it last asked; the first time, it starts listening.
    if key not in _watched:
        _watched.append(key)
        register(lambda *values: _pending.append(key))
    _poll()
    if key in _pending:
        _pending.remove(key)
        return True
    return False`,
  _events: `_handlers = []
_event = [0, 0]


def _on_event(src, value, handler):
    _handlers.append((src, value, handler))
    if 100 <= src <= 120:
        _watch_pin(src)


def _raise_event(src, value, timestamp=None):
    _event[0] = value
    _event[1] = utime.ticks_us() if timestamp is None else timestamp
    for s, v, handler in _handlers[:]:
        if s == src and v in (0, value):
            handler()`,
  _pins: `_PINS = (pin0, pin1, pin2, pin3, pin4, pin5, pin6, pin7, pin8, pin9, pin10, pin11, pin12, pin13, pin14,
         pin15, pin16, None, None, pin19, pin20)


def _pin(p):
    # A pin, a pin's number from a block's menu (8) or MakeCode's event id of a pin (DigitalPin.P8 is 108).
    if isinstance(p, int):
        return _PINS[p - 100 if p >= 100 else p]
    return p`,
  _watch_pin: `_watching = []


def _watch_pin(src):
    # CODAL's pin events, from a task that reads the pin: pulses shorter than its 10 ms are missed.
    if src in _watching:
        return
    _watching.append(src)
    pin = _pin(src)

    def watch():
        level = pin.read_digital()
        since = utime.ticks_us()
        while True:
            now = pin.read_digital()
            if now != level:
                t = utime.ticks_us()
                _raise_event(src, 2 if now else 3)
                _raise_event(src, 5 if now else 4, utime.ticks_diff(t, since))
                level, since = now, t
            yield 0
    _background(watch)


def _on_pulsed(pin, high, handler):
    _on_event(100 + (pin if isinstance(pin, int) else _PINS.index(pin)), 4 if high else 5, handler)`,
  _on_button: `def _on_button(which, handler):
    def watch():
        held = False
        while True:
            if which == "A":
                hit = button_a.was_pressed()
            elif which == "B":
                hit = button_b.was_pressed()
            else:
                now = button_a.is_pressed() and button_b.is_pressed()
                hit = now and not held
                held = now
            if hit:
                handler()
            yield 20
    _background(watch)`,
  _on_gesture: `def _on_gesture(gesture, handler):
    def watch():
        while True:
            if accelerometer.was_gesture(gesture):
                handler()
            yield 20
    _background(watch)`,
  _serial: `_serial_buf = [b""]


def _serial_fill():
    data = uart.read()
    if data:
        _serial_buf[0] += data


def _serial_read_string():
    _serial_fill()
    data = _serial_buf[0]
    _serial_buf[0] = b""
    return data.decode()


def _serial_read_until(delimiter):
    mark = str(delimiter).encode()
    while True:
        _serial_fill()
        i = _serial_buf[0].find(mark)
        if i >= 0:
            line = _serial_buf[0][:i]
            _serial_buf[0] = _serial_buf[0][i + len(mark):]
            return line.decode()
        sleep(1)


def _serial_read_buffer(size):
    _serial_fill()
    while size > 0 and len(_serial_buf[0]) < size:
        sleep(1)
        _serial_fill()
    n = size if size > 0 else len(_serial_buf[0])
    data = _serial_buf[0][:n]
    _serial_buf[0] = _serial_buf[0][n:]
    return bytearray(data)


def _on_serial(delimiters, handler):
    def watch():
        while True:
            _serial_fill()
            if any(d.encode() in _serial_buf[0] for d in str(delimiters)):
                handler()
            yield 20
    _background(watch)`,
  _beat: `_tempo = [120]


def _beat(fraction=1):
    # MakeCode's BeatFraction: 1 whole, 2 half, 4 quarter, 8 eighth, 16 sixteenth, 32 double, 64 breve.
    beat = 60000 // _tempo[0]
    return beat * 2 if fraction == 32 else beat * 4 if fraction == 64 else beat // fraction


def _set_tempo(bpm):
    _tempo[0] = max(1, int(bpm))
    music.set_tempo(bpm=_tempo[0])`,
  _pitch_pin: `_pitch_pin = [pin0]


def _set_pitch_pin(pin):
    _pitch_pin[0] = pin`,
  _led_toggle: `def _led_toggle(x, y):
    display.set_pixel(x, y, 0 if display.get_pixel(x, y) else 9)`,
  _radio: `_radio_on = []
_radio_handlers = []


def _radio():
    if not _radio_on:
        radio.on()
        _radio_on.append(1)
    return radio


def _on_radio(kind, handler):
    # MakeCode's radio packets are not MicroPython's: these blocks talk to boards running this driver.
    _radio_handlers.append((kind, handler))
    if len(_radio_handlers) > 1:
        return

    def watch():
        while True:
            data = _radio().receive_bytes()
            if data is not None:
                text = str(data, "utf-8")
                parts = text.split(":", 1)
                name, value = (parts[0], parts[1]) if len(parts) > 1 else (text, "")
                for k, h in _radio_handlers:
                    if k == "buffer":
                        h(bytearray(data))
                    elif k == "string":
                        h(text)
                    elif k == "number" and not value:
                        h(float(text) if "." in text else int(text))
                    elif k == "value" and value:
                        h(name, float(value) if "." in value else int(value))
            yield 20
    _background(watch)`,
  _rgb: `def _rgb(r, g, b):
    return ((int(r) & 255) << 16) | ((int(g) & 255) << 8) | (int(b) & 255)`,
  _hsl: `def _hsl(h, s, l):
    # MakeCode's neopixel.hsl: hue 0-360, saturation and luminosity 0-99.
    h = int(h) % 360
    s = max(0, min(99, int(s)))
    l = max(0, min(99, int(l)))
    c = (((100 - abs(2 * l - 100)) * s) << 8) // 10000
    h1 = h // 60
    h2 = (h - h1 * 60) * 256 // 60
    x = (c * (256 - abs((((h1 % 2) << 8) + h2) - 256))) >> 8
    rgb = ((c, x, 0), (x, c, 0), (0, c, x), (0, x, c), (x, 0, c), (c, 0, x))[h1 % 6]
    m = ((l << 8) // 100) - (c >> 1)
    return _rgb(rgb[0] + m, rgb[1] + m, rgb[2] + m)`,
  _neopixel: `class _Strip:
    # MakeCode's neopixel.Strip over MicroPython's neopixel module (the methods keep MakeCode's names).
    def __init__(self, np, start, length, mode):
        self._np = np
        self._start = start
        self._length = length
        self._mode = mode
        self._brightness = 255

    def length(self):
        return self._length

    def setBrightness(self, brightness):
        self._brightness = max(0, min(255, int(brightness)))

    def setPixelColor(self, i, rgb):
        i = int(i)
        if 0 <= i < self._length:
            b = self._brightness
            px = (((rgb >> 16) & 255) * b // 255, ((rgb >> 8) & 255) * b // 255, (rgb & 255) * b // 255)
            self._np[self._start + i] = px + (0,) if self._mode == 2 else px

    def showColor(self, rgb):
        for i in range(self._length):
            self.setPixelColor(i, rgb)
        self.show()

    def showRainbow(self, start=1, end=360):
        for i in range(self._length):
            self.setPixelColor(i, _hsl(start + (end - start) * i // max(1, self._length), 99, 50))
        self.show()

    def showBarGraph(self, value, high):
        lit = self._length * max(0, min(value, high)) // max(1, high)
        for i in range(self._length):
            self.setPixelColor(i, 0xFF0000 if i < lit else 0)
        self.show()

    def show(self):
        self._np.show()

    def clear(self):
        for i in range(self._length):
            self.setPixelColor(i, 0)

    def range(self, start, length):
        part = _Strip(self._np, self._start + int(start), max(0, min(int(length), self._length - int(start))),
                      self._mode)
        part._brightness = self._brightness
        return part

    def rotate(self, offset=1):
        n = self._length
        px = [self._np[self._start + i] for i in range(n)]
        for i in range(n):
            self._np[self._start + (i + int(offset)) % n] = px[i]

    def shift(self, offset=1):
        n = self._length
        px = [self._np[self._start + i] for i in range(n)]
        for i in range(n):
            j = i - int(offset)
            self._np[self._start + i] = px[j] if 0 <= j < n else (0,) * len(px[i])

    def setMatrixWidth(self, width):
        pass

    def easeBrightness(self):
        pass


def _neopixel_create(pin, length, mode=1):
    return _Strip(neopixel.NeoPixel(pin, int(length), bpp=4 if mode == 2 else 3), 0, int(length), mode)`,
}

/** Helpers that use other helpers. */
const HELPER_NEEDS: Partial<Record<string, string[]>> = {
  _forever: ['_tasks'],
  _when: ['_tasks'],
  _events: ['_tasks', '_watch_pin'],
  _watch_pin: ['_events', '_tasks', '_pins'],
  _on_button: ['_tasks'],
  _on_gesture: ['_tasks'],
  _serial: ['_tasks'],
  _radio: ['_tasks'],
  _neopixel: ['_hsl', '_rgb'],
  _hsl: ['_rgb'],
}
/** Modules a helper needs imported. */
const HELPER_IMPORTS: Partial<Record<string, string[]>> = {
  _tasks: ['import utime'],
  _events: ['import utime'],
  _watch_pin: ['import utime'],
  _beat: ['import music'],
  _radio: ['import radio'],
  _neopixel: ['import neopixel'],
}

/**
 * An argument as an operand of a Python operator: in parentheses unless it is a name, a number or a call.
 * @param s - the argument's Python
 * @returns it, safe next to an operator
 */
const operand = (s: string): string => (/^[\w.]+(\([^()]*\))?$/.test(s) ? s : `(${s})`)

const strip = (s: string): string =>
  s.startsWith('(') && s.endsWith(')') && balanced(s.slice(1, -1)) ? s.slice(1, -1) : s
function balanced(s: string): boolean {
  let d = 0
  for (const c of s) {
    if (c === '(') d++
    if (c === ')' && --d < 0) return false
  }
  return d === 0
}

/**
 * The `//%` attributes written just before a node: `{block: "...", weight: "80", ...}`.
 * @param ts - the compiler
 * @param node - a declaration
 * @returns the attributes; a bare word is `"true"`
 */
function annotations(ts: TypeScriptModule, node: TS.Node): Attrs {
  const text = node.getSourceFile().getFullText()
  const ranges = ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []
  const attrs: Attrs = {}
  for (const r of ranges) {
    for (const line of text.slice(r.pos, r.end).split('\n')) {
      const m = /^\s*(?:\/\/|\/\*\*?|\*)\s*%(.*)$/.exec(line)
      if (!m) continue
      const re = /([\w.]+)\s*=\s*("(?:[^"\\]|\\.)*"|\[[^\]]*\]|\S+)|([\w.]+)/g
      let a: RegExpExecArray | null
      while ((a = re.exec(m[1]))) {
        if (a[3]) attrs[a[3]] = 'true'
        else attrs[a[1]] = a[2].startsWith('"') ? a[2].slice(1, -1).replace(/\\\\/g, '\\') : a[2]
      }
    }
  }
  return attrs
}

function hueToHex(h: number): string {
  // Blockly's hue colours: saturation 0.45, value 0.65.
  const s = 0.45
  const v = 0.65
  const f = (n: number): number => {
    const k = (n + h / 60) % 6
    return v - v * s * Math.max(Math.min(k, 4 - k, 1), 0)
  }
  return `#${[f(5), f(3), f(1)]
    .map((x) =>
      Math.round(x * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}
function shade(hex: string, factor: number): string {
  return `#${[1, 3, 5]
    .map((i) =>
      Math.round(parseInt(hex.slice(i, i + 2), 16) * factor)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}
const colourOf = (value: string | undefined): string => {
  if (value && /^#[0-9a-fA-F]{6}$/.test(value)) return value.toLowerCase()
  if (value && /^#[0-9a-fA-F]{3}$/.test(value))
    return `#${[...value.slice(1)].map((c) => c + c).join('')}`.toLowerCase()
  const hue = Number(value)
  return value && Number.isFinite(hue) ? hueToHex(((hue % 360) + 360) % 360) : '#0fbd8c'
}

/**
 * Block text: MakeCode's `%name`/`$name` placeholders (and `|` line breaks) as SpotPear's `[NAME]`.
 * @param text - the `block=` text or its translation
 * @param placeholder - parameter name -> argument name
 * @returns the SpotPear text
 */
export function blockText(text: string, placeholder: Record<string, string>): string {
  return (
    text
      .replace(/\\%/g, '\uE000')
      .replace(/\|/g, ' ')
      .replace(/\*\*|__/g, '')
      // Square brackets are SpotPear's placeholders: a literal pair (`[ppm]`) is shown in parentheses.
      .replace(/\[/g, '(')
      .replace(/\]/g, ')')
      .replace(/[%$](\w+)(=[\w.]+)?/g, (m, n: string) => (placeholder[n] ? `[${placeholder[n]}]` : m))
      .replace(/\uE000/g, '%')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

interface ShimDecl {
  ns: string
  fn: TS.FunctionDeclaration
  shim: string
}

export interface TranslateOptions {
  /** Namespaces of dependencies imported as packs of their own -> their driver modules (`mc_kitronik_rtc`). */
  dependencies?: Record<string, string>
}

/**
 * Translate an extension whose sources are given in memory.
 * @param ts - the TypeScript compiler
 * @param sources - path -> text of the `.ts` and `.d.ts` files `pxt.json` lists
 * @param options - what the extension's dependencies became
 * @returns the translation
 */
export function translate(
  ts: TypeScriptModule,
  sources: Record<string, string>,
  options: TranslateOptions = {},
): Translation {
  const paths = Object.keys(sources)
  const rootNames = paths.map((p) => `/${p}`)
  const parsed = new Map<string, TS.SourceFile>()
  const host: TS.CompilerHost = {
    getSourceFile: (fileName, languageVersion) => {
      const rel = fileName.replace(/^\//, '')
      if (!(rel in sources)) return undefined
      let sf = parsed.get(rel)
      if (!sf) {
        sf = ts.createSourceFile(fileName, sources[rel], languageVersion, true)
        parsed.set(rel, sf)
      }
      return sf
    },
    getDefaultLibFileName: () => '/lib.d.ts',
    writeFile: () => undefined,
    getCurrentDirectory: () => '/',
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (f) => f.replace(/^\//, '') in sources,
    readFile: (f) => sources[f.replace(/^\//, '')],
  }
  const program = ts.createProgram(rootNames, { noLib: true, target: ts.ScriptTarget.ES2017, noResolve: true }, host)
  const checker = program.getTypeChecker()
  const files = rootNames.map((f) => program.getSourceFile(f)).filter((sf): sf is TS.SourceFile => !!sf)
  const codeFiles = files.filter((sf) => !sf.isDeclarationFile)

  const flagged: FlaggedItem[] = []
  const translated: string[] = []
  const native: NativeFunction[] = []
  const events: EventFunction[] = []
  const warnings: string[] = []
  const imports = new Set(['from microbit import *'])
  const helpers = new Set<string>()
  const enumValues: Partial<Record<string, Record<string, number | string>>> = {}
  const menus: Partial<Record<string, BoardMenu>> = {}
  const menuTexts: Translation['menuTexts'] = {}
  const moduleVars = new Set<string>()
  const blocks: DraftBlock[] = []
  const blockTexts: Translation['blockTexts'] = {}
  /** `otherNs.fn` -> the native function a `.d.ts` binds it to. */
  const shimCalls = new Map<string, ShimDecl>()
  let currentFunction = ''
  let closureCount = 0
  /** Nested `def`s a closure inside the current statement needs, emitted before the statement. */
  let pendingDefs: string[] = []
  let currentIndent = ''
  /** Names local to the functions being translated, innermost last (for `nonlocal`). */
  const scopes: Set<string>[] = []
  /** What a `break` would leave, innermost last; a function body starts a new list. */
  let breakTargets: ('loop' | 'switch')[] = []
  /** True inside a function that runs in the background: a pause there is a `yield` (HELPERS._tasks). */
  let inGenerator = false
  /**
   * More than 0 where an expression may not run every time the statement does (a branch of `?:`, the right of
   * `&&`, a loop's condition, a lambda): an assignment or `++` there cannot become a statement before it.
   */
  let hoistBlocked = 0
  let tempCount = 0
  const guarded = (f: () => string): string => {
    hoistBlocked++
    try {
      return f()
    } finally {
      hoistBlocked--
    }
  }
  /**
   * An assignment or `++`/`--` inside an expression: Python has none, so it becomes a statement just before.
   * @param node - the expression
   * @returns the value the expression has, or a flagged item where that would change what the code does
   */
  const hoisted = (node: TS.Expression): string => {
    const why = ts.isBinaryExpression(node) ? 'assignment inside an expression' : '++/-- inside an expression'
    if (hoistBlocked) return flag(node, why)
    if (ts.isBinaryExpression(node)) {
      const target = strip(expr(node.left))
      pendingDefs.push(`${currentIndent}${target} ${ASSIGN[node.operatorToken.kind]} ${strip(expr(node.right))}`)
      return target
    }
    const unary = node as TS.PrefixUnaryExpression | TS.PostfixUnaryExpression
    const target = strip(expr(unary.operand))
    const step = `${currentIndent}${target} ${unary.operator === ts.SyntaxKind.PlusPlusToken ? '+=' : '-='} 1`
    if (ts.isPrefixUnaryExpression(node)) {
      pendingDefs.push(step)
      return target
    }
    const temp = `_t${++tempCount}`
    pendingDefs.push(`${currentIndent}${temp} = ${target}`, step)
    return temp
  }

  const fileName = (sf: TS.SourceFile): string => sf.fileName.replace(/^\//, '')
  const flag = (node: TS.Node, why: string): string => {
    const sf = node.getSourceFile()
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart())
    flagged.push({
      name: currentFunction,
      reason: why,
      where: `${fileName(sf)}:${line + 1}`,
      code: node.getText().split('\n')[0].slice(0, 100),
    })
    helpers.add('_todo')
    return `_todo(${pyString(why)})`
  }
  const imp = (line: string): void => void imports.add(line)
  /**
   * Add a helper to the driver (with the helpers and imports it needs).
   * @param name - the helper's key in HELPERS
   * @param use - the name the code calls (defaults to `name`)
   * @returns `use`
   */
  const helper = (name: string, use = name): string => {
    if (!helpers.has(name)) {
      helpers.add(name)
      for (const line of HELPER_IMPORTS[name] ?? []) imp(line)
      for (const other of HELPER_NEEDS[name] ?? []) helper(other)
    }
    return use
  }
  const isString = (node: TS.Node): boolean => {
    try {
      return (checker.getTypeAtLocation(node).flags & ts.TypeFlags.StringLike) !== 0
    } catch {
      return false
    }
  }
  const isFunctionParam = (p: TS.ParameterDeclaration): boolean => !!p.type && ts.isFunctionTypeNode(p.type)

  // ------------------------------------------------------------------------------------- which namespace

  const namespaceBlock = (st: TS.Statement): { name: string; body: TS.ModuleBlock } | null => {
    if (!ts.isModuleDeclaration(st) || !st.body) return null
    let name = st.name.text
    let body: TS.ModuleBody = st.body
    // `namespace a.b { }` nests module declarations.
    while (ts.isModuleDeclaration(body) && body.body) {
      name += `.${body.name.text}`
      body = body.body
    }
    return ts.isModuleBlock(body) ? { name, body } : null
  }
  const namespaces: { name: string; body: TS.ModuleBlock; decl: TS.Statement; sf: TS.SourceFile }[] = []
  for (const sf of files) {
    for (const st of sf.statements) {
      const ns = namespaceBlock(st)
      if (ns) namespaces.push({ ...ns, decl: st, sf })
    }
  }
  const blockCount = (name: string): number =>
    namespaces
      .filter((n) => n.name === name)
      .flatMap((n) => n.body.statements)
      .filter((s) => ts.isFunctionDeclaration(s) && annotations(ts, s).block).length
  const names = [...new Set(namespaces.map((n) => n.name))]
  if (!names.length) {
    throw new ImportError(
      files.length
        ? `No namespace in ${files.map(fileName).join(', ')}: the extension declares no blocks.`
        : 'The extension lists no TypeScript files: it only bundles other extensions, or its code is not in pxt.json.',
    )
  }
  // The namespace with the most blocks (the first on a tie) becomes the pack.
  const mainNs = names.reduce((best, n) => (blockCount(n) > blockCount(best) ? n : best), names[0])
  const own = namespaces.filter((n) => n.name === mainNs)
  for (const n of names) {
    if (n !== mainNs && blockCount(n)) {
      warnings.push(`namespace ${n} has ${blockCount(n)} blocks that are not imported (only ${mainNs} is)`)
    }
  }
  const nsAttrs: Attrs = {}
  for (const n of own) Object.assign(nsAttrs, annotations(ts, n.decl))
  const moduleName = `mc_${snake(mainNs.replace(/\./g, '_')).replace(/[^a-z0-9_]/g, '_')}`

  // Calls into other namespaces that a `.d.ts` binds to C++.
  for (const n of namespaces) {
    if (!n.sf.isDeclarationFile) continue
    for (const s of n.body.statements) {
      if (!ts.isFunctionDeclaration(s) || !s.name) continue
      const shim = annotations(ts, s).shim
      if (shim) shimCalls.set(`${n.name}.${s.name.text}`, { ns: n.name, fn: s, shim })
    }
  }

  // ------------------------------------------------------------------------------------- enums

  /**
   * The value of an enum member's initializer: numbers, operators on them and earlier members. Anything else is
   * not evaluated (the extension's code is never run).
   * @param node - the initializer
   * @param known - earlier members of the same enum
   * @returns the value, or null when it is not a constant
   */
  const constValue = (node: TS.Expression, known: Record<string, number | string>): number | string | null => {
    if (ts.isNumericLiteral(node)) return Number(node.text)
    if (ts.isStringLiteral(node)) return node.text
    if (ts.isParenthesizedExpression(node)) return constValue(node.expression, known)
    if (ts.isIdentifier(node)) return node.text in known ? known[node.text] : null
    if (ts.isPropertyAccessExpression(node)) {
      const owner = node.expression.getText().split('.').pop() ?? ''
      return enumValues[owner]?.[node.name.text] ?? (node.name.text in known ? known[node.name.text] : null)
    }
    if (ts.isPrefixUnaryExpression(node)) {
      const v = constValue(node.operand, known)
      if (typeof v !== 'number') return null
      if (node.operator === ts.SyntaxKind.MinusToken) return -v
      if (node.operator === ts.SyntaxKind.PlusToken) return v
      if (node.operator === ts.SyntaxKind.TildeToken) return ~v
      return null
    }
    if (ts.isBinaryExpression(node)) {
      const l = constValue(node.left, known)
      const r = constValue(node.right, known)
      if (typeof l !== 'number' || typeof r !== 'number') return null
      const ops: Partial<Record<TS.SyntaxKind, (a: number, b: number) => number>> = {
        [ts.SyntaxKind.PlusToken]: (a, b) => a + b,
        [ts.SyntaxKind.MinusToken]: (a, b) => a - b,
        [ts.SyntaxKind.AsteriskToken]: (a, b) => a * b,
        [ts.SyntaxKind.SlashToken]: (a, b) => a / b,
        [ts.SyntaxKind.PercentToken]: (a, b) => a % b,
        [ts.SyntaxKind.LessThanLessThanToken]: (a, b) => a << b,
        [ts.SyntaxKind.GreaterThanGreaterThanToken]: (a, b) => a >> b,
        [ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken]: (a, b) => a >>> b,
        [ts.SyntaxKind.BarToken]: (a, b) => a | b,
        [ts.SyntaxKind.AmpersandToken]: (a, b) => a & b,
        [ts.SyntaxKind.CaretToken]: (a, b) => a ^ b,
      }
      const op = ops[node.operatorToken.kind]
      return op ? op(l, r) : null
    }
    return null
  }

  const enumLines: string[] = []
  const enumDecl = (en: TS.EnumDeclaration, prefix: string): void => {
    const name = en.name.text
    if (enumValues[name]) return
    const values: Record<string, number | string> = {}
    let next = 0
    const items: { text: string; value: string }[] = []
    enumLines.push('', '', `class ${pyName(name)}:`)
    for (const m of en.members) {
      const member = m.name.getText()
      let v: number | string | null = next
      if (m.initializer) {
        v = constValue(m.initializer, values)
        if (v === null) {
          warnings.push(
            `enum ${name}.${member}: the value ${m.initializer.getText()} is not a constant; ${next} used`,
          )
          v = next
        }
      }
      if (typeof v === 'number') next = v + 1
      values[member] = v
      enumLines.push(`    ${pyName(member)} = ${typeof v === 'number' ? String(v) : pyString(v)}`)
      items.push({ text: annotations(ts, m).block ?? member, value: String(v) })
    }
    if (!en.members.length) enumLines.push('    pass')
    enumValues[name] = values
    if (items.length) {
      menus[name] = { items }
      menuTexts[name] = { prefix: prefix ? `${prefix}.${name}` : name, members: Object.keys(values) }
    }
  }
  // Enums at the top of a file and in the pack's namespace; `.d.ts` enums are the ones MakeCode makes from C++.
  for (const sf of files) for (const st of sf.statements) if (ts.isEnumDeclaration(st)) enumDecl(st, '')
  for (const n of own) for (const s of n.body.statements) if (ts.isEnumDeclaration(s)) enumDecl(s, mainNs)
  const enumNames = new Set(Object.keys(enumValues))
  for (const [type, pins] of Object.entries(PIN_MENUS)) if (pins) menus[type] ??= { source: pins.source }

  // ------------------------------------------------------------------------------------- expressions

  const BIN: Partial<Record<TS.SyntaxKind, string>> = {
    [ts.SyntaxKind.EqualsEqualsEqualsToken]: '==',
    [ts.SyntaxKind.EqualsEqualsToken]: '==',
    [ts.SyntaxKind.ExclamationEqualsEqualsToken]: '!=',
    [ts.SyntaxKind.ExclamationEqualsToken]: '!=',
    [ts.SyntaxKind.AmpersandAmpersandToken]: 'and',
    [ts.SyntaxKind.BarBarToken]: 'or',
    [ts.SyntaxKind.PlusToken]: '+',
    [ts.SyntaxKind.MinusToken]: '-',
    [ts.SyntaxKind.AsteriskToken]: '*',
    [ts.SyntaxKind.SlashToken]: '/',
    [ts.SyntaxKind.PercentToken]: '%',
    [ts.SyntaxKind.AsteriskAsteriskToken]: '**',
    [ts.SyntaxKind.LessThanToken]: '<',
    [ts.SyntaxKind.LessThanEqualsToken]: '<=',
    [ts.SyntaxKind.GreaterThanToken]: '>',
    [ts.SyntaxKind.GreaterThanEqualsToken]: '>=',
    [ts.SyntaxKind.AmpersandToken]: '&',
    [ts.SyntaxKind.BarToken]: '|',
    [ts.SyntaxKind.CaretToken]: '^',
    [ts.SyntaxKind.LessThanLessThanToken]: '<<',
    [ts.SyntaxKind.GreaterThanGreaterThanToken]: '>>',
  }
  const ASSIGN: Partial<Record<TS.SyntaxKind, string>> = {
    [ts.SyntaxKind.EqualsToken]: '=',
    [ts.SyntaxKind.PlusEqualsToken]: '+=',
    [ts.SyntaxKind.MinusEqualsToken]: '-=',
    [ts.SyntaxKind.AsteriskEqualsToken]: '*=',
    [ts.SyntaxKind.SlashEqualsToken]: '/=',
    [ts.SyntaxKind.PercentEqualsToken]: '%=',
    [ts.SyntaxKind.BarEqualsToken]: '|=',
    [ts.SyntaxKind.AmpersandEqualsToken]: '&=',
    [ts.SyntaxKind.CaretEqualsToken]: '^=',
    [ts.SyntaxKind.LessThanLessThanEqualsToken]: '<<=',
    [ts.SyntaxKind.GreaterThanGreaterThanEqualsToken]: '>>=',
  }
  const isIncDec = (x: TS.Node): x is TS.PrefixUnaryExpression | TS.PostfixUnaryExpression =>
    (ts.isPostfixUnaryExpression(x) || ts.isPrefixUnaryExpression(x)) &&
    (x.operator === ts.SyntaxKind.PlusPlusToken || x.operator === ts.SyntaxKind.MinusMinusToken)

  const nativeCall = (decl: ShimDecl, args: string[], name: string): string => {
    if (decl.shim === 'TD_ID') return args[0] ?? 'None'
    if (decl.shim === 'TD_NOOP') return 'None'
    const parts = decl.shim.split(/:+/)
    const cppFn = (parts.at(-1) ?? '').replace(/\W/g, '_')
    const mod = snake((parts.length > 1 ? parts[0] : decl.ns).replace(/\W/g, '_'))
    const fn = nativeSnake(cppFn)
    if (!native.some((n) => n.shim === decl.shim)) {
      native.push({ name, shim: decl.shim, module: `${mod}.${fn}`, pyModule: mod, pyFunction: fn, cpp: cppFn })
    }
    // Imported where it is called, so the driver loads even before the native module exists.
    return `__import__(${pyString(mod)}).${fn}(${args.join(', ')})`
  }

  const expr = (node: TS.Expression): string => {
    if (ts.isNumericLiteral(node)) return node.getText().replace(/_/g, '')
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return pyString(node.text)
    if (node.kind === ts.SyntaxKind.TrueKeyword) return 'True'
    if (node.kind === ts.SyntaxKind.FalseKeyword) return 'False'
    if (node.kind === ts.SyntaxKind.NullKeyword) return 'None'
    if (node.kind === ts.SyntaxKind.ThisKeyword) return 'self'
    if (ts.isIdentifier(node)) {
      if (node.text === 'undefined') return 'None'
      if (node.text === 'NaN') return "float('nan')"
      if (node.text === 'Infinity') return "float('inf')"
      return pyName(node.text)
    }
    if (ts.isParenthesizedExpression(node)) return `(${strip(expr(node.expression))})`
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node)) {
      return expr(node.expression)
    }
    if (ts.isTemplateExpression(node)) {
      const parts: string[] = []
      if (node.head.text) parts.push(pyString(node.head.text))
      for (const span of node.templateSpans) {
        parts.push(`str(${strip(expr(span.expression))})`)
        if (span.literal.text) parts.push(pyString(span.literal.text))
      }
      return `(${parts.join(' + ') || '""'})`
    }
    if (ts.isTaggedTemplateExpression(node)) {
      const hex = ts.isNoSubstitutionTemplateLiteral(node.template) ? node.template.text.replace(/\s+/g, '') : null
      if (node.tag.getText() === 'hex' && hex !== null && /^([0-9a-fA-F]{2})*$/.test(hex)) {
        return `bytearray(b"${hex.replace(/../g, '\\x$&')}")`
      }
      if (node.tag.getText() === 'img' && ts.isNoSubstitutionTemplateLiteral(node.template)) {
        // An LED picture; a picture in colours is MakeCode Arcade's, for a screen the micro:bit does not have.
        if (/^[.#\s]*$/.test(node.template.text)) return `${helper('_image')}(${pyString(node.template.text)})`
        return flag(node, 'img`...` literal in colours (MakeCode Arcade)')
      }
      return flag(node, `${node.tag.getText()}\`...\` literal`)
    }
    if (ts.isArrayLiteralExpression(node)) return `[${node.elements.map((x) => strip(expr(x))).join(', ')}]`
    if (ts.isPrefixUnaryExpression(node)) {
      const ops: Partial<Record<TS.SyntaxKind, string>> = {
        [ts.SyntaxKind.ExclamationToken]: 'not ',
        [ts.SyntaxKind.MinusToken]: '-',
        [ts.SyntaxKind.PlusToken]: '+',
        [ts.SyntaxKind.TildeToken]: '~',
      }
      const op = ops[node.operator]
      if (!op) return hoisted(node)
      return `(${op}${expr(node.operand)})`
    }
    if (ts.isPostfixUnaryExpression(node)) return hoisted(node)
    if (ts.isConditionalExpression(node)) {
      const condition = strip(expr(node.condition))
      const yes = guarded(() => strip(expr(node.whenTrue)))
      return `(${yes} if ${condition} else ${guarded(() => strip(expr(node.whenFalse)))})`
    }
    if (ts.isTypeOfExpression(node)) return `${helper('_typeof')}(${strip(expr(node.expression))})`
    if (ts.isBinaryExpression(node)) {
      const k = node.operatorToken.kind
      if (ASSIGN[k]) return hoisted(node)
      if (
        k === ts.SyntaxKind.AmpersandAmpersandToken ||
        k === ts.SyntaxKind.BarBarToken ||
        k === ts.SyntaxKind.QuestionQuestionToken
      ) {
        // The right side runs only sometimes.
        const left = expr(node.left)
        const right = guarded(() => expr(node.right))
        if (k === ts.SyntaxKind.QuestionQuestionToken) {
          return `(${strip(left)} if ${strip(left)} is not None else ${strip(right)})`
        }
        return `(${left} ${k === ts.SyntaxKind.BarBarToken ? 'or' : 'and'} ${right})`
      }
      // `x | 0` is TypeScript's idiom for "to integer".
      if (k === ts.SyntaxKind.BarToken && node.right.getText() === '0') return `int(${strip(expr(node.left))})`
      if (k === ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken) {
        warnings.push(`${currentFunction}: \`>>>\` translated as \`>>\` (same for non-negative numbers)`)
        return `(${expr(node.left)} >> ${expr(node.right)})`
      }
      const op = BIN[k]
      if (!op) return flag(node, `operator ${node.operatorToken.getText()}`)
      if (op === '+' && (isString(node.left) || isString(node.right))) {
        const side = (n: TS.Expression): string => (isString(n) ? expr(n) : `str(${strip(expr(n))})`)
        return `(${side(node.left)} + ${side(node.right)})`
      }
      return `(${expr(node.left)} ${op} ${expr(node.right)})`
    }
    if (ts.isElementAccessExpression(node)) return `${expr(node.expression)}[${strip(expr(node.argumentExpression))}]`
    if (ts.isPropertyAccessExpression(node)) return property(node)
    if (ts.isCallExpression(node)) return call(node)
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return closure(node)
    if (ts.isObjectLiteralExpression(node)) {
      const fields: string[] = []
      for (const p of node.properties) {
        const key = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null
        if (!key || !/^[A-Za-z_]\w*$/.test(key)) return flag(node, 'object literal')
        if (ts.isPropertyAssignment(p)) fields.push(`${pyAttr(key)}=${strip(expr(p.initializer))}`)
        else if (ts.isShorthandPropertyAssignment(p)) fields.push(`${pyAttr(key)}=${pyName(key)}`)
        else return flag(node, 'object literal')
      }
      return `${helper('_obj')}(${fields.join(', ')})`
    }
    if (ts.isNewExpression(node)) {
      return `${pyName(node.expression.getText())}(${(node.arguments ?? []).map((a) => strip(expr(a))).join(', ')})`
    }
    return flag(node, `expression kind ${ts.SyntaxKind[node.kind]}`)
  }

  /**
   * A function value: a lambda when it is one expression, else a nested `def` emitted before the statement.
   * @param node - the arrow function or function expression
   * @param generator - translate it as a generator (background work: `basic.pause` becomes `yield`)
   * @returns the lambda, or the name of the nested def
   */
  const closure = (node: TS.ArrowFunction | TS.FunctionExpression, generator = false): string => {
    const params = paramList(node.parameters)
    const savedGenerator = inGenerator
    inGenerator = generator
    if (!ts.isBlock(node.body)) {
      const body = node.body
      const lambda = `(lambda ${params.join(', ')}: ${guarded(() => strip(expr(body)))})`
      inGenerator = savedGenerator
      return lambda
    }
    const name = `_handler${++closureCount}`
    const lines: string[] = [`${currentIndent}def ${name}(${params.join(', ')}):`]
    const inner = `${currentIndent}    `
    const declared = scopes.at(-1) ?? new Set<string>()
    const outer = new Set([...scopes.flatMap((s) => [...s])])
    const assigned = assignedNames(node).filter((v) => !localNames(node).has(v))
    const globals = assigned.filter((v) => moduleVars.has(v) && !outer.has(v))
    const nonlocals = assigned.filter((v) => outer.has(v) || declared.has(v))
    if (globals.length) lines.push(`${inner}global ${globals.map(pyName).join(', ')}`)
    if (nonlocals.length) lines.push(`${inner}nonlocal ${nonlocals.map(pyName).join(', ')}`)
    const savedIndent = currentIndent
    const savedPending = pendingDefs
    pendingDefs = []
    const savedTargets = breakTargets
    breakTargets = []
    const savedBlocked = hoistBlocked
    hoistBlocked = 0
    scopes.push(localNames(node))
    stmts(node.body.statements, inner, lines)
    scopes.pop()
    hoistBlocked = savedBlocked
    breakTargets = savedTargets
    pendingDefs = savedPending
    currentIndent = savedIndent
    inGenerator = savedGenerator
    pendingDefs.push(...lines)
    return name
  }

  /**
   * The leftmost name of `a.b.c` (`a`).
   * @param node - the expression
   * @returns the name
   */
  const left0 = (node: TS.Expression): string => node.getText().split('.')[0].trim()
  /**
   * The driver module of an imported dependency's namespace (`kitronik_RTC` -> `mc_kitronik_rtc`), imported.
   * @param ns - the namespace
   * @returns the module, or null when the namespace is not an imported dependency's
   */
  const dependencyOf = (ns: string): string | null => {
    const mod = options.dependencies?.[ns]
    if (!mod) return null
    imp(`import ${mod}`)
    return mod
  }

  const property = (node: TS.PropertyAccessExpression): string => {
    const full = node.getText()
    const pin = PIN(full)
    if (pin) return pin
    if (PULL[full]) return full // only meaningful inside pins.setPull, handled there
    if (full.startsWith('NumberFormat.')) return pyString(NUMBER_FORMAT[full.slice(13)] ?? '<B')
    if (full === 'PulseValue.High') return '1'
    if (full === 'PulseValue.Low') return '0'
    const constant = RUNTIME_CONSTANTS[full.replace(/^DAL\./, 'EventBusValue.')] ?? RUNTIME_CONSTANTS[full]
    if (constant !== undefined) return typeof constant === 'number' ? String(constant) : pyString(constant)
    const io = /^(?:EventBusSource|DAL)\.MICROBIT_ID_IO_P(\d+)$/.exec(full)
    if (io) return String(100 + Number(io[1]))
    const button = /^(?:EventBusSource|DAL)\.(MICROBIT_ID_BUTTON_(?:A|B|AB))$/.exec(full)
    if (button) return String(RUNTIME_CONSTANTS[`EventBusSource.${button[1]}`] ?? 0)
    const note = /^Note\.(\w+)$/.exec(full)
    if (note && NOTES[note[1]] !== undefined) return String(NOTES[note[1]])
    const baud = /^BaudRate\.BaudRate(\d+)$/.exec(full)
    if (baud) return baud[1]
    const icon = /^IconNames\.(\w+)$/.exec(full)
    if (icon && ICONS[icon[1]]) return `Image.${ICONS[icon[1]]}`
    const dep = dependencyOf(left0(node))
    if (dep) return `${dep}.${full.split('.').slice(1).map(pyAttr).join('.')}`
    if (full === 'Math.PI') return (imp('import math'), 'math.pi')
    if (node.name.text === 'length') return `len(${strip(expr(node.expression))})`
    const left = node.expression.getText()
    if (left === mainNs) return pyName(snake(node.name.text)) // own namespace: pybit.foo -> foo
    const owner = left.split('.').pop() ?? ''
    if (enumNames.has(owner) && (left === owner || left === `${mainNs}.${owner}`)) {
      return `${pyName(owner)}.${pyName(node.name.text)}`
    }
    return `${expr(node.expression)}.${pyAttr(node.name.text)}`
  }

  const call = (node: TS.CallExpression): string => {
    const callee = node.expression
    const name = callee.getText()
    // The function a background call runs becomes a generator: its pauses hand the board back (HELPERS._tasks).
    const background = BACKGROUND_CALLS.has(name)
    const a = node.arguments.map((x) =>
      strip(background && (ts.isArrowFunction(x) || ts.isFunctionExpression(x)) ? closure(x, true) : expr(x)),
    )
    const pinArg = (i: number): string => {
      const arg = node.arguments.at(i)
      const literal = PIN(arg?.getText() ?? '')
      if (literal) return literal
      // A pin given by its number: a block's pin menu gives the board's number of the pin, an expression may be
      // MakeCode's event id (`<number>DAL.MICROBIT_ID_IO_P8`) or an enum of pins.
      return arg ? `${helper('_pins', '_pin')}(${a[i]})` : `${a[i]}`
    }
    const api: Record<string, () => string> = {
      'basic.pause': () => `sleep(${a[0]})`,
      'basic.showString': () => `display.scroll(str(${a[0]}))`,
      'basic.showNumber': () => `display.scroll(str(${a[0]}))`,
      'basic.clearScreen': () => 'display.clear()',
      'control.waitMicros': () => (imp('import utime'), `utime.sleep_us(${a[0]})`),
      'control.millis': () => (imp('import utime'), 'utime.ticks_ms()'),
      'control.micros': () => (imp('import utime'), 'utime.ticks_us()'),
      'input.runningTime': () => (imp('import utime'), 'utime.ticks_ms()'),
      'input.runningTimeMicros': () => (imp('import utime'), 'utime.ticks_us()'),
      'input.buttonIsPressed': () =>
        node.arguments.at(0)?.getText() === 'Button.B' ? 'button_b.is_pressed()' : 'button_a.is_pressed()',
      'basic.showIcon': () => {
        const icon = ICONS[/^IconNames\.(\w+)$/.exec(node.arguments.at(0)?.getText() ?? '')?.[1] ?? '']
        return icon ? `display.show(Image.${icon})` : flag(node, 'basic.showIcon with a computed icon')
      },
      'led.enable': () => `(display.on() if ${a[0]} else display.off())`,
      'led.plotBrightness': () => `display.set_pixel(${a[0]}, ${a[1]}, int(${a[2]} * 9 / 255))`,
      'input.acceleration': () => {
        const axis = /^Dimension\.(\w+)$/.exec(node.arguments.at(0)?.getText() ?? '')?.[1]
        if (axis === 'X' || axis === 'Y' || axis === 'Z') return `accelerometer.get_${axis.toLowerCase()}()`
        if (axis === 'Strength') {
          imp('import math')
          return 'math.sqrt(sum(v * v for v in accelerometer.get_values()))'
        }
        return flag(node, 'input.acceleration with a computed axis')
      },
      'Math.roundWithPrecision': () => `round(${a[0]}, ${a[1]})`,
      'serial.writeBuffer': () => `uart.write(${a[0]})`,
      'pins.spiWrite': () => `${helper('_spi_write')}(${a[0]})`,
      'pins.spiFrequency': () => `${helper('_spi_init')}(baudrate=${a[0]})`,
      'pins.spiFormat': () => `${helper('_spi_init')}(bits=${a[0]}, mode=${a[1]})`,
      'pins.spiPins': () => `${helper('_spi_init')}(mosi=${pinArg(0)}, miso=${pinArg(1)}, sclk=${pinArg(2)})`,
      'pins.spiTransfer': () => `spi.write_readinto(${a[0]}, ${a[1]})`,
      'led.plot': () => `display.set_pixel(${a[0]}, ${a[1]}, 9)`,
      'led.unplot': () => `display.set_pixel(${a[0]}, ${a[1]}, 0)`,
      'music.playTone': () => (imp('import music'), `music.pitch(${a[0]}, ${a[1]})`),
      'pins.digitalReadPin': () => `${pinArg(0)}.read_digital()`,
      'pins.digitalWritePin': () => `${pinArg(0)}.write_digital(${a[1]})`,
      'pins.analogReadPin': () => `${pinArg(0)}.read_analog()`,
      'pins.analogWritePin': () => `${pinArg(0)}.write_analog(${a[1]})`,
      'pins.analogSetPeriod': () => `${pinArg(0)}.set_analog_period_microseconds(${a[1]})`,
      'pins.servoWritePin': () => `${helper('_servo_write')}(${pinArg(0)}, ${a[1]})`,
      'pins.servoSetPulse': () => `${helper('_servo_pulse')}(${pinArg(0)}, ${a[1]})`,
      'pins.setPull': () => {
        const p = pinArg(0)
        const mode = PULL[node.arguments.at(1)?.getText() ?? '']
        return mode ? `${p}.set_pull(${p}.${mode})` : flag(node, 'pins.setPull with a computed mode')
      },
      'pins.pulseIn': () => (imp('import machine'), `${helper('_pulse_in')}(${pinArg(0)}, ${a.slice(1).join(', ')})`),
      'pins.createBuffer': () => `bytearray(${a[0]})`,
      'pins.createBufferFromArray': () => `bytearray(${a[0]})`,
      'control.createBuffer': () => `bytearray(${a[0]})`,
      'pins.i2cWriteBuffer': () => `i2c.write(${a.join(', ')})`,
      'pins.i2cReadBuffer': () => `i2c.read(${a.join(', ')})`,
      'pins.i2cWriteNumber': () => (imp('import ustruct'), `${helper('_i2c_write_number')}(${a.join(', ')})`),
      'pins.i2cReadNumber': () => (imp('import ustruct'), `${helper('_i2c_read_number')}(${a.join(', ')})`),
      'pins.map': () => `${helper('_map')}(${a.join(', ')})`,
      'Math.map': () => `${helper('_map')}(${a.join(', ')})`,
      'serial.writeLine': () => `print(${a[0]})`,
      'serial.writeString': () => `print(${a[0]}, end="")`,
      'serial.writeNumber': () => `print(${a[0]}, end="")`,
      'Math.abs': () => `abs(${a[0]})`,
      'Math.min': () => `min(${a.join(', ')})`,
      'Math.max': () => `max(${a.join(', ')})`,
      'Math.round': () => `round(${a[0]})`,
      'Math.floor': () => (imp('import math'), `math.floor(${a[0]})`),
      'Math.ceil': () => (imp('import math'), `math.ceil(${a[0]})`),
      'Math.trunc': () => `int(${a[0]})`,
      'Math.idiv': () => `int(${operand(a[0])} / ${operand(a[1])})`,
      'Math.sqrt': () => (imp('import math'), `math.sqrt(${a[0]})`),
      'Math.pow': () => `(${operand(a[0])} ** ${operand(a[1])})`,
      'Math.sin': () => (imp('import math'), `math.sin(${a[0]})`),
      'Math.cos': () => (imp('import math'), `math.cos(${a[0]})`),
      'Math.tan': () => (imp('import math'), `math.tan(${a[0]})`),
      'Math.atan2': () => (imp('import math'), `math.atan2(${a[0]}, ${a[1]})`),
      'Math.log': () => (imp('import math'), `math.log(${a[0]})`),
      'Math.exp': () => (imp('import math'), `math.exp(${a[0]})`),
      'Math.constrain': () => `min(max(${a[0]}, ${a[1]}), ${a[2]})`,
      'Math.clamp': () => `min(max(${a[2]}, ${a[0]}), ${a[1]})`,
      'Math.randomRange': () => (imp('import random'), `random.randint(${a[0]}, ${a[1]})`),
      parseInt: () => `int(${a[0]})`,
      parseFloat: () => `float(${a[0]})`,
      'String.fromCharCode': () => `chr(${a[0]})`,
      'Math.random': () => (imp('import random'), 'random.random()'),
      'Math.randomBoolean': () => (imp('import random'), '(random.getrandbits(1) == 1)'),
      'Math.asin': () => (imp('import math'), `math.asin(${a[0]})`),
      'Math.acos': () => (imp('import math'), `math.acos(${a[0]})`),
      'Math.atan': () => (imp('import math'), `math.atan(${a[0]})`),
      'Buffer.create': () => `bytearray(${a[0]})`,
      'Buffer.fromArray': () => `bytearray(${a[0]})`,
      'Buffer.fromUTF8': () => `bytearray(str(${a[0]}).encode())`,
      // Background work and events: MicroPython on the micro:bit has no threads (README.MakeCode.md, 5.8).
      'control.inBackground': () => `${helper('_tasks', '_background')}(${a[0]})`,
      'control.runInBackground': () => `${helper('_tasks', '_background')}(${a[0]})`,
      'control.runInParallel': () => `${helper('_tasks', '_background')}(${a[0]})`,
      'basic.forever': () => `${helper('_forever')}(${a[0]})`,
      'loops.everyInterval': () => `${helper('_forever')}(${a[1]}, ${a[0]})`,
      'control.onEvent': () => `${helper('_events', '_on_event')}(${a[0]}, ${a[1]}, ${a[2]})`,
      'control.internalOnEvent': () => `${helper('_events', '_on_event')}(${a[0]}, ${a[1]}, ${a[2]})`,
      'control.raiseEvent': () => `${helper('_events', '_raise_event')}(${a[0]}, ${a[1]})`,
      'control.eventValue': () => `${helper('_events', '_event')}[0]`,
      'control.eventTimestamp': () => `${helper('_events', '_event')}[1]`,
      'pins.onPulsed': () => `${helper('_watch_pin', '_on_pulsed')}(${pinArg(0)}, ${a[1]}, ${a[2]})`,
      'pins.pulseDuration': () => `${helper('_events', '_event')}[1]`,
      'pins.setEvents': () => 'None',
      'input.onButtonPressed': () => `${helper('_on_button')}(${a[0]}, ${a[1]})`,
      'input.onGesture': () => `${helper('_on_gesture')}(${a[0]}, ${a[1]})`,
      'serial.onDataReceived': () => `${helper('_serial', '_on_serial')}(${a[0]}, ${a[1]})`,
      'radio.onReceivedString': () => `${helper('_radio', '_on_radio')}("string", ${a[0]})`,
      'radio.onReceivedNumber': () => `${helper('_radio', '_on_radio')}("number", ${a[0]})`,
      'radio.onReceivedValue': () => `${helper('_radio', '_on_radio')}("value", ${a[0]})`,
      'radio.onReceivedBuffer': () => `${helper('_radio', '_on_radio')}("buffer", ${a[0]})`,
      // serial: the micro:bit's UART (the USB serial until redirected)
      'serial.readString': () => `${helper('_serial', '_serial_read_string')}()`,
      'serial.readLine': () => `${helper('_serial', '_serial_read_until')}("\\n")`,
      'serial.readUntil': () => `${helper('_serial', '_serial_read_until')}(${a[0]})`,
      'serial.readBuffer': () => `${helper('_serial', '_serial_read_buffer')}(${a[0] ?? '0'})`,
      'serial.delimiters': () => a[0],
      'serial.redirect': () => `uart.init(baudrate=${a[2] ?? '115200'}, tx=${pinArg(0)}, rx=${pinArg(1)})`,
      'serial.redirectToUSB': () => 'uart.init(115200)',
      'serial.setBaudRate': () => `uart.init(baudrate=${a[0]})`,
      'serial.setRxBufferSize': () => 'None',
      'serial.setTxBufferSize': () => 'None',
      'serial.setWriteLinePadding': () => 'None',
      'serial.writeValue': () => `print(str(${a[0]}) + ":" + str(${a[1]}))`,
      'serial.writeNumbers': () => `print(",".join([str(x) for x in ${a[0]}]))`,
      // music
      'music.beat': () => `${helper('_beat')}(${a[0] ?? '1'})`,
      'music.tempo': () => `${helper('_beat', '_tempo')}[0]`,
      'music.setTempo': () => `${helper('_beat', '_set_tempo')}(${a[0]})`,
      'music.changeTempoBy': () => `${helper('_beat', '_set_tempo')}(_tempo[0] + ${a[0]})`,
      'music.rest': () => `sleep(${a[0]})`,
      'music.ringTone': () => (imp('import music'), `music.pitch(int(${a[0]}), -1, wait=False)`),
      'music.stopAllSounds': () => (imp('import music'), 'music.stop()'),
      'music.stopMelody': () => (imp('import music'), 'music.stop()'),
      'music.noteFrequency': () => a[0],
      'music.setVolume': () => `set_volume(${a[0]})`,
      'pins.analogSetPitchPin': () => `${helper('_pitch_pin', '_set_pitch_pin')}(${pinArg(0)})`,
      'pins.analogPitch': () => (
        imp('import music'),
        `music.pitch(int(${a[0]}), int(${a[1]}), pin=${helper('_pitch_pin')}[0])`
      ),
      // basic, led, images
      'basic.showLeds': () => `display.show(${helper('_image')}(${a[0]}))`,
      'basic.plotLeds': () => `display.show(${helper('_image')}(${a[0]}))`,
      'basic.showArrow': () => `display.show(Image.ALL_ARROWS[${a[0]}])`,
      'images.createImage': () => `${helper('_image')}(${a[0]})`,
      'images.createBigImage': () => `${helper('_image')}(${a[0]})`,
      'images.iconImage': () => a[0],
      'images.arrowImage': () => `Image.ALL_ARROWS[${a[0]}]`,
      'led.toggle': () => `${helper('_led_toggle')}(${a[0]}, ${a[1]})`,
      'led.point': () => `(display.get_pixel(${a[0]}, ${a[1]}) > 0)`,
      'led.pointBrightness': () => `int(display.get_pixel(${a[0]}, ${a[1]}) * 255 / 9)`,
      'led.stopAnimation': () => 'None',
      'led.setBrightness': () => 'None',
      'led.setDisplayMode': () => 'None',
      'led.brightness': () => '255',
      // control
      'control.dmesg': () => 'None',
      'control.hardwareVersion': () => '"2"',
      'control.ramSize': () => '131072',
      'control.deviceName': () => '"micro:bit"',
      'control.deviceSerialNumber': () => (
        imp('import machine'),
        'int.from_bytes(machine.unique_id()[:4], "little")'
      ),
      'control.reset': () => (imp('import machine'), 'machine.reset()'),
      'control.getConfigValue': () => a[1] ?? '0',
      // pins, input
      'pins.sizeOf': () => (imp('import ustruct'), `ustruct.calcsize(${a[0]})`),
      'pins.pushButton': () => `${pinArg(0)}.set_pull(${pinArg(0)}.PULL_UP)`,
      'pins.setAudioPin': () => 'None',
      'input.magneticForce': () => {
        const axis = /^Dimension\.(\w+)$/.exec(node.arguments.at(0)?.getText() ?? '')?.[1]
        if (axis === 'X' || axis === 'Y' || axis === 'Z') return `compass.get_${axis.toLowerCase()}()`
        return 'compass.get_field_strength()'
      },
      'input.compassHeading': () => 'compass.heading()',
      'input.calibrateCompass': () => 'compass.calibrate()',
      'input.temperature': () => 'temperature()',
      'input.lightLevel': () => 'display.read_light_level()',
      'input.soundLevel': () => 'microphone.sound_level()',
      'input.logoIsPressed': () => 'pin_logo.is_touched()',
      'input.pinIsPressed': () => `${pinArg(0)}.is_touched()`,
      'input.isGesture': () => `accelerometer.is_gesture(${a[0]})`,
      // radio: micro:bit MicroPython's radio, not MakeCode's packet format
      'radio.sendString': () => `${helper('_radio')}().send(str(${a[0]}))`,
      'radio.sendNumber': () => `${helper('_radio')}().send(str(${a[0]}))`,
      'radio.sendValue': () => `${helper('_radio')}().send(str(${a[0]}) + ":" + str(${a[1]}))`,
      'radio.sendBuffer': () => `${helper('_radio')}().send_bytes(bytes(${a[0]}))`,
      'radio.setGroup': () => `${helper('_radio')}().config(group=int(${a[0]}))`,
      'radio.setTransmitPower': () => `${helper('_radio')}().config(power=min(7, int(${a[0]})))`,
      'radio.setFrequencyBand': () => `${helper('_radio')}().config(channel=int(${a[0]}))`,
      'console.log': () => `print(${a.join(', ')})`,
      'console.error': () => `print(${a.join(', ')})`,
      'console.warn': () => `print(${a.join(', ')})`,
      'console.logValue': () => `print(str(${a[0]}) + ": " + str(${a[1]}))`,
    }
    // The neopixel extension, which many extensions build on: MicroPython's neopixel module.
    const neopixelApi: Record<string, () => string> = {
      'neopixel.create': () => `${helper('_neopixel', '_neopixel_create')}(${pinArg(0)}, ${a[1]}, ${a[2] ?? '1'})`,
      'neopixel.colors': () => a[0],
      'neopixel.rgb': () => `${helper('_rgb')}(${a.join(', ')})`,
      'neopixel.hsl': () => `${helper('_hsl')}(${a.join(', ')})`,
    }
    if (!options.dependencies?.neopixel && Object.prototype.hasOwnProperty.call(neopixelApi, name)) {
      return neopixelApi[name]()
    }
    if (Object.prototype.hasOwnProperty.call(api, name)) return api[name]()
    const shimmed = shimCalls.get(name)
    if (shimmed && shimmed.ns !== mainNs) return nativeCall(shimmed, a, `${currentFunction} -> ${name}`)

    if (ts.isPropertyAccessExpression(callee)) {
      const obj = callee.expression.getText()
      const method = callee.name.text
      if (obj === mainNs) return `${pyName(snake(method))}(${a.join(', ')})`
      const dep = dependencyOf(obj)
      if (dep) return `${dep}.${pyName(snake(method))}(${a.join(', ')})`
      if (RUNTIME_NAMESPACES.test(obj)) return flag(node, `no MicroPython mapping for ${name}`)
      const target = expr(callee.expression)
      const methods: Record<string, () => string> = {
        getNumber: () => (imp('import ustruct'), `${helper('_buf_get')}(${target}, ${a.join(', ')})`),
        setNumber: () => (imp('import ustruct'), `${helper('_buf_set')}(${target}, ${a.join(', ')})`),
        push: () => `${target}.append(${a[0]})`,
        pop: () => `${target}.pop()`,
        shift: () => `${target}.pop(0)`,
        unshift: () => `${target}.insert(0, ${a[0]})`,
        removeAt: () => `${target}.pop(${a[0]})`,
        indexOf: () =>
          isString(callee.expression) ? `${target}.find(${a[0]})` : `${helper('_index_of')}(${target}, ${a[0]})`,
        charAt: () => `${target}[${a[0]}]`,
        charCodeAt: () => `ord(${target}[${a[0]}])`,
        substr: () => `${target}[${a[0]}:${a[0]} + ${a[1] ?? `len(${target})`}]`,
        substring: () => `${target}[${a[0]}:${a[1] ?? ''}]`,
        slice: () => `${target}[${a[0] ?? ''}:${a[1] ?? ''}]`,
        split: () => `${target}.split(${a[0]})`,
        toUpperCase: () => `${target}.upper()`,
        toLowerCase: () => `${target}.lower()`,
        includes: () => `(${a[0]} in ${target})`,
        join: () => `${a[0] ?? '","'}.join([str(x) for x in ${target}])`,
        toString: () => `str(${target})`,
        trim: () => `${target}.strip()`,
        // an Image (images.createImage)
        showImage: () => `display.show(${target})`,
        plotImage: () => `display.show(${target})`,
        scrollImage: () => `display.show(${target})`,
        plotFrame: () => `display.show(${target}.crop(int(${a[0]}) * 5, 0, 5, 5))`,
        showFrame: () => `display.show(${target}.crop(int(${a[0]}) * 5, 0, 5, 5))`,
      }
      if (Object.prototype.hasOwnProperty.call(methods, method)) return methods[method]()
      // A method of a variable of the extension's own code (another extension's namespace has no symbol here).
      const symbol = checker.getSymbolAtLocation(callee.expression)
      const VALUE = ts.SymbolFlags.Variable | ts.SymbolFlags.Property
      if (symbol && symbol.flags & VALUE && symbol.declarations?.some((d) => !d.getSourceFile().isDeclarationFile)) {
        return `${target}.${pyAttr(method)}(${a.join(', ')})`
      }
    }
    if (ts.isIdentifier(callee)) {
      // Functions are snake_case in Python; a variable or parameter that holds one keeps its name.
      const symbol = checker.getSymbolAtLocation(callee)
      const named = symbol && symbol.flags & ts.SymbolFlags.Variable ? callee.text : snake(callee.text)
      return `${pyName(named)}(${a.join(', ')})`
    }
    return flag(node, `call to ${name} (another extension or an unknown API)`)
  }

  // ------------------------------------------------------------------------------------- statements

  /**
   * Names a function declares (parameters, `let`/`const`, nested functions), not looking into nested ones.
   * @param fn - the declaration to look into
   * @returns its local variable names
   */
  const localNames = (fn: TS.SignatureDeclaration): Set<string> => {
    const locals = new Set(fn.parameters.map((p) => p.name.getText()))
    const names = (b: TS.BindingName): void => {
      if (ts.isIdentifier(b)) locals.add(b.text)
      else for (const el of b.elements) if (!ts.isOmittedExpression(el)) names(el.name)
    }
    const visit = (n: TS.Node): void => {
      if (ts.isVariableDeclaration(n)) names(n.name)
      if (ts.isFunctionDeclaration(n) && n !== fn && n.name) locals.add(n.name.text)
      if (!ts.isFunctionLike(n) || n === fn) ts.forEachChild(n, visit)
    }
    visit(fn)
    return locals
  }
  /**
   * Names a function assigns to (`x = `, `x += `, `x++`), not looking into nested functions.
   * @param fn - the declaration to look into
   * @returns the variable names it assigns
   */
  const assignedNames = (fn: TS.SignatureDeclaration): string[] => {
    const out = new Set<string>()
    const visit = (n: TS.Node): void => {
      if (ts.isBinaryExpression(n) && ASSIGN[n.operatorToken.kind] && ts.isIdentifier(n.left)) out.add(n.left.text)
      if (isIncDec(n) && ts.isIdentifier(n.operand)) out.add(n.operand.text)
      if (!ts.isFunctionLike(n) || n === fn) ts.forEachChild(n, visit)
    }
    visit(fn)
    return [...out]
  }

  const stmts = (list: readonly TS.Statement[], ind: string, out: string[]): void => {
    const before = out.length
    for (const s of list) stmt(s, ind, out)
    if (out.length === before) out.push(`${ind}pass`)
  }
  const body = (node: TS.Statement, ind: string, out: string[]): void =>
    stmts(ts.isBlock(node) ? node.statements : [node], ind, out)
  const loopBody = (node: TS.Statement, ind: string, out: string[]): void => {
    breakTargets.push('loop')
    body(node, ind, out)
    breakTargets.pop()
  }

  /**
   * One statement; the nested `def`s its closures need come first.
   * @param s - the statement
   * @param ind - its indentation
   * @param out - the lines to append to
   */
  const stmt = (s: TS.Statement, ind: string, out: string[]): void => {
    const savedIndent = currentIndent
    const savedPending = pendingDefs
    currentIndent = ind
    pendingDefs = []
    const lines: string[] = []
    statement(s, ind, lines)
    out.push(...pendingDefs, ...lines)
    pendingDefs = savedPending
    currentIndent = savedIndent
  }

  const varStatement = (list: TS.VariableDeclarationList, ind: string, out: string[]): void => {
    for (const d of list.declarations) {
      if (!ts.isIdentifier(d.name)) {
        // `[a, b] = list` and `{a, b: c} = object`, without defaults or rest
        const pattern = d.name
        const simple = pattern.elements.every(
          (el) =>
            ts.isOmittedExpression(el) ||
            (ts.isIdentifier(el.name) &&
              !el.initializer &&
              !el.dotDotDotToken &&
              (!el.propertyName || ts.isIdentifier(el.propertyName))),
        )
        if (!d.initializer || !simple) {
          out.push(`${ind}${flag(d, 'destructuring declaration')}`)
          continue
        }
        const temp = `_t${++tempCount}`
        out.push(`${ind}${temp} = ${strip(expr(d.initializer))}`)
        pattern.elements.forEach((el, i) => {
          if (ts.isOmittedExpression(el) || !ts.isIdentifier(el.name)) return
          const from = ts.isArrayBindingPattern(pattern)
            ? `${temp}[${i}]`
            : `${temp}.${pyAttr((el.propertyName as TS.Identifier | undefined)?.text ?? el.name.text)}`
          out.push(`${ind}${pyName(el.name.text)} = ${from}`)
        })
        continue
      }
      out.push(`${ind}${pyName(d.name.text)} = ${d.initializer ? strip(expr(d.initializer)) : 'None'}`)
    }
  }
  const expressionStatement = (x: TS.Expression, ind: string, out: string[]): void => {
    if (ts.isBinaryExpression(x) && ASSIGN[x.operatorToken.kind]) {
      const target = strip(expr(x.left))
      let value = strip(expr(x.right))
      // MakeCode buffers keep the low 8 bits of what is stored; bytearray would raise instead.
      if (ts.isElementAccessExpression(x.left) && x.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        value = `(${value}) & 0xFF`
      }
      out.push(`${ind}${target} ${ASSIGN[x.operatorToken.kind]} ${value}`)
      return
    }
    if (isIncDec(x)) {
      out.push(`${ind}${strip(expr(x.operand))} ${x.operator === ts.SyntaxKind.PlusPlusToken ? '+=' : '-='} 1`)
      return
    }
    if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.CommaToken) {
      // `i++, j--` (a for loop's increment): one statement each
      expressionStatement(x.left, ind, out)
      expressionStatement(x.right, ind, out)
      return
    }
    if (inGenerator && ts.isCallExpression(x) && /^(basic\.pause|music\.rest)$/.test(x.expression.getText())) {
      // In the background a pause lets the rest of the program run (HELPERS._tasks).
      const ms = x.arguments.at(0)
      const value = !ms ? '0' : ts.isNumericLiteral(ms) ? ms.text : `int(${strip(expr(ms))})`
      out.push(`${ind}yield ${value}`)
      return
    }
    out.push(`${ind}${strip(expr(x))}`)
  }

  const statement = (s: TS.Statement, ind: string, out: string[]): void => {
    const e = (n: TS.Expression): string => strip(expr(n))
    const I = `${ind}    `
    if (ts.isBlock(s)) return stmts(s.statements, ind, out)
    if (ts.isEmptyStatement(s)) return
    if (ts.isVariableStatement(s)) return varStatement(s.declarationList, ind, out)
    if (ts.isExpressionStatement(s)) return expressionStatement(s.expression, ind, out)
    if (ts.isReturnStatement(s)) return void out.push(`${ind}return${s.expression ? ` ${e(s.expression)}` : ''}`)
    if (ts.isBreakStatement(s)) {
      // Python has no break out of an if/elif chain: only a break that ends a case is dropped (see switch).
      if (s.label) return void out.push(`${ind}${flag(s, 'labelled break')}`)
      if (breakTargets.at(-1) !== 'loop') return void out.push(`${ind}${flag(s, 'break inside a switch case')}`)
      return void out.push(`${ind}break`)
    }
    if (ts.isContinueStatement(s)) return void out.push(`${ind}continue`)
    if (ts.isIfStatement(s)) {
      out.push(`${ind}if ${e(s.expression)}:`)
      body(s.thenStatement, I, out)
      let els = s.elseStatement
      while (els && ts.isIfStatement(els)) {
        const condition = els.expression
        out.push(`${ind}elif ${guarded(() => e(condition))}:`)
        body(els.thenStatement, I, out)
        els = els.elseStatement
      }
      if (els) {
        out.push(`${ind}else:`)
        body(els, I, out)
      }
      return
    }
    // In the background a loop that does not always pause gives the board back once a turn, at its top.
    const turn = (loop: TS.Statement): void => {
      const pauses = (ts.isBlock(loop) ? loop.statements : [loop]).some(
        (x) =>
          ts.isExpressionStatement(x) &&
          ts.isCallExpression(x.expression) &&
          /^(basic\.pause|music\.rest)$/.test(x.expression.expression.getText()),
      )
      if (inGenerator && !pauses) out.push(`${I}yield 0`)
    }
    if (ts.isWhileStatement(s)) {
      out.push(`${ind}while ${guarded(() => e(s.expression))}:`)
      turn(s.statement)
      return loopBody(s.statement, I, out)
    }
    if (ts.isDoStatement(s)) {
      out.push(`${ind}while True:`)
      turn(s.statement)
      loopBody(s.statement, I, out)
      out.push(`${I}if not (${guarded(() => e(s.expression))}):`, `${I}    break`)
      return
    }
    if (ts.isForOfStatement(s)) {
      const init = s.initializer
      const v = ts.isVariableDeclarationList(init) ? init.declarations.at(0)?.name.getText() : init.getText()
      out.push(`${ind}for ${pyName(v ?? '_')} in ${e(s.expression)}:`)
      return loopBody(s.statement, I, out)
    }
    if (ts.isForStatement(s)) {
      // for (let i = A; i < B; i++) -> for i in range(A, B)
      const d = s.initializer && ts.isVariableDeclarationList(s.initializer) ? s.initializer.declarations[0] : null
      const v = d?.name.getText()
      const c = s.condition
      const inc = s.incrementor?.getText().replace(/\s+/g, ' ')
      if (
        d?.initializer &&
        c &&
        ts.isBinaryExpression(c) &&
        c.left.getText() === v &&
        (c.operatorToken.kind === ts.SyntaxKind.LessThanToken ||
          c.operatorToken.kind === ts.SyntaxKind.LessThanEqualsToken) &&
        (inc === `${v}++` || inc === `++${v}` || inc === `${v} += 1`)
      ) {
        const end = c.operatorToken.kind === ts.SyntaxKind.LessThanToken ? e(c.right) : `${e(c.right)} + 1`
        out.push(`${ind}for ${pyName(v)} in range(${e(d.initializer)}, ${end}):`)
        return loopBody(s.statement, I, out)
      }
      if (s.initializer) {
        if (ts.isVariableDeclarationList(s.initializer)) varStatement(s.initializer, ind, out)
        else expressionStatement(s.initializer, ind, out)
      }
      const condition = s.condition
      out.push(`${ind}while ${condition ? guarded(() => e(condition)) : 'True'}:`)
      loopBody(s.statement, I, out)
      if (s.incrementor) {
        hoistBlocked++
        expressionStatement(s.incrementor, I, out)
        hoistBlocked--
      }
      warnings.push(
        `${currentFunction}: a for loop became a while loop; \`continue\` inside it would skip the increment`,
      )
      return
    }
    if (ts.isSwitchStatement(s)) {
      // A break before the end of a case: the if/elif chain goes inside a loop that runs once, so it can leave.
      const inner = (kind: TS.SyntaxKind): boolean =>
        s.caseBlock.clauses.some((clause) =>
          clause.statements.some((x, i) => {
            if (kind === ts.SyntaxKind.BreakStatement && i === clause.statements.length - 1 && ts.isBreakStatement(x))
              return false
            let found = false
            const visit = (n: TS.Node): void => {
              if (n.kind === kind && !(n as TS.BreakStatement).label) found = true
              if (!found && !ts.isIterationStatement(n, false) && !ts.isSwitchStatement(n) && !ts.isFunctionLike(n))
                ts.forEachChild(n, visit)
            }
            visit(x)
            return found
          }),
        )
      const wrap = inner(ts.SyntaxKind.BreakStatement) && !inner(ts.SyntaxKind.ContinueStatement)
      const subject = e(s.expression)
      const at = wrap ? I : ind
      const C = wrap ? `${I}    ` : I
      if (wrap) out.push(`${ind}while True:`)
      let first = true
      let pending: string[] = []
      for (const clause of s.caseBlock.clauses) {
        if (ts.isCaseClause(clause)) pending.push(`${subject} == ${guarded(() => e(clause.expression))}`)
        if (!clause.statements.length) continue // falls through to the next case
        const last = clause.statements.length - 1
        const statements = clause.statements.filter(
          (x, i) => !ts.isBreakStatement(x) || (wrap && i !== last && !x.label),
        )
        if (ts.isDefaultClause(clause)) out.push(first ? `${at}if True:` : `${at}else:`)
        else out.push(`${at}${first ? 'if' : 'elif'} ${pending.join(' or ')}:`)
        breakTargets.push(wrap ? 'loop' : 'switch')
        stmts(statements, C, out)
        breakTargets.pop()
        first = false
        pending = []
      }
      if (wrap) out.push(`${I}break`)
      return
    }
    if (ts.isTryStatement(s)) {
      out.push(`${ind}try:`)
      body(s.tryBlock, I, out)
      if (s.catchClause) {
        const v = s.catchClause.variableDeclaration?.name
        out.push(`${ind}except Exception${v && ts.isIdentifier(v) ? ` as ${pyName(v.text)}` : ''}:`)
        body(s.catchClause.block, I, out)
      }
      if (s.finallyBlock) {
        out.push(`${ind}finally:`)
        body(s.finallyBlock, I, out)
      }
      return
    }
    if (ts.isThrowStatement(s)) {
      const thrown = s.expression
      const message =
        ts.isNewExpression(thrown) && /^(Error|TypeError|RangeError)$/.test(thrown.expression.getText())
          ? (thrown.arguments ?? []).map((x) => strip(expr(x))).join(', ')
          : `str(${e(thrown)})`
      return void out.push(`${ind}raise Exception(${message})`)
    }
    if (ts.isFunctionDeclaration(s)) return func(s, ind, out)
    if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isEnumDeclaration(s)) return
    out.push(`${ind}${flag(s, `statement kind ${ts.SyntaxKind[s.kind]}`)}`)
  }

  // ------------------------------------------------------------------------------------- functions and blocks

  /**
   * Python parameters. After one with a default every parameter needs one: TypeScript allows `(a = 1, b)`.
   * @param params - the TypeScript parameters
   * @returns the Python parameters
   */
  function paramList(params: readonly TS.ParameterDeclaration[]): string[] {
    let defaulted = false
    return params.map((p, i) => {
      let n = ts.isIdentifier(p.name) ? pyName(p.name.text) : `_arg${i}`
      if (!ts.isIdentifier(p.name)) flag(p, 'destructuring parameter')
      if (p.dotDotDotToken) return `*${n}`
      if (p.initializer) n = `${n}=${strip(expr(p.initializer))}`
      else if (p.questionToken || defaulted) n = `${n}=None`
      defaulted ||= n.includes('=')
      return n
    })
  }

  /**
   * MakeCode's text for a default (`DigitalPin.P1`, `PybitDir.FW`, `50`) as Python and as a menu value.
   * @param type - the parameter's type
   * @param defl - the default as written
   * @returns the default as Python and as a menu value
   */
  const defaultValue = (type: string, defl: string): { python: string; menu: string } => {
    const pin = PIN(defl)
    if (pin) return { python: pin, menu: pin.slice(3) }
    const member = defl.split('.').pop() ?? defl
    const v = enumValues[type]?.[member]
    if (v !== undefined) return { python: typeof v === 'number' ? String(v) : pyString(v), menu: String(v) }
    if (/^-?\d+(\.\d+)?$/.test(defl)) return { python: defl, menu: defl }
    if (defl === 'true' || defl === 'false') return { python: defl === 'true' ? 'True' : 'False', menu: defl }
    return { python: pyString(defl.replace(/^"|"$/g, '')), menu: defl }
  }

  const usedOpcodes = new Set<string>()
  const addBlock = (fn: TS.FunctionDeclaration, attrs: Attrs, source: string, callName: string): void => {
    const fnName = fn.name?.text ?? ''
    const args: Record<string, BoardArgument> = {}
    const placeholder: Record<string, string> = {}
    // MakeCode binds %name to the parameter of that name; a name that matches none takes the next parameter not
    // named in the text (some extensions rely on this).
    const named = [...source.replace(/\\%/g, '').matchAll(/[%$](\w+)/g)].map((m) => m[1])
    const pnames = fn.parameters.map((p) => p.name.getText())
    const free = pnames.filter((n) => !named.includes(n))
    const alias: Record<string, string> = {}
    for (const n of named) {
      const next = pnames.includes(n) ? undefined : free.shift()
      if (next) alias[n] = next
    }
    const shown = new Set([...named.filter((n) => pnames.includes(n)), ...Object.values(alias)])
    const fixed: Record<string, string> = {}
    for (const p of fn.parameters) {
      const pname = p.name.getText()
      const key = snake(pname)
        .toUpperCase()
        .replace(/[^A-Z0-9_]/g, '_')
      const type = p.type ? p.type.getText() : 'number'
      const defl = attrs[`${pname}.defl`] ?? (p.initializer ? p.initializer.getText() : undefined)
      if (!shown.has(pname)) {
        // not in the block text: MakeCode passes the default
        fixed[pname] = defl !== undefined ? defaultValue(type, defl).python : 'None'
        continue
      }
      placeholder[pname] = key
      if (attrs[`${pname}.shadow`] === 'colorNumberPicker') {
        args[key] = { type: 'color', default: '#ff0000' }
      } else if (menus[type]) {
        const first = menus[type].items?.[0]?.value
        const value = defl !== undefined ? defaultValue(type, defl).menu : first
        args[key] = { type: 'string', menu: type }
        if (value !== undefined) args[key].default = value
      } else if (type === 'boolean') {
        args[key] = { type: 'boolean' }
      } else if (type === 'string') {
        args[key] = { type: 'string', default: defl !== undefined ? defl.replace(/^"|"$/g, '') : '' }
      } else {
        const n = defl !== undefined ? Number(defl) : 0
        args[key] = { type: 'number', default: Number.isFinite(n) ? n : 0 }
        const min = Number(attrs[`${pname}.min`])
        const max = Number(attrs[`${pname}.max`])
        if (min === 0 && (max === 255 || max === 1023)) Object.assign(args[key], { min, max })
      }
    }
    for (const [n, p] of Object.entries(alias)) placeholder[n] = placeholder[p]
    const text = blockText(source, placeholder)
    const ret = fn.type ? fn.type.getText() : 'void'
    const callArgs = fn.parameters.map((p) => {
      const pname = p.name.getText()
      if (pname in fixed) return fixed[pname]
      const key = placeholder[pname]
      if (args[key].type === 'color') return `\${${key}|hex}`
      return args[key].menu ? `\${${key}:field}` : `\${${key}}`
    })
    let opcode = fnName.replace(/\W/g, '_')
    while (usedOpcodes.has(opcode)) opcode += '_'
    usedOpcodes.add(opcode)
    const block: BoardBlock = {
      opcode,
      blockType: ret === 'boolean' ? 'boolean' : ret === 'void' ? 'command' : 'reporter',
      text,
      python: { code: `${moduleName}.${callName}(${callArgs.join(', ')})`, imports: [`import ${moduleName}`] },
    }
    if (block.blockType !== 'command') block.python.order = 'FUNCTION_CALL'
    if (Object.keys(args).length) block.arguments = args
    blocks.push({ block, group: attrs.group ?? '', weight: Number(attrs.weight ?? 0) || 0 })
    blockTexts[opcode] = { key: `${mainNs}.${fnName}|block`, placeholder }
  }

  const categoryId = `mc${mainNs.replace(/[^A-Za-z0-9]/g, '')}`
  const hats: BoardBlock[] = []
  /** Driver lines after the functions: one `when_<event>` per hat, which the hat's condition calls. */
  const whenLines: string[] = []

  /**
   * An event function (`irCallBack(handler)`) as a hat. The program's `repeat()` asks the driver's
   * `when_<event>(...)` each turn; the first time it registers a handler that notes the event (HELPERS._when).
   * @param fn - the function
   * @param attrs - its annotations
   * @param py - its Python name
   * @returns why it is not a hat, or null when it became one
   */
  const addHat = (fn: TS.FunctionDeclaration, attrs: Attrs, py: string): string | null => {
    const handlers = fn.parameters.filter(isFunctionParam)
    if (handlers.length !== 1) return 'it takes more than one handler'
    const source = attrs.block ?? ''
    const fnName = fn.name?.text ?? ''
    const args: Record<string, BoardArgument> = {}
    const placeholder: Record<string, string> = {}
    const callArgs: string[] = []
    const params: string[] = []
    for (const p of fn.parameters) {
      if (isFunctionParam(p)) continue
      const pname = p.name.getText()
      const type = p.type ? p.type.getText() : 'number'
      const defl = attrs[`${pname}.defl`] ?? (p.initializer ? p.initializer.getText() : undefined)
      params.push(pyName(pname))
      const shown = new RegExp(`[%$]${pname}\\b`).test(source)
      // A hat's menu is written out: a pin menu lists the micro:bit's pins.
      const pinMenu = PIN_MENUS[type]
      const items = pinMenu ? pinMenu.pins.map((n) => ({ text: `P${n}`, value: String(n) })) : menus[type]?.items
      if (shown && items?.length) {
        const key = snake(pname)
          .toUpperCase()
          .replace(/[^A-Z0-9_]/g, '_')
        placeholder[pname] = key
        const literal = (value: string): string =>
          /^pin\d+$/.test(value) || /^-?\d+(\.\d+)?$/.test(value) ? value : pyString(value)
        args[key] = {
          type: 'menu',
          options: items.map((item) => ({ text: item.text, value: item.value, python: literal(item.value) })),
        }
        callArgs.push(`\${${key}:item}`)
      } else if (defl !== undefined) {
        callArgs.push(defaultValue(type, defl).python)
      } else {
        return `its ${pname} (${type}) is not a menu: a hat only takes choices from a menu`
      }
    }
    // The handler's place in the text, if it has one, says nothing.
    const handler = handlers[0].name.getText()
    const text = blockText(source.replace(new RegExp(`[%$]${handler}\\b`, 'g'), ''), placeholder)
    let opcode = `event_${categoryId}_${fnName.replace(/\W/g, '_')}`
    while (usedOpcodes.has(opcode)) opcode += '_'
    usedOpcodes.add(opcode)
    const at = fn.parameters.indexOf(handlers[0])
    const registerArgs = fn.parameters.map((p, i) => (i === at ? 'h' : pyName(p.name.getText())))
    whenLines.push(
      '',
      '',
      `def when_${py}(${params.join(', ')}):`,
      `    return ${helper('_when')}((${[pyString(py), ...params].join(', ')},), lambda h: ${py}(${registerArgs.join(', ')}))`,
    )
    const hat: BoardBlock = {
      opcode,
      blockType: 'hat',
      text,
      python: {
        hat: {
          kind: 'poll',
          name: `on_${moduleName}_${snake(fnName).replace(/[^a-z0-9_]/g, '_')}`,
          condition: `${moduleName}.when_${py}(${callArgs.join(', ')})`,
          imports: [`import ${moduleName}`],
        },
      },
    }
    if (Object.keys(args).length) hat.arguments = args
    hats.push(hat)
    blockTexts[opcode] = { key: `${mainNs}.${fnName}|block`, placeholder }
    return null
  }

  const wantsBlock = (fn: TS.FunctionDeclaration, attrs: Attrs, ind: string): boolean =>
    ind === '' && attrs.blockHidden !== 'true' && attrs.deprecated !== 'true' && !fn.parameters.some(isFunctionParam)

  const func = (fn: TS.FunctionDeclaration, ind: string, out: string[]): void => {
    if (!fn.name) return void out.push(`${ind}${flag(fn, 'function without a name')}`)
    const name = fn.name.text
    const py = pyName(snake(name))
    const savedFunction = currentFunction
    const savedGenerator = inGenerator
    inGenerator = false
    currentFunction = `${mainNs}.${name}`
    const attrs = annotations(ts, fn)
    const params = paramList(fn.parameters).join(', ')
    out.push('', `${ind}def ${py}(${params}):`)
    const I = `${ind}    `
    const before = flagged.length
    const argNames = fn.parameters.map((p) => pyName(p.name.getText()))
    if (attrs.shim) {
      // MakeCode binds this function to C++; here it calls the native module of the C++ route.
      out.push(`${I}return ${nativeCall({ ns: mainNs, fn, shim: attrs.shim }, argNames, currentFunction)}`)
    } else if (!fn.body) {
      out.push(`${I}${flag(fn, 'declared without a body or a C++ shim')}`)
    } else {
      const outer = new Set(scopes.flatMap((s) => [...s]))
      const locals = localNames(fn)
      const assigned = assignedNames(fn).filter((v) => !locals.has(v))
      const globals = assigned.filter((v) => moduleVars.has(v) && !outer.has(v))
      const nonlocals = assigned.filter((v) => outer.has(v))
      if (globals.length) out.push(`${I}global ${globals.map(pyName).join(', ')}`)
      if (nonlocals.length) out.push(`${I}nonlocal ${nonlocals.map(pyName).join(', ')}`)
      const savedTargets = breakTargets
      breakTargets = []
      const savedBlocked = hoistBlocked
      hoistBlocked = 0
      scopes.push(locals)
      stmts(fn.body.statements, I, out)
      scopes.pop()
      hoistBlocked = savedBlocked
      breakTargets = savedTargets
    }
    if (fn.parameters.some(isFunctionParam)) {
      const handler = fn.parameters.find(isFunctionParam)?.type as TS.FunctionTypeNode | undefined
      const values = (handler?.parameters ?? []).map((p) => p.name.getText())
      let reason: string | null = null
      if (ind !== '') reason = 'it is not at the top of the namespace'
      else if (!attrs.block) reason = 'it has no block'
      else if (attrs.blockHidden === 'true' || attrs.deprecated === 'true') reason = 'its block is hidden'
      else if (flagged.length > before) reason = 'part of it is not translated'
      else reason = addHat(fn, attrs, py)
      events.push({
        name: currentFunction,
        block: attrs.block ?? '',
        hat: reason === null ? (hats.at(-1)?.opcode ?? null) : null,
        reason,
        values,
      })
    }
    if (flagged.length === before && ind === '' && !attrs.shim) translated.push(currentFunction)
    if (attrs.block && wantsBlock(fn, attrs, ind)) addBlock(fn, attrs, attrs.block, py)
    inGenerator = savedGenerator
    currentFunction = savedFunction
  }

  // ------------------------------------------------------------------------------------- walk the extension

  const bodyLines: string[] = []
  for (const n of own) {
    for (const s of n.body.statements) {
      if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) moduleVars.add(d.name.getText())
    }
  }
  for (const n of own) {
    if (n.sf.isDeclarationFile) {
      // Functions MakeCode implements in C++: the driver calls the native module, the block calls the driver.
      for (const s of n.body.statements) {
        if (!ts.isFunctionDeclaration(s) || !s.name) continue
        if (!annotations(ts, s).shim) continue
        currentFunction = `${mainNs} (module level)`
        func(s, '', bodyLines)
      }
      continue
    }
    bodyLines.push('')
    for (const s of n.body.statements) {
      currentFunction = `${mainNs} (module level)`
      if (ts.isEnumDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) continue
      if (ts.isModuleDeclaration(s)) continue
      if (ts.isFunctionDeclaration(s)) func(s, '', bodyLines)
      else if (ts.isClassDeclaration(s)) {
        bodyLines.push(flag(s, `class ${s.name?.text ?? ''} (classes are not translated yet)`))
      } else stmt(s, '', bodyLines)
    }
  }
  // Statements outside any namespace run when MakeCode starts the program; they are not part of a driver.
  for (const sf of codeFiles) {
    const loose = sf.statements.filter(
      (s) =>
        !ts.isModuleDeclaration(s) &&
        !ts.isEnumDeclaration(s) &&
        !ts.isInterfaceDeclaration(s) &&
        !ts.isTypeAliasDeclaration(s) &&
        !ts.isEmptyStatement(s),
    )
    if (loose.length) {
      warnings.push(`${fileName(sf)}: ${loose.length} statements outside a namespace are left out of the driver`)
    }
  }

  const category = {
    id: categoryId,
    name: nsAttrs.block ?? mainNs,
    color1: colourOf(nsAttrs.color),
    color2: '',
    color3: '',
  }
  category.color2 = shade(category.color1, 0.9)
  category.color3 = shade(category.color1, 0.8)

  const parts: DriverParts = {
    imports: [...imports].sort(),
    helpers: Object.keys(HELPERS).filter((h) => helpers.has(h)),
    body: [...enumLines, ...bodyLines, ...whenLines],
  }
  const py = [...parts.imports]
  for (const h of parts.helpers) py.push('', '', HELPERS[h])
  py.push(...parts.body)

  return {
    namespace: mainNs,
    moduleName,
    category,
    blocks,
    hats,
    menus,
    python: py.join('\n'),
    parts,
    blockTexts,
    menuTexts,
    translated,
    flagged,
    native,
    events,
    warnings: [...new Set(warnings)],
  }
}
