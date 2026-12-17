# Constants whose encoding could depend on the word size of the machine running mpy-cross:
# integers around the 31-bit small-int limit and beyond 64 bits, floats, complex, bytes, text.
import micropython
from micropython import const

_SMALL = const(0x3FFFFFFF)
_EDGE = const(0x40000000)
_BIG = 0xE0001004
_HUGE = 2**100 + 12345678901234567890
_NEG = -(2**62)
FLOATS = (1.0, -0.0, 3.141592653589793, 1e-300, 1.7976931348623157e308, float("inf"))
COMPLEX = 1 + 2j
BYTES = b"\x00\xff" * 3
TEXT = "SpotPear 斯波特梨 é"
FOLDED = (1 << 40) | 7, _SMALL + 1, -_EDGE - 1


def f(x, *args, y=_EDGE, **kw):
    return [x + _BIG, args, y, kw, {i: i * i for i in range(3)}]


@micropython.native
def n(a, b):
    return a * _SMALL + b


@micropython.viper
def v(a: int, b: int) -> int:
    r = 0
    for i in range(a):
        r += (i << 3) ^ b
    return r & 0x3FFFFFFF


class C:
    def __init__(self):
        self.x = [f(1), n(2, 3), v(4, 5)]

    async def go(self):
        yield self.x
