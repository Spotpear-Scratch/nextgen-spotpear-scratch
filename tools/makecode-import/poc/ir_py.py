# Pybit IR receiver (NEC remote on P9) in plain MicroPython: proof-of-concept test 1.
# Same results as the Pybit's IR.cpp irCode(): the 16-bit command (8-bit code plus its
# inverse) of a new key press, the previous command for a repeat code, and 0 when nothing
# valid arrived. Uses machine.time_pulse_us, which measures each pulse in C.
from microbit import pin9
import machine

_pulse = machine.time_pulse_us
_last = 0


def ir_code():
    global _last
    # leader: wait up to 100 ms for the line to go low, then a 9 ms low
    t = _pulse(pin9, 0, 100000)
    if t < 0:
        _last = 0xFFFF
        return 0
    if not 8000 < t < 10000:
        return 0
    space = _pulse(pin9, 1, 6000)
    if 2000 < space < 2500:  # repeat code
        return _last
    if not 4000 < space < 5000:
        return 0
    # 32 bits, least significant first: the length of each high pulse is the bit
    # (about 560 us = 0, 1690 us = 1). Between two calls the line is low for 560 us,
    # which is the time Python has to get back into _pulse.
    v = 0
    for i in range(32):
        h = _pulse(pin9, 1, 3000)
        if h < 0:
            return 0
        if h > 1000:
            v |= 1 << i
    _last = (v >> 16) & 0xFFFF
    return _last


def bit_loop_cost(n=200):
    """Microseconds per iteration of the bit loop, measured on an idle line (no remote needed)."""
    import utime
    pin9.set_pull(pin9.PULL_UP)
    t0 = utime.ticks_us()
    v = 0
    for i in range(n):
        h = _pulse(pin9, 0, 1)  # returns at once: the line is high, so this times out
        if h > 1000:
            v |= 1 << (i & 31)
    return utime.ticks_diff(utime.ticks_us(), t0) / n
