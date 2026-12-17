# Pybit IR receiver (NEC remote on P9) in viper: proof-of-concept test 2.
# Compiled to Cortex-M4 machine code by mpy-cross (-march=armv7em: micro:bit MicroPython is built
# without the FPU ABI, and its loader refuses armv7emsp), or on the board by a firmware with
# MICROPY_EMIT_THUMB. Reads the pin register and the Cortex-M4 cycle counter
# directly, like IR.cpp does with uBit.io.P9 and the system timer. Same results as ir_py.ir_code().
import micropython
from microbit import pin9

# Registers. The addresses are built from 16-bit halves inside each viper function because
# they do not fit MicroPython's small integers on the micro:bit; viper computes them as
# 32-bit machine integers.
#   0x50000510  nRF52833 GPIO port 0 input register (edge pin P9 is P0.09)
#   0xE000EDFC  Cortex-M DEMCR: bit 24 enables the DWT unit
#   0xE0001000  DWT_CTRL: bit 0 starts the cycle counter
#   0xE0001004  DWT_CYCCNT: the cycle counter
_US = 64  # cycles per microsecond at 64 MHz
_last = 0


@micropython.viper
def _start_cycle_counter():
    demcr = ptr32((0xE000 << 16) | 0xEDFC)
    ctrl = ptr32((0xE000 << 16) | 0x1000)
    demcr[0] = demcr[0] | (1 << 24)
    ctrl[0] = ctrl[0] | 1


@micropython.viper
def _wait(level: int, limit_us: int) -> int:
    """Wait while P9 equals level; return how long in microseconds, or -1 after limit_us."""
    pin = ptr32((0x5000 << 16) | 0x0510)
    cyc = ptr32((0xE000 << 16) | 0x1004)
    start = cyc[0]
    limit = limit_us * 64
    while ((pin[0] >> 9) & 1) == level:
        if cyc[0] - start > limit:
            return -1
    return (cyc[0] - start) // 64


@micropython.viper
def _frame() -> int:
    """Decode one NEC frame: the 16-bit command, -2 for a repeat code, 0 for nothing valid, -1 for no key."""
    if int(_wait(1, 100000)) < 0:          # idle high for 100 ms: no key
        return -1
    low = int(_wait(0, 12000))
    if not (8000 < low < 10000):
        return 0
    space = int(_wait(1, 6000))
    if 2000 < space < 2500:
        return -2
    if not (4000 < space < 5000):
        return 0
    v = 0
    i = 0
    while i < 32:
        if int(_wait(0, 1000)) < 0:
            return 0
        h = int(_wait(1, 3000))
        if h < 0:
            return 0
        if h > 1000:
            v = v | (1 << i)
        i += 1
    return (v >> 16) & 0xFFFF


def ir_code():
    global _last
    # Make P9 a digital input: until then its input buffer may be disconnected and the register
    # reads 0 (CODAL's getDigitalValue() does this in IR.cpp).
    pin9.read_digital()
    _start_cycle_counter()
    r = _frame()
    if r == -1:
        _last = 0xFFFF
        return 0
    if r == -2:
        return _last
    if r > 0:
        _last = r
    return r


@micropython.viper
def _loop_cost(n: int) -> int:
    pin = ptr32((0x5000 << 16) | 0x0510)
    cyc = ptr32((0xE000 << 16) | 0x1004)
    start = cyc[0]
    v = 0
    i = 0
    while i < n:
        h = int(_wait(0, 0))
        if h > 1000:
            v = v | (1 << (i & 31))
        i += 1
    return (cyc[0] - start) // n


def bit_loop_cost(n=200):
    """Microseconds per iteration of the bit loop, measured on an idle line (no remote needed).

    Most of it is the call from one viper function to another, which goes through MicroPython's
    general call path (about 15 us on the micro:bit); the loop itself is a few machine instructions.
    """
    pin9.read_digital()
    _start_cycle_counter()
    return _loop_cost(n) / _US
