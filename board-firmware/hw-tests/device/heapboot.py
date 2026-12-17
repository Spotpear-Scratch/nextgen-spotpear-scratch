# Free heap just after a hard reset (bench suite; hwtest.py resets the board first).
import gc, os

try:
    import esp32
except ImportError:
    esp32 = None
gc.collect()
print("uname", os.uname().version)
if esp32:
    h = esp32.idf_heap_info(esp32.HEAP_DATA)
    internal = [x for x in h if x[0] < 1000000]
    print("heap after boot: gc free", gc.mem_free(), "idf free", sum(x[1] for x in h), "largest",
          max(x[2] for x in h), "internal free", sum(x[1] for x in internal))
else:
    print("heap after boot: gc free", gc.mem_free())
print("DONE")
