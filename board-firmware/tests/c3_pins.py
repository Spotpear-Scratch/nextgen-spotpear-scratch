# board: SPOTPEARC3
# require_api and the pin functions of the C3 MiniTV (set_pin/set_pwm/read_pin/read_analog/
# pin_touched, get_button ints) against the fake machine.
import machine
import spotpear as sp

# ---- require_api ----------------------------------------------------------------------------------
print("API_VERSION", sp.API_VERSION, sp.api_version())
for spec in ("1.0", "1.0.0", "1"):
    try:
        print("require_api(%r) ->" % spec, sp.require_api(spec))
    except (RuntimeError, ValueError) as e:
        print("require_api(%r) %s: %s" % (spec, type(e).__name__, e))
for spec in ("1.4", "1.4.0", "1.0.1", "2.0", "0.9"):
    try:
        sp.require_api(spec)
        print("require_api(%r) unexpectedly passed" % spec)
    except RuntimeError as e:
        print("require_api(%r) RuntimeError: %s" % (spec, e))

# ---- set_pin: plain levels, pins 1..4 -> GPIO 1/6/21/20 -------------------------------------------
print("PIN_MAP", sorted(sp.PIN_MAP.items()), "invert", sp.PIN_INVERT, "adc", sp.ADC_PINS)
for n, gpio in ((1, 1), (2, 6), (3, 21), (4, 20)):
    sp.set_pin(n, 1)
    hi = machine.Pin.levels[gpio]
    sp.set_pin(n, 0)
    print("set_pin", n, "-> GPIO", gpio, "levels", hi, machine.Pin.levels[gpio])
sp.set_pin(5, 1)
print("set_pin 5 -> GPIO 7 (IO7)", machine.Pin.levels[7])
try:
    sp.set_pin(6, 1)
except RuntimeError as e:
    print("RuntimeError:", e)

# ---- set_pwm --------------------------------------------------------------------------------------
print("set_pwm ->", sp.set_pwm(2, 512), sp.set_pwm(2, 1023, 2000), sp.set_pwm(2, -5), sp.set_pwm(2, 5000))
pwm = machine.PWM.instances[-1]
print("pwm pin", pwm.pin, "instances", len(machine.PWM.instances), "log", pwm.log)
print("duty_u16 of 1023", [d for k, d in pwm.log if k == "duty_u16"][0], "of 512 (ctor)", 512 * 65535 // 1023)
sp.set_pin(2, 1)  # takes the pin back from PWM
print("pwm released", not pwm.alive, "gpio6 level", machine.Pin.levels[6], "tracked", sp._pwm)
sp.set_pwm(2, 100)
print("new pwm object", machine.PWM.instances[-1] is not pwm, "freq", machine.PWM.instances[-1].freq())
sp.PIN_INVERT = True
print("inverted duty ->", sp.set_pwm(2, 1023), machine.PWM.instances[-1].duty_u16())
sp.set_pin(2, 1)
print("inverted set_pin(2, 1) -> GPIO6", machine.Pin.levels[6])
sp.PIN_INVERT = False

# ---- read_pin -------------------------------------------------------------------------------------
machine.Pin.set_level(21, 1)
print("read_pin(3)", sp.read_pin(3), machine.Pin.created[-1])
machine.Pin.set_level(21, 0)
print("read_pin(3)", sp.read_pin(3))

# ---- read_analog: only pin 1 (GPIO1) has ADC1 -------------------------------------------------------
machine.ADC.values[1] = 65535
print("read_analog(1) full", sp.read_analog(1), "atten", machine.ADC.instances[-1].atten)
machine.ADC.values[1] = 32768
print("read_analog(1) half", sp.read_analog(1))
for n in (2, 3, 4):
    try:
        sp.read_analog(n)
    except RuntimeError as e:
        print("read_analog(%d) RuntimeError: %s" % (n, e))

# ---- pin_touched: no touch peripheral on the ESP32-C3 -----------------------------------------------
for n in (1, 9):
    try:
        sp.pin_touched(n)
    except RuntimeError as e:
        print("pin_touched(%d) RuntimeError: %s" % (n, e))

# ---- get_button returns 0/1 ints; the first call registers the interrupts -------------------------
# A generated program never calls board_setup() (only init_display()), so get_button() and
# set_button_callback() must arm K1 (GPIO8) and K2 (GPIO10) themselves, once.
print("irq pins before", sorted(machine.Pin.handlers.keys()))
print("get_button idle", sp.get_button(1), sp.get_button(2), sp.get_button(3))
print("irq pins after", sorted(machine.Pin.handlers.keys()))
pins = (sp._spbutton1, sp._spbutton2)
sp.set_button_callback(1, None)
print("registered once", (sp._spbutton1, sp._spbutton2) == pins)
# the pads float: internal pull-up, both edges (spotpear.BUTTON_PULL / BUTTON_EDGE)
BOTH = machine.Pin.IRQ_FALLING | machine.Pin.IRQ_RISING
print("pull-up idle levels", machine.Pin.levels[8], machine.Pin.levels[10],
      "edges", machine.Pin.handlers[8][0] == BOTH, machine.Pin.handlers[10][0] == BOTH)
import utime
def edge(gpio, level, wait=True):
    if wait:
        utime.sleep_ms(sp.BUTTON_DEBOUNCE_MS + 10)
    machine.Pin.set_level(gpio, level)
    machine.Pin.trigger(gpio)
# a press is the pad going to the active level (0): one "pressed" event, no "released"
edge(8, 0)
v = sp.get_button(1)
print("get_button(1) after press", v, type(v).__name__, sp.get_button(1), "released", sp.get_button(1, "released"))
# the release is the other change: one "released" event, no "pressed"
edge(8, 1)
print("after release: pressed", sp.get_button(1), "released", sp.get_button(1, "released"), sp.get_button(1, "released"))
# a bounce within BUTTON_DEBOUNCE_MS is ignored, whichever way it went
edge(8, 0)
edge(8, 1, wait=False)
edge(8, 0, wait=False)
print("press with bounce ->", sp.get_button(1), sp.get_button(1, "released"))
# an edge that ends in the same state (a glitch) is no event
edge(8, 0)
print("same-state edge ->", sp.get_button(1), sp.get_button(1, "released"))
edge(8, 1)
print("release after the glitch ->", sp.get_button(1), sp.get_button(1, "released"))
# K2 has its own state; an unknown event is never true
edge(10, 0)
print("K2 pressed", sp.get_button(2), "K1", sp.get_button(1), "unknown event", sp.get_button(2, "held"))
