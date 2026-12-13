#!/usr/bin/env python3
"""Leave a board's serial port in the state the browser needs, and optionally reset the board.

Why this exists (measured on the C3 MiniTV, 2026-09-09; TODO 47):

A terminal in non-canonical mode reads according to VMIN/VTIME. With `VMIN = 1` a read with no
data waiting fails with EAGAIN; with `VMIN = 0` it *succeeds with zero bytes*. Chromium's POSIX
serial backend attempts one opportunistic `read()` right after configuring the port and maps a
zero-byte read to `DEVICE_LOST`, which Web Serial reports to the page as
`NetworkError: The device has been lost` -- on a perfectly healthy board.

VMIN is a property of the tty, not of the file description: it survives close and applies to
whoever opens the port next. pyserial sets `VMIN = 0` whenever a timeout is given, and esptool
uses pyserial, so **any esptool run (a firmware flash included) leaves the port unreadable for
Chrome** until the tty is destroyed by a physical replug -- or until VMIN is put back, which is
all this script does. Verified: min=1 -> Chrome reads the REPL banner and runs code; esptool ->
min=0 -> "The device has been lost"; this script -> min=1 -> works again, no replug.

The second, unrelated failure is a board that stops delivering input altogether (writes are
accepted, nothing comes back, from Python and the browser alike): the ESP32 USB-Serial-JTAG has
gone quiet, or the chip is held in reset by control lines someone left asserted. A reset pulse
revives it -- `--reset` here, the same sequence esptool and the editor's scan use.

    tools/serial_ready.py                     # restore VMIN on /dev/ttyACM0
    tools/serial_ready.py --reset             # pulse EN first, then restore VMIN
    tools/serial_ready.py --port /dev/ttyACM1

Only the standard library is used (termios, fcntl): this must work with no virtualenv, and it
must not import pyserial, which is what breaks the port in the first place.
"""

import argparse
import fcntl
import os
import struct
import sys
import termios
import time

DEFAULT_PORT = "/dev/ttyACM0"

# Modem control bits (linux/termios.h). RTS drives EN and DTR drives GPIO9 on the ESP32's
# USB-Serial-JTAG, the same wiring esptool's "usb_reset" mode assumes.
TIOCM_DTR = 0x002
TIOCM_RTS = 0x004

# (dtr, rts) states of a reset pulse: idle, EN low (RTS asserted with DTR released), release.
RESET_SEQUENCE = ((False, False), (False, True), (False, False))
RESET_HOLD_S = 0.15


def modem_bits(dtr, rts):
    """Modem bitmask for a (dtr, rts) state.

    :param dtr: assert DTR.
    :param rts: assert RTS.
    :returns: the bitmask for TIOCMSET.
    """
    return (TIOCM_DTR if dtr else 0) | (TIOCM_RTS if rts else 0)


def set_modem(fd, dtr, rts):
    """Drive the port's DTR/RTS lines.

    :param fd: an open file descriptor for the port.
    :param dtr: assert DTR.
    :param rts: assert RTS.
    """
    fcntl.ioctl(fd, termios.TIOCMSET, struct.pack("I", modem_bits(dtr, rts)))


def pulse_reset(fd, hold_s=RESET_HOLD_S, sleep=time.sleep):
    """Reset the board by pulsing EN through the control lines.

    :param fd: an open file descriptor for the port.
    :param hold_s: how long EN is held low.
    :param sleep: time source, for tests.
    """
    for i, (dtr, rts) in enumerate(RESET_SEQUENCE):
        set_modem(fd, dtr, rts)
        sleep(hold_s if i else 0.05)


def _cc_int(value):
    """VMIN/VTIME come back as a one-byte string in canonical mode and as an int otherwise.

    :param value: the entry as termios returned it.
    :returns: its integer value.
    """
    return value[0] if isinstance(value, (bytes, bytearray)) else int(value)


def restore_vmin(fd):
    """Put VMIN back to 1 (and VTIME to 0) so the next reader blocks instead of reading zero bytes.

    Nothing else in the termios structure is touched: baud rate, flags and the other control
    characters stay as the last user left them.

    :param fd: an open file descriptor for the port.
    :returns: (vmin, vtime) as they were before.
    """
    attrs = termios.tcgetattr(fd)
    cc = attrs[6]
    before = (_cc_int(cc[termios.VMIN]), _cc_int(cc[termios.VTIME]))
    cc[termios.VMIN] = 1
    cc[termios.VTIME] = 0
    termios.tcsetattr(fd, termios.TCSANOW, attrs)
    return before


def main(argv=None):
    """Command line entry point.

    :param argv: arguments, defaulting to sys.argv[1:].
    :returns: process exit status.
    """
    ap = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    ap.add_argument("--port", default=DEFAULT_PORT, help=f"serial port (default {DEFAULT_PORT})")
    ap.add_argument("--reset", action="store_true", help="pulse the board's reset line first")
    ap.add_argument("--quiet", action="store_true", help="say nothing unless something failed")
    args = ap.parse_args(argv)

    try:
        # O_NONBLOCK: opening a tty must not wait for carrier, and this must never hang.
        fd = os.open(args.port, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
    except OSError as e:
        print(f"serial_ready: cannot open {args.port}: {e}", file=sys.stderr)
        return 1
    try:
        if args.reset:
            pulse_reset(fd)
            time.sleep(0.3)  # let the board start booting before we let go of the port
        before = restore_vmin(fd)
    except OSError as e:
        print(f"serial_ready: {args.port}: {e}", file=sys.stderr)
        return 1
    finally:
        os.close(fd)

    if not args.quiet:
        what = "reset pulsed; " if args.reset else ""
        if before == (1, 0):
            print(f"serial_ready: {args.port}: {what}min/time already 1/0")
        else:
            print(f"serial_ready: {args.port}: {what}min/time {before[0]}/{before[1]} -> 1/0 "
                  f"(the browser can read it again; no replug needed)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
