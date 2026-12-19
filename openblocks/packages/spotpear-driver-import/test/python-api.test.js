/**
 * The API scanner on small hand-written drivers (no third-party code in the repository).
 */
import { describe, expect, test } from 'vitest'
import { scanPythonApi } from '../src/index.ts'

const DRIVER = `"""A made-up sensor driver.

More text.
"""
import time
from micropython import const

_REG = const(0x10)
DEFAULT_ADDRESS = 0x40
MODE_FAST: int = 2


def helper(x, y=2):
    """A module function."""
    return x + y


class _Private:
    pass


class Sensor(Base, metaclass=Meta):
    """One sensor on I2C."""

    def __init__(
        self,
        i2c: I2C,  # the bus
        address: int = DEFAULT_ADDRESS,
        *,
        fast: bool = False,
    ) -> None:
        self.i2c = i2c
        def inner():
            pass

    @property
    def temperature(self) -> float:
        """The temperature in °C."""
        return 1.0

    @property
    def mode(self):
        return self._mode

    @mode.setter
    def mode(self, value):
        self._mode = value

    def read_raw(self, channel=0, *args, scale: float = 1.5):
        "Raw counts."
        return 0

    def reset(self):
        pass

    def _secret(self):
        pass

    @staticmethod
    def util():
        pass


def after(): pass
`

describe('scanPythonApi', () => {
  const api = scanPythonApi(DRIVER)

  test('the module docstring, constants and functions', () => {
    expect(api.doc).toBe('A made-up sensor driver.')
    expect(api.constants).toEqual(['DEFAULT_ADDRESS', 'MODE_FAST'])
    expect(api.functions.map((f) => f.name)).toEqual(['helper', 'after'])
    expect(api.functions[0]).toEqual({
      name: 'helper',
      params: [
        { name: 'x', default: null },
        { name: 'y', default: '2' },
      ],
      doc: 'A module function.',
    })
  })

  test('public classes with the constructor over several lines', () => {
    expect(api.classes.map((c) => c.name)).toEqual(['Sensor'])
    const [sensor] = api.classes
    expect(sensor.bases).toEqual(['Base', 'metaclass=Meta'])
    expect(sensor.doc).toBe('One sensor on I2C.')
    expect(sensor.init).toEqual([
      { name: 'i2c', default: null },
      { name: 'address', default: 'DEFAULT_ADDRESS' },
      { name: 'fast', default: 'False', keywordOnly: true },
    ])
  })

  test('properties, setters and public methods', () => {
    const [sensor] = api.classes
    expect(sensor.properties).toEqual([
      { name: 'temperature', settable: false, doc: 'The temperature in °C.' },
      { name: 'mode', settable: true, doc: null },
    ])
    expect(sensor.methods.map((m) => m.name)).toEqual(['read_raw', 'reset'])
    expect(sensor.methods[0]).toEqual({
      name: 'read_raw',
      params: [
        { name: 'channel', default: '0' },
        { name: 'args', default: null, star: '*' },
        { name: 'scale', default: '1.5', keywordOnly: true },
      ],
      doc: 'Raw counts.',
    })
  })
})
