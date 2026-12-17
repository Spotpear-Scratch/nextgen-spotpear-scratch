# abi suite (ESP32 boards): the SpotPear ESP ABI marker, spotpear_abi, and two native modules that
# call through the firmware's function table: strprobe (the last entries of ABI 1: strspn, strcspn,
# strpbrk, strtok) and shimprobe (CODAL pin objects, float arithmetic in the module). hwtest.py has
# uploaded the modules to ARGS["dir"]; it removes them afterwards. Nothing else is written.
import gc, os, sys

try:
    ARGS
except NameError:
    ARGS = {"dir": "/hwtest"}


def R(k, v):
    print("RESULT", k, repr(v))


def err(e):
    return "%s: %s" % (type(e).__name__, e)


R("machine", os.uname().machine)
R("mpy", sys.implementation._mpy)
try:
    import spotpear_abi

    R("abi", spotpear_abi.ABI)
    R("count", spotpear_abi.COUNT)
    R("arch", spotpear_abi.ARCH)
except Exception as e:
    R("spotpear_abi_error", err(e))
sys.path.insert(0, ARGS["dir"])
try:
    try:
        import strprobe

        R("strprobe_spans", strprobe.spans())
        R("strprobe_tokens", strprobe.tokens())
    except Exception as e:
        R("strprobe_error", err(e))
    try:
        import shimprobe as s

        R("probe_conv", s.conv(0xFFFF))  # the ds18b20 arithmetic on 0xFFFF: 40959
        R("probe_fmul", s.fmul(16))  # 16 * 0.0625 * 10
        R("probe_neg", s.neg(16))  # 16 * -0.0625 * 1000
        u = s.ubit()
        R("probe_pin_offsets", [s.pick(p) - u for p in (0, 1, 2, 5, 8, 11)])
        R("probe_gpname", s.gpname())
    except Exception as e:
        R("shimprobe_error", err(e))
finally:
    sys.path.remove(ARGS["dir"])
gc.collect()
R("gc_free", gc.mem_free())
print("DONE")
