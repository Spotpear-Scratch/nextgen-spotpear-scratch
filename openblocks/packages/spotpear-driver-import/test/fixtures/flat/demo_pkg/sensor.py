# SPDX-FileCopyrightText: 2026 SpotPear test fixture
# SPDX-License-Identifier: MIT
"""A sensor that uses the core of its package."""
from micropython import const
from demo_pkg.core import (
    helper,
    Thing as CoreThing,
)
from .core import _REG_ID

__version__ = "1.0.1"

_REG_ID = const(0xD0)
_DATA = const(0xF7)


class Sensor(CoreThing):
    def __init__(self, bus):
        from . import core

        self.core = core
        self.bus = bus

    def read(self):
        return helper(_REG_ID) + _DATA + self.core.PUBLIC
