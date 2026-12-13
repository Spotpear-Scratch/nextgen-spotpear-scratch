# Audio power rails: CODEC_EN (GPIO18, pulled up: codecs on at power-up) and the NS4150B CTRL
# (GPIO46, pulled down: amplifier muted) with the levels power.py drives.
import machine
import time
import power

sleeps = []
time.on_sleep.append(sleeps.append)

print("defaults", power.codec_powered(), power.amplifier_on(), "pins", power.LDO_EN_PIN, power.PA_EN_PIN)
print("codec_power(True) ->", power.codec_power(True), "pin", machine.Pin.levels[18],
      "created", machine.Pin.created[-1], "sleeps", sleeps)
print("codec_power(False) ->", power.codec_power(False), "pin", machine.Pin.levels[18])
print("codec_power(True) again ->", power.codec_power(True), "sleeps", sleeps)
print("amplifier(True) ->", power.amplifier(True), "pin", machine.Pin.levels[46], "created", machine.Pin.created[-1])
print("amplifier(False) ->", power.amplifier(False), "pin", machine.Pin.levels[46])
power.all_off()
print("all_off", machine.Pin.levels[18], machine.Pin.levels[46], power.codec_powered(), power.amplifier_on())
power.amplifier(True)
machine.log.clear()
power.lightsleep(5)
print("lightsleep: pa", machine.Pin.levels[46], machine.log)
machine.log.clear()
power.deepsleep(7)
print("deepsleep:", machine.Pin.levels[18], machine.Pin.levels[46], machine.log)
