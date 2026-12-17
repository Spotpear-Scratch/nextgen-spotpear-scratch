# Listen for IR remote keys for 4 minutes, switching decoder every 20 s: the Pybit's C++, viper, Python.
from microbit import display, Image
import utime, ir_py, ir_viper, pybit_infrared
decoders = [("cpp", pybit_infrared.ir_code), ("viper", ir_viper.ir_code), ("python", ir_py.ir_code)]
display.show(Image.ARROW_S)
start = utime.ticks_ms()
current = None
while utime.ticks_diff(utime.ticks_ms(), start) < 240000:
    name, fn = decoders[(utime.ticks_diff(utime.ticks_ms(), start) // 20000) % 3]
    if name != current:
        current = name
        print("now", name)
    r = fn()
    if r not in (0, 0xFFFF):
        ok = ((r >> 8) ^ (r & 0xFF)) == 0xFF
        print(name, hex(r), "key", r & 0xFF, "ok" if ok else "BAD")
        display.show(str((r & 0xFF) % 10))
print("done")
