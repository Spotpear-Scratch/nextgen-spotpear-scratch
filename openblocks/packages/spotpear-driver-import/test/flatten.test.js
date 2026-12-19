/**
 * Joining a package into one module for a board without folders (docs/design-driver-import-microbit.md): the
 * order, the imports from the package itself, the names, the header, and the real shapes of Adafruit's BME280 and
 * BusDevice packages (read from the driver cache when it is there; never committed).
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { compile } from '@spotpear/mpy-cross'
import { describe, expect, test } from 'vitest'
import { FlattenError, flattenLibraries, flattenPackage } from '../src/index.ts'

const FIXTURES = path.join(import.meta.dirname, 'fixtures/flat')
const demo = (...names) =>
  names.map((f) => ({ as: `demo_pkg/${f}`, text: fs.readFileSync(path.join(FIXTURES, 'demo_pkg', f), 'utf8') }))
const reasonsOf = (fn) => {
  try {
    fn()
  } catch (error) {
    if (error instanceof FlattenError) return error.reasons
    throw error
  }
  throw new Error('expected a FlattenError')
}

describe('flattenPackage', () => {
  test('the demo package joins into the module the host test imports (board-firmware/tests/flat_import.py)', () => {
    const joined = flattenPackage('demo_pkg', demo('__init__.py', 'core.py', 'sensor.py'), {
      origin: ['From a test fixture (MIT).'],
    })
    expect(joined).toBe(fs.readFileSync(path.join(FIXTURES, 'joined/demo_pkg.py'), 'utf8'))
  })

  test('a file comes after the files it imports from; each keeps its licence notice', () => {
    const joined = flattenPackage('demo_pkg', demo('__init__.py', 'sensor.py', 'core.py'))
    const order = [...joined.matchAll(/^# ---- (\S+) ----$/gm)].map((m) => m[1])
    expect(order).toEqual(['demo_pkg/core.py', 'demo_pkg/sensor.py', 'demo_pkg/__init__.py'])
    expect(joined.match(/^# SPDX-License-Identifier: MIT$/gm)).toHaveLength(3)
  })

  test('imports from the package go, an alias is an assignment, a submodule is imported by its full name', () => {
    const joined = flattenPackage('demo_pkg', demo('__init__.py', 'core.py', 'sensor.py'))
    expect(joined).not.toMatch(/^\s*from (demo_pkg|\.)(?!.*in a docstring)/m)
    expect(joined).toMatch(/^CoreThing = Thing$/m)
    expect(joined).toMatch(/^DemoSensor = Sensor$/m)
    expect(joined).toMatch(/^ {8}import demo_pkg\.core as core$/m)
    // An import in a docstring is text, and stays.
    expect(joined).toContain('    from demo_pkg.core import helper  # in a docstring: left alone')
  })

  test('a repeated definition with the same text is dropped; metadata keeps the first value', () => {
    const joined = flattenPackage('demo_pkg', demo('__init__.py', 'core.py', 'sensor.py'))
    expect(joined.match(/^_REG_ID = const\(0xD0\)$/gm)).toHaveLength(1)
    expect(joined.match(/^__version__ = /gm)).toEqual(['__version__ = '])
    expect(joined).toContain('__version__ = "1.0.0"')
  })

  test('the header registers every submodule and sets it as an attribute', () => {
    const joined = flattenPackage('demo_pkg', demo('__init__.py', 'core.py', 'sensor.py'))
    expect(joined).toContain(
      '_spotpear_flat["demo_pkg.core"] = _spotpear_flat["demo_pkg.sensor"] = _spotpear_flat["demo_pkg"]',
    )
    expect(joined).toContain('core = sensor = _spotpear_flat["demo_pkg"]')
  })

  test('a name defined differently by two files is a clash', () => {
    expect(reasonsOf(() => flattenPackage('demo_pkg', demo('core.py', 'extra.py')))).toEqual([
      'helper is defined by demo_pkg/core.py and demo_pkg/extra.py',
    ])
  })

  test('files that import each other, a relative import out of the package, a file that is not fetched', () => {
    const files = [
      { as: 'p/a.py', text: 'from .b import B\nA = 1\n' },
      { as: 'p/b.py', text: 'from p.a import A\nB = 2\n' },
    ]
    expect(reasonsOf(() => flattenPackage('p', files))).toEqual([
      'its files import each other (p/a.py -> p/b.py -> p/a.py)',
    ])
    expect(reasonsOf(() => flattenPackage('p', [{ as: 'p/a.py', text: 'from .. import q\n' }]))).toEqual([
      'p/a.py: a relative import leaves the package p',
    ])
    expect(reasonsOf(() => flattenPackage('p', [{ as: 'p/a.py', text: 'from .missing import X\n' }]))).toEqual([
      'p/a.py imports from p.missing, which is not fetched',
    ])
  })

  test('a top-level name that is also a submodule is refused', () => {
    const files = [
      { as: 'p/a.py', text: 'def b():\n    pass\n' },
      { as: 'p/b.py', text: 'X = 1\n' },
    ]
    expect(reasonsOf(() => flattenPackage('p', files))).toEqual([
      'p/a.py defines b, which is also the name of a submodule',
    ])
  })

  test('imports inside blocks, on one line with others, in brackets, star imports', () => {
    const files = [
      { as: 'p/__init__.py', text: '' },
      { as: 'p/c.py', text: 'C = 3\nD = 4\n' },
      {
        as: 'p/m.py',
        text: [
          'import struct; from .c import C as K; X = 1',
          'try:',
          '    from p.c import (',
          '        C,  # a comment',
          '        D,',
          '    )',
          'except ImportError:',
          '    pass',
          'from .c import *',
          's = "from .c import C"',
          '',
        ].join('\n'),
      },
    ]
    const joined = flattenPackage('p', files)
    expect(joined).toContain('import struct; K = C; X = 1\n')
    expect(joined).toContain('try:\n    pass\nexcept ImportError:\n    pass\n')
    expect(joined).not.toContain('from .c import *')
    expect(joined).toContain('s = "from .c import C"')
  })

  test('another package: a submodule taken by name is imported by its full name', () => {
    const fetch = {
      module: 'p',
      sources: [
        {
          name: 'r',
          repo: 'https://github.com/o/r',
          version: '1.0.0',
          licence: 'MIT',
          files: ['p/__init__.py', 'p/a.py', 'q/__init__.py', 'q/dev.py', 'single.py'].map((as) => ({
            url: `https://raw.githubusercontent.com/o/r/1.0.0/${as}`,
            sha256: 'a'.repeat(64),
            as,
          })),
        },
      ],
    }
    const libraries = [
      { as: 'p/__init__.py', text: '' },
      { as: 'p/a.py', text: 'from q import dev\nfrom q.dev import Dev\nimport single\n' },
      { as: 'q/__init__.py', text: '' },
      { as: 'q/dev.py', text: 'class Dev:\n    pass\n' },
      { as: 'single.py', text: 'S = 1\n' },
    ]
    const out = flattenLibraries(fetch, libraries)
    expect(out.map((f) => f.as)).toEqual(['p.py', 'q.py', 'single.py'])
    expect(out[0].text).toContain('\nimport q.dev as dev\nfrom q.dev import Dev\nimport single\n')
    expect(out[0].text).toContain('# From r, https://github.com/o/r at 1.0.0 (MIT).')
    expect(out[2]).toEqual({ as: 'single.py', text: 'S = 1\n' })
  })
})

// The real packages, from the driver cache that update-packs.sh and the board check fill (never committed).
const DL = path.join(os.homedir(), '.cache/spotpear/driver-import/dl')
const BME280 = path.join(DL, 'adafruit_Adafruit_CircuitPython_BME280@2.6.32')
const BUSDEVICE = path.join(DL, 'adafruit_Adafruit_CircuitPython_BusDevice@5.2.17')
const PACKS = path.join(import.meta.dirname, '../../spotpear-boards/packs')
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex')
const fromCache = (dir, pkg, names) =>
  names.map((name) => ({ as: `${pkg}/${name}`, text: fs.readFileSync(path.join(dir, pkg, name), 'utf8') }))

describe.runIf(fs.existsSync(BME280) && fs.existsSync(BUSDEVICE))('the real packages', () => {
  test('the cache holds the files the drv-bme280 pack pins', () => {
    const pack = JSON.parse(fs.readFileSync(path.join(PACKS, 'drv-bme280/pack.json'), 'utf8'))
    for (const file of pack.fetch.sources.flatMap((s) => s.files)) {
      const dir = file.as.startsWith('adafruit_bme280') ? BME280 : BUSDEVICE
      expect(sha256(fs.readFileSync(path.join(dir, file.as))), file.as).toBe(file.sha256)
    }
  })

  test('adafruit_bme280 as the pack fetches it (basic, protocol) joins and compiles for the micro:bit', async () => {
    const joined = flattenPackage(
      'adafruit_bme280',
      fromCache(BME280, 'adafruit_bme280', ['__init__.py', 'basic.py', 'protocol.py']),
    )
    const order = [...joined.matchAll(/^# ---- (\S+) ----$/gm)].map((m) => m[1])
    expect(order).toEqual(['adafruit_bme280/__init__.py', 'adafruit_bme280/protocol.py', 'adafruit_bme280/basic.py'])
    expect(joined).not.toMatch(/^from adafruit_bme280/m)
    expect(joined.match(/^# SPDX-License-Identifier: MIT$/gm)).toHaveLength(2) // __init__.py is empty
    const { mpy } = await compile(joined, { micropython: '1.18', march: 'armv7emsp', file: 'adafruit_bme280.py' })
    expect(mpy[0]).toBe(0x4d)
    expect(mpy[1]).toBe(5)
  })

  test('with advanced.py the package cannot be one module: two classes have the same name', () => {
    const files = fromCache(BME280, 'adafruit_bme280', ['__init__.py', 'basic.py', 'protocol.py', 'advanced.py'])
    const reasons = reasonsOf(() => flattenPackage('adafruit_bme280', files))
    expect(reasons).toContain(
      'Adafruit_BME280_I2C is defined by adafruit_bme280/basic.py and adafruit_bme280/advanced.py',
    )
    expect(reasons).toContain(
      'Adafruit_BME280_SPI is defined by adafruit_bme280/basic.py and adafruit_bme280/advanced.py',
    )
  })

  test('adafruit_bus_device joins and compiles', async () => {
    const files = fromCache(BUSDEVICE, 'adafruit_bus_device', ['__init__.py', 'i2c_device.py', 'spi_device.py'])
    const joined = flattenPackage('adafruit_bus_device', files)
    expect(joined).toContain(
      '_spotpear_flat["adafruit_bus_device.i2c_device"] = _spotpear_flat["adafruit_bus_device.spi_device"] = _spotpear_flat["adafruit_bus_device"]',
    )
    // The example in I2CDevice's docstring imports from the package: it is text and stays.
    expect(joined).toContain('from adafruit_bus_device.i2c_device import I2CDevice')
    const { mpy } = await compile(joined, { micropython: '1.18', march: 'armv7emsp', file: 'adafruit_bus_device.py' })
    expect(mpy[1]).toBe(5)
  })
})
