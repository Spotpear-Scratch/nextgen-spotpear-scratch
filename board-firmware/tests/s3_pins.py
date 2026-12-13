# The S3 AMOLED board has no user pads: every pin function raises RuntimeError until PIN_MAP is
# filled in; with a mapping, PWM/ADC/touch go through machine.PWM / ADC / TouchPad.
import machine
import spotpear as sp

print("API_VERSION", sp.API_VERSION, "PIN_MAP", sp.PIN_MAP, "adc", sp.ADC_PINS, "touch gpios", sp.TOUCH_GPIOS[0], "..", sp.TOUCH_GPIOS[-1])
try:
    sp.require_api("1.1")
except RuntimeError as e:
    print("RuntimeError:", e)
print("require_api('1.0')", sp.require_api("1.0"))

for name, call in (("set_pin", lambda: sp.set_pin(1, 1)), ("set_pwm", lambda: sp.set_pwm(1, 512)),
                   ("read_pin", lambda: sp.read_pin(1)), ("read_analog", lambda: sp.read_analog(1)),
                   ("pin_touched", lambda: sp.pin_touched(1))):
    try:
        call()
        print(name, "unexpectedly worked")
    except RuntimeError as e:
        print(name, "RuntimeError:", str(e)[:70])

# ---- the PIN_MAP hook: a pad mapped to a touch-capable, ADC-capable GPIO --------------------------
sp.PIN_MAP[1] = 4
sp.PIN_MAP[2] = 21
sp.ADC_PINS = (1,)
print("set_pwm ->", sp.set_pwm(1, 1023), machine.PWM.instances[-1].pin, machine.PWM.instances[-1].duty_u16())
machine.Pin.set_level(4, 1)
print("read_pin(1)", sp.read_pin(1), "pwm released", not machine.PWM.instances[-1].alive)
machine.ADC.values[4] = 65535
print("read_analog(1)", sp.read_analog(1))
try:
    sp.read_analog(2)
except RuntimeError as e:
    print("read_analog(2) RuntimeError:", e)
machine.TouchPad.values[4] = 20000
print("pin_touched(1) idle", sp.pin_touched(1))
machine.TouchPad.values[4] = 60000
print("pin_touched(1) touched", sp.pin_touched(1), "pad", machine.TouchPad.instances[-1].pin)
try:
    sp.pin_touched(2)  # GPIO21 has no touch sensor
except RuntimeError as e:
    print("pin_touched(2) RuntimeError:", e)
try:
    sp.set_pin(3, 1)
except RuntimeError as e:
    print("set_pin(3) RuntimeError:", e)
sp.PIN_MAP.clear()
sp.ADC_PINS = ()

# ---- get_button returns 0/1 ints -------------------------------------------------------------------
sp.button_setup_event_handler()
v = sp.get_button(1)
print("get_button idle", v, type(v).__name__, sp.get_button(2), sp.get_button(3))
b = sp._button
machine.Pin.set_level(0, 0)
b.poll(1000)
b.poll(1040)
machine.Pin.set_level(0, 1)
b.poll(1100)
b.poll(1140)
b.poll(1500)
print("get_button(1) after click", sp.get_button(1), sp.get_button(1))
print("released once", sp.get_button(1, "released"), sp.get_button(1, "released"), "unknown", sp.get_button(1, "held"))
