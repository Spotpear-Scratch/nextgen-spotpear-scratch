# info suite (ESP32 boards): firmware identity, board info, heap, running app slot, machine.Timer.
# Read-only: nothing is written to the board. Prints RESULT <key> <repr> lines for hwtest.py.
import gc, os, sys, time


def R(k, v):
    print("RESULT", k, repr(v))


u = os.uname()
R("machine", u.machine)
R("release", u.release)
R("version", u.version)
R("mpy", sys.implementation._mpy)
try:
    import spotpear_board

    R("info", spotpear_board.info())
except Exception as e:
    R("info_error", "%s: %s" % (type(e).__name__, e))
try:
    import esp32

    p = esp32.Partition(esp32.Partition.RUNNING).info()
    R("running", [p[4], p[2], p[3]])  # label, offset, size: what a read-back backup needs
except Exception as e:
    R("running_error", "%s: %s" % (type(e).__name__, e))

# machine.Timer: the printed mode (1.29 needed patch 0006 for it; upstream since 997044d) and that each mode fires as asked.
from machine import Timer

n = [0]


def tick(t):
    n[0] += 1


t = Timer(-1)
t.init(period=50, callback=tick)
R("timer_periodic_repr", repr(t))
time.sleep_ms(330)
t.deinit()
R("timer_periodic_fired", n[0])
n[0] = 0
t = Timer(-1)
t.init(mode=Timer.ONE_SHOT, period=50, callback=tick)
R("timer_one_shot_repr", repr(t))
time.sleep_ms(330)
t.deinit()
R("timer_one_shot_fired", n[0])

gc.collect()
R("gc_free", gc.mem_free())
try:
    h = esp32.idf_heap_info(esp32.HEAP_DATA)
    internal = [x for x in h if x[0] < 1000000]  # (total, free, largest, min): PSRAM is the 8 MB one
    R("idf_internal_free", sum(x[1] for x in internal))
    R("idf_internal_largest", max(x[2] for x in internal))
except Exception as e:
    R("idf_heap_error", "%s: %s" % (type(e).__name__, e))
print("DONE")
