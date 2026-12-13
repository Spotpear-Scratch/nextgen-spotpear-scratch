# board: SPOTPEARS3LCD128BOX
# The BOX drivers against the fake machine: the WS2812 LED, the power hold + amplifier, the battery ADC on GPIO1.
import machine
import time
import led
import power
import battery
import neopixel

print("led set(1) ->", led.set(1), neopixel.NeoPixel.instances[-1].pin, neopixel.NeoPixel.instances[-1].writes[-1])
print("led set(0) ->", led.set(0), neopixel.NeoPixel.instances[-1].writes[-1], "value", led.value())
print("led color ->", led.color(255, 0, 16), "toggle ->", led.toggle(), led.toggle(), neopixel.NeoPixel.instances[-1].writes[-1])

print("power defaults", power.held(), power.amplifier_on(), power.codec_powered(), "pins", power.HOLD_PIN, power.PA_EN_PIN)
print("hold(True) ->", power.hold(True), "pin", machine.Pin.levels[3], "created", machine.Pin.created[-1])
print("amplifier(True) ->", power.amplifier(True), "pin", machine.Pin.levels[46], "created", machine.Pin.created[-1])
print("amplifier(False) ->", power.amplifier(False), "pin", machine.Pin.levels[46])
power.amplifier(True)
machine.log.clear()
power.lightsleep(5)
print("lightsleep: pa", machine.Pin.levels[46], machine.log)
machine.log.clear()
power.deepsleep(7)
print("deepsleep:", machine.Pin.levels[46], machine.log)
print("power_off ->", power.power_off(), "hold", machine.Pin.levels[3], "pa", machine.Pin.levels[46])

b = battery.Battery()
print("adc pin", b._adc.pin, "atten", b._adc.atten, "stat", b._stat)
for uv in (2100000, 1950000, 1800000, 1650000):
    machine.ADC.uv = uv
    print("uv", uv, "->", b.voltage_mv(), "mV", b.voltage(), "V", b.percent(), "%")
print("charging (no STAT line)", b.is_charging(), "module api", battery.voltage_mv(), battery.percent(), battery.is_charging())
