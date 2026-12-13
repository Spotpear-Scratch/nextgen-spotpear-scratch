# Button state machine: debounce, click, double click, long press, callbacks and flags.
import machine
import button

ev = []
b = button.Button()
print("pin", machine.Pin.created[-1], "idle high", machine.Pin.levels[0], "down", b.is_down())
b.on_press(lambda: ev.append("P"))
b.on_release(lambda: ev.append("R"))
b.on_click(lambda: ev.append("C"))
b.on_long(lambda: ev.append("L"))

def lvl(v):
    machine.Pin.set_level(0, v)

# 1. bounce shorter than the debounce window is ignored
lvl(0); print(b.poll(100)); lvl(1); print(b.poll(110)); print(b.poll(200), ev, b.is_down())

# 2. click without a double-click handler is reported on release
lvl(0); b.poll(300); print(b.poll(340), b.is_down())
lvl(1); b.poll(400); print(b.poll(440), ev, "flag", b.pressed(), b.pressed())
ev.clear()

# 3. long press: fires once while held, no click on release
lvl(0); b.poll(1000); b.poll(1040); print(b.poll(1500)); print(b.poll(1900)); print(b.poll(2500))
lvl(1); b.poll(2600); print(b.poll(2640), ev, "long flag", b.long_pressed(), b.long_pressed(), "click flag", b.pressed())
ev.clear()

# 4. with a double-click handler the single click waits for the window
b.on_double(lambda: ev.append("D"))
lvl(0); b.poll(3000); b.poll(3040); lvl(1); b.poll(3100); print(b.poll(3140), ev)
print(b.poll(3300), b.poll(3450), ev)  # 300 ms after release -> click
ev.clear()
lvl(0); b.poll(4000); b.poll(4040); lvl(1); b.poll(4100); b.poll(4140)
lvl(0); b.poll(4200); b.poll(4240); lvl(1); b.poll(4300); print(b.poll(4340), ev, "double flag", b.double_clicked(), b.double_clicked())
ev.clear()

# 5. timer hook and scheduled poll
b.start(10)
t = b._timer
print("timer", t.period, t.mode == machine.Timer.PERIODIC)
lvl(0)
t.fire()
for _ in range(5):
    pass
print("scheduled poll ran", b._raw)
b.stop()
print("stopped", t.callback)

# 6. active-high variant
b2 = button.Button(pin=9, active_low=False)
print("active high idle", machine.Pin.levels[9], b2.is_down())
machine.Pin.set_level(9, 1); b2.poll(0); print(b2.poll(50), b2.is_down())
