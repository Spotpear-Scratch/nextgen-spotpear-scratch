# SPDX-License-Identifier: MIT
# The `time` module plus CircuitPython's monotonic() (SpotPear compatibility layer, docs/design-driver-import.md).
# spotpear_parts puts this module in sys.modules["time"] when the built-in has no monotonic(), so libraries
# written for CircuitPython find it with a plain `import time`.
from time import *
from time import ticks_diff as _ticks_diff, ticks_ms as _ticks_ms

_START = _ticks_ms()


def monotonic():
    # Seconds since this module was imported: small numbers keep a single-precision float exact to the ms.
    return _ticks_diff(_ticks_ms(), _START) / 1000
