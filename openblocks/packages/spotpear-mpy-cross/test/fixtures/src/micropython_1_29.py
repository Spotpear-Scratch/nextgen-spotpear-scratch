# What mpy-cross 1.29 compiles and 1.24 does not, or compiles differently: template strings (PEP 750)
# and float constants folded at compile time, math constants included.
import math
from micropython import const

_TAU = const(2 * math.pi)
_SCALE = const(1.5e3 / 4)
name = "SpotPear"
greeting = t"hello {name!r:>10}"


def area(r):
    return _TAU / 2 * r * r * _SCALE
