# button.py - debounced button with click / double click / long press detection.
#
# The board has one user button (BOOT, GPIO0, active low). The detector is a pure state machine
# driven by poll(now_ms), so it is unit-testable with a fake Pin; start() hooks it to a
# machine.Timer (period 10 ms) for real use. Callbacks run in the timer's soft-IRQ context
# (through micropython.schedule), the same way the C3 board delivers its button events.
import machine
import time
import micropython
from micropython import const

BOOT_PIN = const(0)

DEBOUNCE_MS = const(30)
DOUBLE_MS = const(300)
LONG_MS = const(800)


class Button:
    def __init__(self, pin=BOOT_PIN, active_low=True, debounce_ms=DEBOUNCE_MS,
                 double_ms=DOUBLE_MS, long_ms=LONG_MS, pin_obj=None):
        if pin_obj is None:
            pin_obj = machine.Pin(pin, machine.Pin.IN, machine.Pin.PULL_UP if active_low else machine.Pin.PULL_DOWN)
        self._pin = pin_obj
        self._active = 0 if active_low else 1
        self.debounce_ms = debounce_ms
        self.double_ms = double_ms
        self.long_ms = long_ms
        self._on_press = None
        self._on_release = None
        self._on_click = None
        self._on_double = None
        self._on_long = None
        # flags for polling-style use (consumed by pressed()/long_pressed()/double_clicked())
        self._click_flag = False
        self._release_flag = False
        self._long_flag = False
        self._double_flag = False
        self._timer = None
        self.reset()

    # ---- configuration --------------------------------------------------------------------
    def on_press(self, fn):
        self._on_press = fn

    def on_release(self, fn):
        self._on_release = fn

    def on_click(self, fn):
        self._on_click = fn

    def on_double(self, fn):
        self._on_double = fn

    def on_long(self, fn):
        self._on_long = fn

    def reset(self):
        self._raw = self._pin.value()
        self._stable = self._raw
        self._change_t = None
        self._press_t = 0
        self._release_t = 0
        self._clicks = 0
        self._long_fired = False

    # ---- state -----------------------------------------------------------------------------
    def is_down(self):
        return self._stable == self._active

    def pressed(self):
        """True once per click (consumes the flag), like the C3 get_button()."""
        v = self._click_flag
        self._click_flag = False
        return v

    def released(self):
        """True once per release of the button (the debounced 1 -> 0 change), like the C3
        get_button(n, "released")."""
        v = self._release_flag
        self._release_flag = False
        return v

    def long_pressed(self):
        v = self._long_flag
        self._long_flag = False
        return v

    def double_clicked(self):
        v = self._double_flag
        self._double_flag = False
        return v

    # ---- state machine ---------------------------------------------------------------------
    def _fire(self, fn):
        if fn is not None:
            fn()

    def poll(self, now=None):
        """Advance the detector. Returns a list of events fired: 'press','release','click',
        'double','long'."""
        if now is None:
            now = time.ticks_ms()
        events = []
        raw = self._pin.value()
        if raw != self._raw:
            self._raw = raw
            self._change_t = now
        if self._change_t is not None and time.ticks_diff(now, self._change_t) >= self.debounce_ms:
            self._change_t = None
            if raw != self._stable:
                self._stable = raw
                if self.is_down():
                    self._press_t = now
                    self._long_fired = False
                    events.append("press")
                    self._fire(self._on_press)
                else:
                    self._release_t = now
                    self._release_flag = True
                    events.append("release")
                    self._fire(self._on_release)
                    if not self._long_fired:
                        self._clicks += 1
                        if self._on_double is None:
                            # nobody waits for a double click: report the click at once
                            self._clicks = 0
                            self._click_flag = True
                            events.append("click")
                            self._fire(self._on_click)
        if self.is_down() and not self._long_fired and time.ticks_diff(now, self._press_t) >= self.long_ms:
            self._long_fired = True
            self._clicks = 0
            self._long_flag = True
            events.append("long")
            self._fire(self._on_long)
        if self._clicks and not self.is_down():
            if self._clicks >= 2:
                self._clicks = 0
                self._double_flag = True
                events.append("double")
                self._fire(self._on_double)
            elif time.ticks_diff(now, self._release_t) >= self.double_ms:
                self._clicks = 0
                self._click_flag = True
                events.append("click")
                self._fire(self._on_click)
        return events

    # ---- timer hook ------------------------------------------------------------------------
    def _tick(self, t):
        # A blocking call (a note, a WAV, a long flush) can hold the main loop past several ticks; on a full
        # schedule queue skip this tick: the next one polls again (TODO 108, "schedule queue full" on the BOX).
        try:
            micropython.schedule(self._poll_sched, None)
        except RuntimeError:
            pass

    def _poll_sched(self, _):
        try:
            self.poll()
        except Exception as e:
            print("button:", e)

    def start(self, period_ms=10):
        if self._timer is None:
            self._timer = machine.Timer(-1)
        self._timer.init(mode=machine.Timer.PERIODIC, period=period_ms, callback=self._tick)
        return self

    def stop(self):
        if self._timer is not None:
            self._timer.deinit()
