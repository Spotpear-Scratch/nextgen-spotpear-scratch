# board: SPOTPEARS3LCD128BOX
# The BOOT button on the BOX: get_button() / set_button_callback() start the 10 ms poll timer on first use
# (a generated program never calls board_setup()), a debounced press and release then reports one click.
import machine
import time
import spotpear as sp

print("timers before", len(machine.Timer.instances))
print("get_button(1) idle ->", sp.get_button(1))
t = machine.Timer.instances[-1]
print("timer started", t.mode == machine.Timer.PERIODIC, "period", t.period, "callback", t.callback is not None)
b = sp._button
now = time.ticks_ms()
machine.Pin.set_level(0, 0)
b.poll(now)
b.poll(now + 50)
machine.Pin.set_level(0, 1)
b.poll(now + 100)
b.poll(now + 150)
b.poll(now + 500)
print("after a press and release: get_button(1) ->", sp.get_button(1), "again ->", sp.get_button(1))
calls = []
sp.set_button_callback(1, lambda: calls.append("click"))
print("set_button_callback keeps the same detector", sp._button is b, "timers", len(machine.Timer.instances))

# Bench 2026-12-13 (TODO 108): a blocking call (a 300 ms note) held the main loop while the 10 ms poll timer kept
# firing; its tick called micropython.schedule() on a full queue and printed "RuntimeError: schedule queue full".
# A scheduled callback runs with the scheduler locked, so ticks fired from one fill the queue the same way.
import micropython
errors = []
def burst(_):
    for i in range(20):
        try:
            b._tick(None)
        except RuntimeError as e:
            errors.append(str(e))
micropython.schedule(burst, None)
for i in range(2000):
    pass
print("ticks on a full queue raise", len(errors), "errors")
