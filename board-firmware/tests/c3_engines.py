# board: SPOTPEARC3
# Engines on the C3 header (spotpear_engines through the board API, docs/design-engines-and-packs.md):
# pins by silk name or GPIO, numbered I2C/UART/SPI/PWM instances, pin claims and conflicts, the
# implicit I2C #1 on the board default, the buzzer as a sound output, tones and notes.
import machine
import spotpear as sp
import spotpear_engines as eng

# ---- pins: silk names, GPIO numbers, header only ---------------------------------------------------
print("PIN_MAP", sorted(sp.PIN_MAP.items()))
print("PIN_NAMES", sorted(sp.PIN_NAMES.items()))
print("pin_gpio", sp.pin_gpio("IO6"), sp.pin_gpio("io21"), sp.pin_gpio(5), sp.pin_gpio("5"), sp.pin_gpio(3), "name", sp.pin_name(20))
for bad in (6, 0, "IO3", "GPIO6", 99):
    try:
        sp.pin_gpio(bad)
    except RuntimeError as e:
        print("pin_gpio(%r) RuntimeError: %s" % (bad, e))
print("engines idle", sp.engines())

# ---- I2C #1: implicit on the board default, explicit on other pins, #2 is software -----------------
bus = sp.i2c()
print("implicit i2c", type(bus).__name__, bus.id, bus.sda.id, bus.scl.id, bus.freq, "same", sp.i2c(1) is bus)
print("claims", sp.engines())
sp.enable_i2c(1, "IO1", "IO7", 400)
bus2 = sp.i2c(1)
print("re-enabled", bus2 is not bus, bus2.sda.id, bus2.scl.id, bus2.freq, "newest", machine.I2C.instances[-1] is bus2)
sp.enable_i2c(2, 4, 3)
print("i2c #2", type(sp.i2c(2)).__name__, sp.i2c(2).id, sp.i2c(2).sda.id, sp.i2c(2).scl.id)
print("claims", sp.engines())
machine.I2C.presets[0] = {"regs": {0x76: {0xD0: 0x58}, 0x38: {}}}
sp.enable_i2c(1, "IO6", "IO7")
print("i2c_scan", sp.i2c_scan(1), "write", sp.i2c_write(1, 0x76, "0xF4 0x27"), sp.i2c(1).log[-1], "read", sp.i2c_read(1, 0x76, 2), repr(sp.i2c_read(1, 0x76, 0)))
machine.I2C.presets.pop(0)
for n in (3, 0):
    try:
        sp.i2c(n)
    except RuntimeError as e:
        print("i2c(%d) RuntimeError: %s" % (n, e))

# ---- conflicts: a pin belongs to one engine ------------------------------------------------------
try:
    sp.enable_uart(1, "IO6", "IO7")
except RuntimeError as e:
    print("uart on the I2C pins RuntimeError:", e)
try:
    sp.enable_i2c(3, "IO6", "IO6")
except RuntimeError as e:
    print("same pin twice RuntimeError:", e)
print("nothing half-claimed", sp.engines())

# ---- disable releases the pins and the object -----------------------------------------------------
sp.disable("i2c", 2)
print("after disable", sp.engines())

# ---- UART #1 is UART1 on any pins; UART #2 is UART0 (the console pads) -----------------------------
u = sp.enable_uart(1, "IO20", "IO21", 9600)
print("uart #1", u.id, u.baudrate, u.tx, u.rx_pin, "same", sp.uart(1) is u)
u.rx = b"hi\nthere"
print("uart_write", sp.uart_write(1, "ok"), u.written, "readline", sp.uart_readline(1), sp.uart_readline(1), sp.uart_readline(1))
print("uart_read", sp.uart_read(1), "any", sp.uart_any(1))
try:
    sp.uart(2)
except RuntimeError as e:
    print("uart(2) RuntimeError:", e)
try:
    sp.enable_uart(3, "IO6", "IO7")
except RuntimeError as e:
    print("enable_uart(3) RuntimeError:", e)
sp.disable("uart", 1)
sp.disable("i2c", 1)
print("all released", sp.engines())

# ---- SPI on the C3 is software (the display owns SPI2) ---------------------------------------------
s = sp.enable_spi(1, "IO6", "IO7", "IO1")
print("spi #1", type(s).__name__, s.id, s.sck.id, s.mosi.id, s.miso.id, s.baudrate)
s2 = sp.enable_spi(2, "IO20", "IO21", None, 4000000)
print("spi #2 no miso", s2.baudrate, sp.spi(2) is s2)
# SoftSPI needs a MISO pin: the bus reads its MOSI pin back, which stays an output, also after an init()
mosi = s2.mosi
print("spi #2 MOSI", mosi.id, "out", mosi.mode == machine.Pin.OUT, "sck", s2.sck.id, "miso", s2.miso.id)
s2.init(polarity=1, phase=1)
print("spi #2 after init: MOSI out", mosi.mode == machine.Pin.OUT, "written", sp.spi_write(2, 7), s2.written)
print("spi_write", sp.spi_write(1, "0x01 2 ff"), s.written, "spi_read", sp.spi_read(1, 3))
print("claims", sp.engines())
sp.disable("spi", 1)
sp.disable("spi", 2)

# ---- PWM #n on a pin: duty 0..1023, frequency in Hz -----------------------------------------------
p = sp.enable_pwm(1, "IO21", 2000)
print("pwm #1", p.pin.id, p.freq(), p.duty_u16(), "same", sp.pwm(1) is p)
print("pwm_set", sp.pwm_set(1, 512), sp.pwm_set(1, 1023, 500), sp.pwm_set(1, 2000), sp.pwm_freq(1, 50), p.log)
try:
    sp.set_pin(3, 1)  # the Pins block on the same pad (logical 3 = GPIO21)
    print("set_pin on a PWM engine pin: allowed, engine object", p.alive)
except RuntimeError as e:
    print("set_pin RuntimeError:", e)
sp.disable("pwm", 1)
print("pwm released", not p.alive, sp.engines())

# ---- buzzer: a sound output; tones and notes ---------------------------------------------------
print("sound_output before", sp.sound_output())
try:
    sp.play_tone(440, 10)
except RuntimeError as e:
    print("play_tone without output RuntimeError:", e)
b = sp.enable_buzzer(1, "IO1")
print("buzzer", type(b).__name__, b.gpio, "output", sp.sound_output_name(), "engines", sp.engines())
sp.play_tone(440, 10)
pw = machine.PWM.instances[-1]
print("tone pwm pin", pw.pin.id, "log", pw.log)
sp.play_note("A4", 5)
sp.play_note("C#5", 5)
sp.play_note("R", 5)
print("note log", [x for x in pw.log if x[0] == "freq"], "rest kept quiet", pw.log[-1])
print("note_frequency", sp.note_frequency("C4"), sp.note_frequency("A4"), sp.note_frequency("Bb3"), sp.note_frequency("f#5"), sp.note_frequency("-"))
sp.set_volume(50)
sp.tone_start(1000)
print("volume 50 duty", pw.duty_u16(), "freq", pw.freq())
sp.set_volume(0)
sp.tone_start(1000)
print("volume 0 duty", pw.duty_u16())
sp.tone_stop()
print("stopped duty", pw.duty_u16())

# ---- routing: a second buzzer, select by kind and number, packs register their own ------------------
sp.enable_buzzer(2, "IO6")
print("still #1", sp.sound_output_name())
sp.set_sound_output("buzzer", 2)
print("now #2", sp.sound_output_name())
sp.set_sound_output("buzzer:1")
print("by text", sp.sound_output_name())
try:
    sp.set_sound_output("i2s", 1)
except RuntimeError as e:
    print("set_sound_output RuntimeError:", e)


class FakeAmp:
    def __init__(self):
        self.log = []

    def tone(self, freq, ms):
        self.log.append(("tone", freq, ms))

    def set_volume(self, v):
        self.log.append(("volume", v))

    def start(self, rate, channels):
        self.log.append(("start", rate, channels))

    def write(self, buf):
        self.log.append(("write", len(buf)))
        return len(buf)

    def stop(self):
        self.log.append(("stop",))


amp = FakeAmp()
sp.register_sound_output("pack-amp", 1, amp)
print("registered, output unchanged", sp.sound_output_name(), sp.engines())
sp.set_sound_output("pack-amp", 1)
print("selected", sp.sound_output_name())
sp.play_tone(880, 20)
sp.set_volume(30)
sp.stop_all_sounds()
print("amp log", amp.log)
sp.disable("pack-amp", 1)
print("after disable", sp.sound_output_name())
sp.disable("buzzer", 2)
sp.disable("buzzer", 1)
print("no outputs", sp.sound_output_name(), sp.engines())
