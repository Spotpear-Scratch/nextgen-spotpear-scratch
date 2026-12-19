# SPDX-License-Identifier: MIT
# digitalio for the micro:bit: CircuitPython's DigitalInOut over a microbit.pinN (SpotPear compatibility layer,
# docs/design-driver-import-microbit.md). The pin is a microbit.pinN or its number.
import microbit


class Direction:
    INPUT = "INPUT"
    OUTPUT = "OUTPUT"


class Pull:
    UP = "UP"
    DOWN = "DOWN"


class DriveMode:
    PUSH_PULL = "PUSH_PULL"
    OPEN_DRAIN = "OPEN_DRAIN"


class DigitalInOut:
    def __init__(self, pin):
        self._pin = getattr(microbit, "pin%d" % pin) if isinstance(pin, int) else pin
        self._direction = Direction.INPUT
        self._pull = None
        self._drive = DriveMode.PUSH_PULL
        self._out = False
        self._pin.read_digital()

    def _write(self, value):
        self._out = bool(value)
        if self._drive == DriveMode.OPEN_DRAIN and self._out:
            # Open drain: let the line go (an input) instead of driving it high.
            self._pin.read_digital()
            self._pin.set_pull(self._pin.NO_PULL)
        else:
            self._pin.write_digital(1 if self._out else 0)

    def switch_to_output(self, value=False, drive_mode=DriveMode.PUSH_PULL):
        self._direction = Direction.OUTPUT
        self._drive = drive_mode
        self._write(value)

    def switch_to_input(self, pull=None):
        self._direction = Direction.INPUT
        self._pull = pull
        self._pin.read_digital()
        self._pin.set_pull(
            self._pin.PULL_UP if pull == Pull.UP else self._pin.PULL_DOWN if pull == Pull.DOWN else self._pin.NO_PULL
        )

    @property
    def direction(self):
        return self._direction

    @direction.setter
    def direction(self, value):
        if value == Direction.OUTPUT:
            self.switch_to_output()
        else:
            self.switch_to_input()

    @property
    def value(self):
        # An output reads back what was written: read_digital() would turn the pin into an input.
        if self._direction == Direction.OUTPUT:
            return self._out
        return bool(self._pin.read_digital())

    @value.setter
    def value(self, value):
        self._write(value)

    @property
    def pull(self):
        return self._pull

    @pull.setter
    def pull(self, pull):
        self.switch_to_input(pull)

    @property
    def drive_mode(self):
        return self._drive

    @drive_mode.setter
    def drive_mode(self, mode):
        self.switch_to_output(self._out, mode)

    def deinit(self):
        self._pin.read_digital()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.deinit()
        return False
