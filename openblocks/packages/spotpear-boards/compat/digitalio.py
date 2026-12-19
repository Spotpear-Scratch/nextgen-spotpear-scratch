# SPDX-License-Identifier: MIT
# digitalio for MicroPython: CircuitPython's DigitalInOut over machine.Pin (SpotPear compatibility layer,
# docs/design-driver-import.md). The pin is a machine.Pin or a GPIO number.
import machine


class Direction:
    INPUT = "INPUT"
    OUTPUT = "OUTPUT"


class Pull:
    UP = "UP"
    DOWN = "DOWN"


class DriveMode:
    PUSH_PULL = "PUSH_PULL"
    OPEN_DRAIN = "OPEN_DRAIN"


_PULLS = {None: None, Pull.UP: machine.Pin.PULL_UP, Pull.DOWN: getattr(machine.Pin, "PULL_DOWN", None)}


class DigitalInOut:
    def __init__(self, pin):
        self._pin = pin if isinstance(pin, machine.Pin) else machine.Pin(pin)
        self._direction = Direction.INPUT
        self._pull = None
        self._drive = DriveMode.PUSH_PULL
        self._pin.init(machine.Pin.IN)

    def switch_to_output(self, value=False, drive_mode=DriveMode.PUSH_PULL):
        self._direction = Direction.OUTPUT
        self._drive = drive_mode
        mode = machine.Pin.OPEN_DRAIN if drive_mode == DriveMode.OPEN_DRAIN else machine.Pin.OUT
        self._pin.init(mode, value=1 if value else 0)

    def switch_to_input(self, pull=None):
        self._direction = Direction.INPUT
        self._pull = pull
        if pull is None:
            self._pin.init(machine.Pin.IN)
        else:
            self._pin.init(machine.Pin.IN, _PULLS[pull])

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
        return bool(self._pin.value())

    @value.setter
    def value(self, value):
        self._pin.value(1 if value else 0)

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
        self.switch_to_output(self.value, mode)

    def deinit(self):
        self._pin.init(machine.Pin.IN)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.deinit()
        return False
