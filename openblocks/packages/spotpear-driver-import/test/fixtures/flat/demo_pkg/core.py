# SPDX-FileCopyrightText: 2026 SpotPear test fixture
# SPDX-License-Identifier: MIT
"""Registers and a helper.

Example::

    from demo_pkg.core import helper  # in a docstring: left alone
"""
from micropython import const

__version__ = "1.0.0"

_REG_ID = const(0xD0)
_SCALE = const(4)
PUBLIC = const(7)


def helper(x):
    return x * _SCALE


class Thing:
    "A thing; its text has a ; and a # in it"

    def name(self):
        return "core;#thing"
