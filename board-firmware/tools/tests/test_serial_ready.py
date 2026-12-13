"""tools/serial_ready.py: VMIN restored on a real tty (a pty), the reset pulse's line states."""
import os
import pty
import termios

import pytest

import serial_ready


@pytest.fixture
def tty():
    """A real terminal to configure: the master/slave pair of a pty behaves like the board's port."""
    master, slave = pty.openpty()
    yield slave
    os.close(slave)
    os.close(master)


def cc_of(fd):
    # termios hands VMIN/VTIME back as one-byte strings in canonical mode, as ints otherwise.
    attrs = termios.tcgetattr(fd)
    return serial_ready._cc_int(attrs[6][termios.VMIN]), serial_ready._cc_int(attrs[6][termios.VTIME])


def set_cc(fd, vmin, vtime):
    attrs = termios.tcgetattr(fd)
    attrs[6][termios.VMIN] = vmin
    attrs[6][termios.VTIME] = vtime
    termios.tcsetattr(fd, termios.TCSANOW, attrs)


def test_restores_vmin_left_by_pyserial(tty):
    # pyserial with a timeout (esptool included) leaves min/time at 0/0, which makes a read with
    # no data return zero bytes -- what Chromium reports as "The device has been lost" (TODO 47).
    set_cc(tty, 0, 0)
    assert serial_ready.restore_vmin(tty) == (0, 0)
    assert cc_of(tty) == (1, 0)


def test_restore_is_idempotent_and_reports_the_previous_state(tty):
    set_cc(tty, 1, 0)
    assert serial_ready.restore_vmin(tty) == (1, 0)
    assert cc_of(tty) == (1, 0)


def test_restore_touches_nothing_else(tty):
    set_cc(tty, 0, 5)
    before = termios.tcgetattr(tty)
    serial_ready.restore_vmin(tty)
    after = termios.tcgetattr(tty)
    assert after[:6] == before[:6]  # iflag, oflag, cflag, lflag, ispeed, ospeed
    assert cc_of(tty) == (1, 0)
    # every other control character is untouched
    for i, (a, b) in enumerate(zip(after[6], before[6])):
        if i not in (termios.VMIN, termios.VTIME):
            assert a == b


def test_modem_bits():
    assert serial_ready.modem_bits(False, False) == 0
    assert serial_ready.modem_bits(True, False) == serial_ready.TIOCM_DTR
    assert serial_ready.modem_bits(False, True) == serial_ready.TIOCM_RTS
    assert serial_ready.modem_bits(True, True) == serial_ready.TIOCM_DTR | serial_ready.TIOCM_RTS


def test_reset_pulse_drives_en_low_then_releases(monkeypatch):
    # The sequence esptool's usb_reset uses: RTS asserted with DTR released pulls EN low.
    states, slept = [], []
    monkeypatch.setattr(serial_ready, "set_modem", lambda fd, dtr, rts: states.append((dtr, rts)))
    serial_ready.pulse_reset(fd=-1, hold_s=0.2, sleep=slept.append)
    assert states == [(False, False), (False, True), (False, False)]
    assert slept == [0.05, 0.2, 0.2]


def test_main_on_a_pty_restores_and_reports(tmp_path, capsys, monkeypatch):
    master, slave = pty.openpty()
    set_cc(slave, 0, 0)
    name = os.ttyname(slave)
    try:
        assert serial_ready.main(["--port", name]) == 0
        out = capsys.readouterr().out
        assert "min/time 0/0 -> 1/0" in out
        assert cc_of(slave) == (1, 0)
        assert serial_ready.main(["--port", name, "--quiet"]) == 0
        assert capsys.readouterr().out == ""
    finally:
        os.close(slave)
        os.close(master)


def test_main_reports_a_missing_port(capsys):
    assert serial_ready.main(["--port", "/dev/does-not-exist"]) == 1
    assert "cannot open" in capsys.readouterr().err
