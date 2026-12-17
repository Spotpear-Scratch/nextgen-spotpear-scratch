# info suite (micro:bit): firmware identity and free heap. Read-only; nothing is imported from the
# filesystem, nothing is shown, and no pin is touched (the micro:bit may sit in a Pybit: never make
# anything move).
import gc, os, sys


def R(k, v):
    print("RESULT", k, repr(v))


u = os.uname()
R("machine", u.machine)
R("release", u.release)
R("version", u.version)
R("mpy", getattr(sys.implementation, "_mpy", None))
gc.collect()
R("gc_free", gc.mem_free())
print("DONE")
