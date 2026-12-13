# Engines on the S3 AMOLED (spotpear_engines through the board API): no header pads, so every
# enable_* raises; I2C #1 is the internal bus; the codec is the built-in sound output "codec #1";
# play_tone / set_volume route through it; a pack's output can take over and give it back.
import machine
import spotpear as sp

print("PIN_NAMES", sp.PIN_NAMES, "engines", sp.engines())
for name, call in (("pin_gpio", lambda: sp.pin_gpio("IO6")), ("pin_gpio(1)", lambda: sp.pin_gpio(1)), ("enable_i2c", lambda: sp.enable_i2c(2, 1, 2)),
                   ("enable_uart", lambda: sp.enable_uart(1, 1, 2)), ("enable_spi", lambda: sp.enable_spi(1, 1, 2)),
                   ("enable_pwm", lambda: sp.enable_pwm(1, 1)), ("enable_buzzer", lambda: sp.enable_buzzer(1, 1)),
                   ("i2c(2)", lambda: sp.i2c(2)), ("uart(1)", lambda: sp.uart(1))):
    try:
        call()
        print(name, "unexpectedly worked")
    except RuntimeError as e:
        print(name, "RuntimeError:", e)

bus = sp.i2c()
print("i2c(1) internal", sp.i2c(1) is bus, bus.id, bus.scl.id, bus.sda.id, bus.freq)

# ---- the codec is the sound output without any block -----------------------------------------------
print("sound output", sp.sound_output_name(), type(sp.sound_output()).__name__, "sampled", sp.sound_output().sampled)
print("engines", sp.engines())
sp.set_volume(80)
sp.play_tone(1000, 50)
tx = machine.I2S.instances[-1]
print("i2s tx", tx.id, tx.mode == machine.I2S.TX, tx.rate, "bytes >=", tx.bytes_written() >= 16000 * 4 * 50 // 1000)
print("codec volume", sp._volume, sp.codec_volume(70), sp._volume)
n0 = len(machine.I2S.instances)
sp.play_note("A4", 5)
sp.play_note("R", 5)
print("play_note reused i2s", len(machine.I2S.instances) == n0, "note_frequency", sp.note_frequency("A4"))
sp.tone_start(440)
sp.tone_stop()
sp.stop_all_sounds()
print("stopped: i2s released", sp._i2s_tx is None, "engines", sp.engines())

# ---- a pack's output takes over, disable gives the codec back ----------------------------------------
class Amp:
    def __init__(self):
        self.log = []

    def tone(self, freq, ms):
        self.log.append(("tone", freq, ms))

    def set_volume(self, v):
        self.log.append(("volume", v))


amp = sp.register_sound_output("amp", 1, Amp())
print("registered, codec stays", sp.sound_output_name())
sp.set_sound_output("amp", 1)
sp.play_tone(440, 10)
sp.set_volume(25)
print("amp", sp.sound_output_name(), amp.log, "codec untouched", sp._volume)
sp.set_sound_output("codec", 1)
print("back", sp.sound_output_name(), "codec volume follows", sp._volume)
sp.disable("amp", 1)
print("engines", sp.engines(), sp.sound_output_name())
