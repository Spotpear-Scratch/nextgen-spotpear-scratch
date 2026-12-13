# LED on GPIO5: the schematic wires the anode to 3V3 and the cathode through R9 to the pin, so the
# LED is on when the pin is low; the pin must come up high (off) when the module takes it over.
import machine
import led

print("polarity active_high", led.ACTIVE_HIGH, "levels", led._level(True), led._level(False))
print("before", 5 in machine.Pin.levels)
print("set(1) ->", led.set(1), "pin", machine.Pin.levels[5], "created", machine.Pin.created[-1])
print("set(0) ->", led.set(0), "pin", machine.Pin.levels[5])
print("on ->", led.on(), machine.Pin.levels[5], "off ->", led.off(), machine.Pin.levels[5])
print("toggle ->", led.toggle(), machine.Pin.levels[5], led.toggle(), machine.Pin.levels[5], "value", led.value())
# a fresh module takes the pin over in the off state (value= in the constructor), never low first
led._led = None
led._state = False
machine.Pin.levels.pop(5)
led.off()
print("fresh module: created", machine.Pin.created[-1], "pin", machine.Pin.levels[5])
