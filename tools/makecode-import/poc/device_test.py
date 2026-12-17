# Proof-of-concept tests 2 and 3, run on a micro:bit V2 with the PoC firmware
# (tools/makecode-import/firmware, label mpyload) and these files on its filesystem:
#   ir_py.mpy           plain Python decoder, compiled by mpy-cross (test 2: bytecode .mpy)
#   ir_viper.mpy        viper decoder, Thumb machine code (test 2: native code from Python)
#   pybit_infrared.mpy  the Pybit's IR.cpp built by cpp/build_module.py (test 3: MakeCode C++)
#   pybit.mpy           the Pybit extension's TypeScript, imported by import.mjs
#
# Copy the modules with mb_upload.py (it checks each file), then:
#   mpremote connect /dev/ttyACM1 run device_test.py
# With the micro:bit in the Pybit, press keys on the IR remote during the "press keys" phases.
import gc
import utime

gc.collect()
print("free heap at start:", gc.mem_free())

results = {}


def load(name):
    gc.collect()
    before = gc.mem_free()
    t0 = utime.ticks_ms()
    try:
        mod = __import__(name)
    except Exception as e:
        print("import %s FAILED: %r" % (name, e))
        return None
    gc.collect()
    print("import %s: %d ms, %d bytes of heap" % (name, utime.ticks_diff(utime.ticks_ms(), t0), before - gc.mem_free()))
    return mod


def no_remote(name, fn):
    t0 = utime.ticks_ms()
    r = fn()
    ms = utime.ticks_diff(utime.ticks_ms(), t0)
    print("%s: ir_code() with no remote = %r after %d ms" % (name, r, ms))
    results[name] = (r == 0 and 90 <= ms <= 200)


def press_keys(name, fn, seconds=8):
    print("%s: press keys on the remote now (%d s)" % (name, seconds))
    end = utime.ticks_add(utime.ticks_ms(), seconds * 1000)
    seen = []
    while utime.ticks_diff(end, utime.ticks_ms()) > 0:
        r = fn()
        if r not in (0, 0xFFFF):
            seen.append(r)
            # NEC: the high byte of the command is the inverse of the low byte.
            ok = ((r >> 8) ^ (r & 0xFF)) == 0xFF
            print("  0x%04x key %d %s" % (r, r & 0xFF, "ok" if ok else "BAD CHECK"))
    print("%s: %d codes" % (name, len(seen)))


decoders = []

m = load("ir_py")
if m:
    print("ir_py bit loop: %.1f us per bit (budget 560 us)" % m.bit_loop_cost(500))
    decoders.append(("ir_py", m.ir_code))

m = load("ir_viper")
if m:
    print("ir_viper bit loop: %.2f us per bit" % m.bit_loop_cost(500))
    decoders.append(("ir_viper", m.ir_code))

m = load("pybit_infrared")
if m:
    print("pybit_infrared exports:", [n for n in dir(m) if not n.startswith("_")])
    decoders.append(("pybit_infrared (C++)", m.ir_code))

m = load("pybit")
if m:
    print("pybit exports:", len([n for n in dir(m) if not n.startswith("_")]), "names")

for name, fn in decoders:
    no_remote(name, fn)
for name, fn in decoders:
    press_keys(name, fn)

gc.collect()
print("free heap at end:", gc.mem_free())
print("no-remote checks:", results)
