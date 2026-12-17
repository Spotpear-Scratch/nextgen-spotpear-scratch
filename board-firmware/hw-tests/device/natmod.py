# natmod suite (ESP32 boards): MakeCode extensions' C++ built for SpotPear ESP ABI 1, and a plain C
# native module, loaded from ARGS["dir"] (hwtest.py uploads them and removes them afterwards).
#   - the Pybit's IR.cpp with no receiver: ir_code() 0 after its 100 ms wait, read_pulse_in(1) -1
#   - a micro:bit pin the board does not have (P0) is refused with a RuntimeError
#   - DFRobot ds18b20 with no sensor: 40959 (the extension's own arithmetic on 0xFFFF)
#   - bsiever sen55 with no sensor: nan and "Device Status Error"
#   - MicroPython's features1 example (plain C)
# Pins: the IR receiver's micro:bit pin P9 and the ds18b20 pin P1 are both mapped to the board's
# header pin ARGS["pin"] (pulled up). Nothing may be connected there. Nothing drives an actuator.
import gc, os, sys, time

try:
    ARGS
except NameError:
    ARGS = {"dir": "/hwtest", "pin": 1, "sen55_i2c": None}


def R(k, v):
    print("RESULT", k, repr(v))


def err(e):
    return "%s: %s" % (type(e).__name__, e)


def timed(key, fn, *a):
    t = time.ticks_ms()
    try:
        v = fn(*a)
    except Exception as e:
        R(key + "_error", err(e))
        return
    R(key, v)
    R(key + "_ms", time.ticks_diff(time.ticks_ms(), t))


import spotpear
from machine import Pin

R("machine", os.uname().machine)
sys.path.insert(0, ARGS["dir"])
gc.collect()
f0 = gc.mem_free()
R("gc_free_before", f0)
pin = ARGS.get("pin")
old9 = spotpear.PIN_MAP.get(9)
try:
    if pin is not None:
        gpio = spotpear.PIN_MAP[pin]
        spotpear.PIN_MAP[9] = gpio
        Pin(gpio, Pin.IN, Pin.PULL_UP)
        try:
            import pybit_infrared

            timed("ir_code", pybit_infrared.ir_code)
            timed("read_pulse_in", pybit_infrared.read_pulse_in, 1)
        except Exception as e:
            R("pybit_error", err(e))
        try:
            import ds18b20

            try:
                ds18b20.temperature(0)
                R("pin_refusal", "no error")
            except Exception as e:
                R("pin_refusal", err(e))
            timed("ds18b20", ds18b20.temperature, pin)
        except Exception as e:
            R("ds18b20_error", err(e))
    try:
        import sen55

        i2c = ARGS.get("sen55_i2c")
        if i2c:
            import spotpear_engines

            R("sen55_enable_i2c", repr(spotpear_engines.enable_i2c(*i2c)))
        for f in ("temperature", "humidity", "product_name"):
            try:
                R("sen55_" + f, str(getattr(sen55, f)()))
                R("sen55_" + f + "_last_error", str(sen55.last_error()))
            except Exception as e:
                R("sen55_" + f + "_error", err(e))
    except Exception as e:
        R("sen55_error", err(e))
    try:
        import features1

        R("features1_names", sorted(n for n in dir(features1) if not n.startswith("_")))
        R("features1_fibonacci", features1.fibonacci(20))
        R("features1_add", features1.add(1, 2))
    except Exception as e:
        R("features1_error", err(e))
finally:
    if old9 is None:
        spotpear.PIN_MAP.pop(9, None)
    else:
        spotpear.PIN_MAP[9] = old9
    sys.path.remove(ARGS["dir"])
gc.collect()
R("heap_used", f0 - gc.mem_free())
print("DONE")
