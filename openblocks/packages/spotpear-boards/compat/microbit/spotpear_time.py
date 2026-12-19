# SPDX-License-Identifier: MIT
# The `time` module plus CircuitPython's monotonic() and time() (SpotPear compatibility layer for the micro:bit,
# docs/design-driver-import-microbit.md). spotpear_parts puts this module in sys.modules["time"] (the micro:bit's
# has neither), so libraries written for CircuitPython find them with a plain `import time`.
from time import *
from time import ticks_diff as _ticks_diff, ticks_ms as _ticks_ms

_START = _ticks_ms()


def monotonic():
    # Seconds since this module was imported: small numbers keep a single-precision float exact to the ms.
    return _ticks_diff(_ticks_ms(), _START) / 1000


def time():
    # The micro:bit has no clock: seconds since this module was imported, enough for the intervals drivers time.
    return monotonic()
