/**
 * The ESP32 target: the same extension's driver for the SpotPear ESP32 boards. The translator writes Python for the
 * micro:bit (`from microbit import *`, pin objects, `i2c.write`...); here that driver is put together again with
 * ESP32 stand-ins for the micro:bit names it uses, built on `machine` and on the SpotPear firmware (`spotpear`:
 * the board's pin numbers in `PIN_MAP`; `spotpear_engines`: I2C, UART and SPI on the header with the board's
 * defaults). What the board does not have raises a clear error when it is used, and the blocks that reach it are
 * listed with the reason (`unavailable`). README.MakeCode.md, section 5.9.
 */
import type { BoardBlocks } from '@spotpear/boards'
import { HELPERS } from './translator'
import type { DriverParts } from './translator'
import type { FlaggedItem } from './types'

/** The SpotPear ESP32 boards an imported pack also attaches to. */
export const ESP32_BOARDS = ['spotpear-c3-minitv-144', 'spotpear-s3-amoled-143', 'spotpear-s3-lcd-128-box']

/**
 * A helper's ESP32 text: the micro:bit one with its micro:bit parts exchanged.
 * @param name - the helper's key
 * @param pairs - [micro:bit text, ESP32 text]
 * @returns the ESP32 text
 */
const swap = (name: string, pairs: [string, string][]): string =>
  pairs.reduce((text, [from, to]) => {
    if (!text.includes(from)) throw new Error(`esp32.ts: the helper ${name} no longer contains ${from}`)
    return text.replace(from, to)
  }, HELPERS[name])

/**
 * The micro:bit's pins on an ESP32 board: a pin number from a block's menu is the board's (its manifest's pin id,
 * spotpear.PIN_MAP), and the pin object has the micro:bit's methods.
 */
const PINS_HELPER = `_pin_objects = {}


class _Pin:
    # A pin of the board with the micro:bit's pin methods: read_digital() is machine.Pin's value(), write_analog()
    # a PWM duty of 0..1023, read_analog() the ADC as 0..1023.
    PULL_UP = machine.Pin.PULL_UP
    PULL_DOWN = machine.Pin.PULL_DOWN
    NO_PULL = -1

    def __init__(self, number, gpio):
        self.number = number
        self.gpio = gpio
        self._pull = -1
        self._pwm = None
        self._period = 20000

    def _release(self):
        if self._pwm is not None:
            self._pwm.deinit()
            self._pwm = None

    def input(self):
        self._release()
        if self._pull == -1:
            return machine.Pin(self.gpio, machine.Pin.IN)
        return machine.Pin(self.gpio, machine.Pin.IN, self._pull)

    def output(self):
        self._release()
        return machine.Pin(self.gpio, machine.Pin.OUT)

    def read_digital(self):
        return self.input().value()

    def write_digital(self, value):
        self.output().value(1 if value else 0)

    def read_analog(self):
        self._release()
        return machine.ADC(machine.Pin(self.gpio), atten=machine.ADC.ATTN_11DB).read_u16() >> 6

    def write_analog(self, value):
        if self._pwm is None:
            self._pwm = machine.PWM(machine.Pin(self.gpio), freq=max(1, 1000000 // self._period))
        self._pwm.duty_u16(max(0, min(1023, int(value))) * 65535 // 1023)

    def set_analog_period(self, ms):
        self.set_analog_period_microseconds(int(ms) * 1000)

    def set_analog_period_microseconds(self, us):
        self._period = max(1, int(us))
        if self._pwm is not None:
            self._pwm.freq(max(1, 1000000 // self._period))

    def set_pull(self, pull):
        self._pull = pull
        self.input()

    def get_pull(self):
        return self._pull

    def is_touched(self):
        return machine.TouchPad(machine.Pin(self.gpio)).read() > 40000


def _pin(p):
    # A pin, a pin's number from a block's menu (the board's numbering) or MakeCode's event id of a pin (100 + n).
    if isinstance(p, _Pin):
        return p
    if isinstance(p, int):
        n = p - 100 if p >= 100 else p
        gpio = spotpear.PIN_MAP.get(n)
        if gpio is None:
            raise ValueError("pin %d: this board's pins are %s" % (n, sorted(spotpear.PIN_MAP)))
        if gpio not in _pin_objects:
            _pin_objects[gpio] = _Pin(n, gpio)
        return _pin_objects[gpio]
    raise ValueError("%r is not a pin of this board" % (p,))`

/** Helpers whose micro:bit text does not run on an ESP32, and the ESP32 helpers they need in addition. */
const ESP32_HELPERS: Partial<Record<string, { text: () => string; needs?: string[] }>> = {
  _tasks: {
    // machine.Timer callbacks run as MicroPython schedules them, as run_every's do on the micro:bit.
    text: () =>
      swap('_tasks', [
        [
          `try:
    from microbit import run_every as _run_every
except ImportError:
    _run_every = None`,
          `def _run_every(fn, ms):
    timer = machine.Timer(-1)
    timer.init(mode=machine.Timer.PERIODIC, period=ms, callback=lambda t: fn())
    _scheduled.append(timer)

`,
        ],
      ]),
  },
  _pins: { text: () => PINS_HELPER },
  _watch_pin: {
    text: () =>
      swap('_watch_pin', [
        ['(pin if isinstance(pin, int) else _PINS.index(pin))', '(pin if isinstance(pin, int) else pin.number)'],
      ]),
  },
  _pulse_in: {
    text: () => swap('_pulse_in', [['machine.time_pulse_us(pin,', 'machine.time_pulse_us(_pin(pin).input(),']]),
    needs: ['_pins'],
  },
  _servo_write: { text: () => HELPERS._servo_write.replace(/pin\./g, '_pin(pin).'), needs: ['_pins'] },
  _servo_pulse: { text: () => HELPERS._servo_pulse.replace(/pin\./g, '_pin(pin).'), needs: ['_pins'] },
  _pitch_pin: { text: () => swap('_pitch_pin', [['[pin0]', '[None]']]) },
  _on_button: {
    // The firmware counts presses but does not give a button's live state: A+B is both pressed since last time.
    text: () =>
      swap('_on_button', [
        [
          'now = button_a.is_pressed() and button_b.is_pressed()',
          'now = button_a.was_pressed() and button_b.was_pressed()',
        ],
      ]),
  },
  _neopixel: {
    text: () => swap('_neopixel', [['neopixel.NeoPixel(pin,', 'neopixel.NeoPixel(_pin(pin).output(),']]),
    needs: ['_pins'],
  },
}

/** The micro:bit names the ESP32 driver stands in for, and what they become. */
interface Standin {
  /** Where the driver uses it. */
  use: RegExp
  /** Its ESP32 Python. */
  text: string
  /** Why the parts of the driver that use it do not work here (null: it works). */
  missing: ((m: RegExpExecArray) => string) | null
}

const missingObject = `class _Missing:
    # What the micro:bit has and this board does not: using it raises an error that says so.
    def __init__(self, what):
        self._what = what

    def __getattr__(self, name):
        raise RuntimeError(self._what + ": not on this board")

    def __call__(self, *args, **kwargs):
        raise RuntimeError(self._what + ": not on this board")`

const MISSING: [string, string][] = [
  ['accelerometer', "the micro:bit's accelerometer"],
  ['compass', "the micro:bit's compass"],
  ['microphone', "the micro:bit's microphone"],
  ['speaker', "the micro:bit's speaker switch"],
  ['pin_logo', "the micro:bit's touch logo"],
  ['audio', "the micro:bit's audio module"],
  ['Image', "the micro:bit's LED pictures (Image)"],
  ['set_volume', "the micro:bit's volume"],
  ['panic', "the micro:bit's panic()"],
]

const STANDINS: Standin[] = [
  ...MISSING.map(([name, what]): Standin => ({
    use: new RegExp(`(?<![\\w.])${name}\\b`),
    text: `${name} = _Missing(${JSON.stringify(what)})`,
    missing: () => `uses ${what}, which this board does not have`,
  })),
  {
    use: /(?<![\w.])sleep\(/,
    text: `def sleep(ms):
    utime.sleep_ms(int(ms))`,
    missing: null,
  },
  {
    use: /(?<![\w.])running_time\(/,
    text: `def running_time():
    return utime.ticks_ms()`,
    missing: null,
  },
  {
    use: /(?<![\w.])temperature\(/,
    text: `def temperature():
    import esp32
    return int(esp32.mcu_temperature())`,
    missing: null,
  },
  {
    use: /(?<![\w.])reset\(/,
    text: `def reset():
    machine.reset()`,
    missing: null,
  },
  {
    use: /(?<![\w.])i2c\./,
    text: `class _I2C:
    # The micro:bit's i2c on I2C #1 of the board (the header pins it has by default, or as enabled).
    def _bus(self):
        return spotpear_engines.i2c(1)

    def init(self, freq=100000, sda=None, scl=None):
        if sda is not None and scl is not None:
            spotpear_engines.enable_i2c(1, _pin(sda).gpio, _pin(scl).gpio, freq)

    def scan(self):
        return self._bus().scan()

    def read(self, addr, n, repeat=False):
        return self._bus().readfrom(addr, n, not repeat)

    def write(self, addr, buf, repeat=False):
        self._bus().writeto(addr, buf, not repeat)


i2c = _I2C()`,
    missing: null,
  },
  {
    use: /(?<![\w.])spi\./,
    text: `class _SPI:
    # The micro:bit's spi on SPI #1 of the board, on the pins spi.init() names.
    def _bus(self):
        return spotpear_engines.spi(1)

    def init(self, baudrate=1000000, bits=8, mode=0, sclk=None, mosi=None, miso=None):
        if sclk is not None and mosi is not None:
            spotpear_engines.enable_spi(1, _pin(sclk).gpio, _pin(mosi).gpio,
                                        None if miso is None else _pin(miso).gpio, baudrate)

    def write(self, buf):
        self._bus().write(buf)

    def read(self, n, out=0):
        return self._bus().read(n, out)

    def write_readinto(self, out, into):
        self._bus().write_readinto(out, into)


spi = _SPI()`,
    missing: null,
  },
  {
    use: /(?<![\w.])uart\./,
    text: `class _UART:
    # The micro:bit's uart: the console (USB) until uart.init() names pins, then UART #1 of the board.
    def __init__(self):
        self._port = None

    def init(self, baudrate=9600, bits=8, parity=None, stop=1, tx=None, rx=None):
        if tx is None or rx is None:
            self._port = None
            return
        spotpear_engines.enable_uart(1, _pin(tx).gpio, _pin(rx).gpio, baudrate)
        self._port = spotpear_engines.uart(1)

    def _console(self, n=-1):
        import select
        import sys
        poll = select.poll()
        poll.register(sys.stdin, select.POLLIN)
        data = b""
        while (n < 0 or len(data) < n) and poll.poll(0):
            data += sys.stdin.buffer.read(1)
        return data

    def any(self):
        if self._port is None:
            return 0
        return self._port.any()

    def read(self, n=-1):
        if self._port is None:
            return self._console(n) or None
        return self._port.read() if n < 0 else self._port.read(n)

    def readline(self):
        return None if self._port is None else self._port.readline()

    def write(self, data):
        if self._port is None:
            import sys
            sys.stdout.write(data if isinstance(data, str) else str(data, "utf-8"))
        else:
            self._port.write(data)


uart = _UART()`,
    missing: null,
  },
  {
    use: /(?<![\w.])display\./,
    text: `class _Display:
    # Text and numbers the micro:bit scrolls on its 5x5 LEDs are written on the board's screen.
    def _text(self, value):
        spotpear.clear_screen(0)
        spotpear.display_text_at_position(str(value), 8, spotpear.SCREEN_HEIGHT // 2 - 10, 0xFFFFFF, 16)

    def scroll(self, text, delay=150, wait=True, loop=False, monospace=False):
        self._text(text)

    def show(self, value, delay=400, wait=True, loop=False, clear=False):
        if not isinstance(value, (str, int, float)):
            raise RuntimeError("display.show: pictures for the micro:bit's 5x5 LEDs: not on this board")
        self._text(value)

    def clear(self):
        spotpear.clear_screen(0)

    def on(self):
        # The micro:bit turns its LEDs off to use their pins; the screen here has pins of its own.
        pass

    def off(self):
        pass

    def is_on(self):
        return True

    def __getattr__(self, name):
        raise RuntimeError("display." + name + ": the micro:bit's 5x5 LEDs: not on this board")


display = _Display()`,
    missing: null,
  },
  {
    use: /(?<![\w.])display\.(set_pixel|get_pixel|read_light_level)\(/,
    text: '',
    missing: (m) => `uses display.${m[1]}, which needs the micro:bit's 5x5 LEDs`,
  },
  {
    use: /(?<![\w.])button_[ab]\b/,
    text: `class _Button:
    # The board's buttons by number: was_pressed() and get_presses() count the presses the firmware saw.
    def __init__(self, n):
        self._n = n

    def was_pressed(self):
        return spotpear.get_button(self._n, "pressed") == 1

    def get_presses(self):
        return spotpear.get_button(self._n, "pressed")

    def is_pressed(self):
        raise RuntimeError("is_pressed: the live state of a button: not on this board")


button_a = _Button(1)
button_b = _Button(2)`,
    missing: null,
  },
  {
    use: /(?<![\w.])button_[ab]\.is_pressed\(/,
    text: '',
    missing: () => "uses a button's live state (is_pressed), which this board's firmware does not give",
  },
  {
    use: /(?<![\w.])music\./,
    text: `class _Music:
    # Tones on the board's sound output; melodies are not played here.
    def pitch(self, frequency, duration=-1, pin=None, wait=True):
        if duration < 0:
            spotpear.tone_start(int(frequency))
        else:
            spotpear.play_tone(int(frequency), int(duration))

    def stop(self, pin=None):
        spotpear.tone_stop()

    def set_tempo(self, **settings):
        pass

    def __getattr__(self, name):
        raise RuntimeError("music." + name + ": not on this board")


music = _Music()`,
    missing: null,
  },
  {
    use: /(?<![\w.])music\.(?!pitch\(|stop\(|set_tempo\()(\w+)/,
    text: '',
    missing: (m) => `uses music.${m[1]}: on this board only music.pitch and music.stop`,
  },
  {
    use: /(?<![\w.])radio\./,
    text: `class _Radio:
    # The micro:bit's radio as the board's radio (ESP-NOW): it talks to other SpotPear boards, not to a micro:bit.
    def on(self):
        spotpear.radio_on()

    def off(self):
        spotpear.radio_off()

    def config(self, **settings):
        if "group" in settings:
            spotpear.radio_config(settings["group"])

    def send(self, text):
        spotpear.radio_send(str(text))

    def receive(self):
        return spotpear.radio_receive() or None

    def send_bytes(self, data):
        spotpear.radio_send(bytes(data))

    def receive_bytes(self):
        text = spotpear.radio_receive()
        return text.encode() if text else None


radio = _Radio()`,
    missing: null,
  },
  {
    use: /(?<![\w.])pin(\d+)\b/,
    text: '',
    missing: (m) =>
      `uses the micro:bit's pin P${m[1]} directly (wired for micro:bit hardware); this board has no such pin`,
  },
  {
    use: /__import__\("(\w+)"\)/,
    text: '',
    missing: (m) =>
      `calls the extension's C++ (native module ${m[1]}): it needs this board's native module, built when the extension is imported while the board runs a SpotPear firmware with the ESP32 runtime for MakeCode C++ (SpotPear ESP ABI)`,
  },
]

/** The ESP32 driver, and what in it does not work on the ESP32 boards. */
export interface Esp32Driver {
  driver: string
  /** The driver's top-level functions that do not work here, with why. */
  missing: Map<string, string>
}

/**
 * The driver's top-level `def`s and classes with their text.
 * @param text - the driver
 * @returns name -> text
 */
function topLevel(text: string): Map<string, string> {
  const defs = new Map<string, string>([[MODULE_LEVEL, '']])
  let current = MODULE_LEVEL
  for (const line of text.split('\n')) {
    const m = /^(?:def|class) (\w+)/.exec(line)
    if (m) defs.set((current = m[1]), '')
    else if (/^\S/.test(line)) current = MODULE_LEVEL
    defs.set(current, `${defs.get(current) ?? ''}${line}\n`)
  }
  return defs
}

/** The key of the driver's module-level code in `Esp32Driver.missing`: when it is there, nothing of the driver works. */
export const MODULE_LEVEL = '(module level)'

/**
 * The ESP32 driver of a translation.
 * @param parts - the micro:bit driver in parts (Translation.parts)
 * @param header - the comment lines at the top
 * @returns the driver and its functions that do not work on the ESP32 boards
 */
export function esp32Driver(parts: DriverParts, header: string[]): Esp32Driver {
  const helpers = new Set(parts.helpers)
  for (const h of parts.helpers) for (const need of ESP32_HELPERS[h]?.needs ?? []) helpers.add(need)
  const helperTexts = Object.keys(HELPERS)
    .filter((h) => helpers.has(h))
    .map((h) => ESP32_HELPERS[h]?.text() ?? HELPERS[h])
  const body = parts.body.join('\n')
  const code = [...helperTexts, body].join('\n')

  const missing = new Map<string, string>()
  const defs = topLevel(code)
  const globals = new Set([...code.matchAll(/^\s+global (.+)$/gm)].flatMap((m) => m[1].split(/\s*,\s*/)))
  const standins: string[] = []
  for (const standin of STANDINS) {
    if (!standin.use.test(code)) continue
    if (standin.text) standins.push(standin.text)
    if (!standin.missing) continue
    // Module-level code runs when the driver is imported: only using the thing there (`pin13.read_digital()`)
    // fails then; naming it (`ledPin = pin13`) makes the name stand for it in the functions that use it.
    const atImport = new RegExp(standin.use.source.replace(/\\b$/, '(?=\\s*[.(])'))
    const aliases = [...code.matchAll(/^(?:(\w+)|\s+(\w+)) *= *(.+)$/gm)]
      .filter(([, top, inner, value]) => (top || globals.has(inner)) && standin.use.test(value))
      .map(([, top, inner, value]): [RegExp, RegExpExecArray | null] => [
        new RegExp(`(?<![\\w.])${top || inner}\\b`),
        standin.use.exec(value),
      ])
    for (const [name, text] of defs) {
      if (missing.has(name)) continue
      const m =
        name === MODULE_LEVEL
          ? atImport.exec(text)
          : (standin.use.exec(text) ?? aliases.find(([alias]) => alias.test(text))?.[1] ?? null)
      if (m) missing.set(name, standin.missing(m))
    }
  }
  // A function that calls one that does not work does not work either.
  for (let grew = true; grew;) {
    grew = false
    for (const [name, text] of defs) {
      if (missing.has(name)) continue
      const callee = [...missing.keys()]
        .filter((n) => n !== MODULE_LEVEL)
        .find((n) => new RegExp(`(?<![\\w.])${n}\\(`).test(text))
      if (callee) {
        missing.set(name, missing.get(callee) ?? '')
        grew = true
      }
    }
  }
  const wired = [...code.matchAll(/(?<![\w.])pin(\d+)\b/g)].map((m) => Number(m[1]))
  if (wired.length) {
    standins.push(`class _Wired:
    # A micro:bit pin the extension uses directly (wired for micro:bit hardware).
    def __init__(self, n):
        self._n = n

    def __getattr__(self, name):
        raise RuntimeError("the micro:bit's pin P%d: not on this board" % self._n)`)
    for (const n of [...new Set(wired)].sort((x, y) => x - y)) standins.push(`pin${n} = _Wired(${n})`)
  }
  if (code.includes('__import__("')) {
    // The native modules are built per board by the editor (a firmware with the ESP32 runtime, SpotPear ESP ABI)
    // and uploaded with this driver; without one, the blocks that need it say why.
    standins.push(`def _native(module):
    try:
        return __import__(module)
    except ImportError as e:
        if "no module named" not in str(e):
            raise
        raise RuntimeError(module + ": the extension's C++ was not built for this board; it needs a SpotPear "
                           "firmware with the ESP32 runtime for MakeCode C++ (SpotPear ESP ABI), connected when the "
                           "extension is imported")`)
  }
  if (standins.some((t) => t.includes('= _Missing('))) standins.unshift(missingObject)
  // The stand-ins for i2c, spi and uart take pins in init(), as the board's pins.
  if (!helpers.has('_pins') && standins.some((t) => t.includes('_pin('))) helperTexts.unshift(PINS_HELPER)

  const imports = new Set(
    parts.imports.filter((line) => !['from microbit import *', 'import music', 'import radio'].includes(line)),
  )
  for (const line of ['import machine', 'import spotpear', 'import spotpear_engines', 'import utime'])
    imports.add(line)
  const py = [...header, '', ...[...imports].sort()]
  for (const text of standins) py.push('', '', text)
  for (const text of helperTexts) py.push('', '', text)
  py.push(body.replace(/__import__\("(\w+)"\)/g, '_native("$1")'))
  return { driver: `${py.join('\n').replace(/\n{3,}/g, '\n\n\n')}\n`, missing }
}

/**
 * The blocks that reach a function that does not work on a target, with why.
 * @param missing - the driver's functions that do not work, with why
 * @param moduleName - the driver's module name
 * @param blocks - the pack's blocks
 * @returns opcode -> why
 */
export function unavailableBlocks(
  missing: Map<string, string>,
  moduleName: string,
  blocks: BoardBlocks,
): Record<string, string> {
  const out: Record<string, string> = {}
  const all = [...blocks.categories.flatMap((c) => c.blocks), ...(blocks.hats ?? [])]
  const everything = missing.get(MODULE_LEVEL)
  for (const b of all) {
    if (typeof b !== 'object') continue
    if (everything) {
      out[b.opcode] = everything
      continue
    }
    // A hat's menu is written out in it (hats have no category menus), so a pin menu lists the micro:bit's pins.
    const pinMenu = Object.values(b.arguments ?? {}).some(
      (a) => a.options?.length && a.options.every((o) => typeof o === 'object' && /^P\d+$/.test(o.text)),
    )
    if (pinMenu) {
      out[b.opcode] = "its pin menu lists the micro:bit's pins (a hat's menu cannot follow the board)"
      continue
    }
    const code = b.python.code ?? b.python.hat?.condition ?? ''
    for (const [name, why] of missing) {
      if (code.includes(`${moduleName}.${name}(`)) {
        out[b.opcode] = why
        break
      }
    }
  }
  return out
}

/**
 * The flagged items of a target: one per function that does not work there.
 * @param missing - the driver's functions that do not work, with why
 * @returns one item per public function (helpers are left out), `where` naming the target
 */
export function missingItems(missing: Map<string, string>): FlaggedItem[] {
  return [...missing]
    .filter(([name]) => !name.startsWith('_'))
    .map(([name, reason]) => ({ name, where: 'ESP32', reason, code: '' }))
}
