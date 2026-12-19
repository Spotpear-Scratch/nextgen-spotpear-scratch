/**
 * Drafting a pack from a driver's API, curating it, and the generic part.
 */
import { validateBlocks, validatePack } from '@spotpear/boards'
import { describe, expect, test } from 'vitest'
import { applyCuration, draftPack, draftPart, scanPythonApi } from '../src/index.ts'

const SHA = 'a'.repeat(64)
const fetchList = {
  module: 'chip',
  sources: [
    {
      name: 'r',
      repo: 'https://github.com/o/r',
      version: '1.0.0',
      licence: 'MIT',
      files: [{ url: 'https://raw.githubusercontent.com/o/r/1.0.0/chip.py', sha256: SHA, as: 'chip.py' }],
    },
  ],
}

const I2C_DRIVER = `
class Chip_I2C:
    def __init__(self, i2c, address=0x77, *, mode=1):
        pass

    @property
    def temperature(self):
        return 1

    @property
    def sea_level_pressure(self):
        return 1013

    @sea_level_pressure.setter
    def sea_level_pressure(self, v):
        pass

    def read_raw(self, channel=0):
        return 0

    def reset(self):
        pass
`

const PIN_DRIVER = `
class DHT22:
    def __init__(self, pin):
        pass

    def measure(self):
        pass
`

describe('draftPack', () => {
  test('an I2C CircuitPython driver: an engine menu, one object per engine, blocks from the API', () => {
    const draft = draftPack(scanPythonApi(I2C_DRIVER), {
      id: 'drv-chip',
      name: 'CHIP',
      boards: ['spotpear-c3-minitv-144'],
      bus: 'i2c',
      module: 'chip',
      className: 'Chip_I2C',
      addresses: ['0x77', '0x76'],
      circuitpython: true,
      fetch: fetchList,
    })
    expect(validatePack(draft.pack).errors).toEqual([])
    expect(validateBlocks(draft.blocks).errors).toEqual([])
    const blocks = draft.blocks.categories[0].blocks
    expect(blocks.map((b) => [b.opcode, b.blockType, b.text])).toEqual([
      ['temperature', 'reporter', 'CHIP on I2C [ENGINE] temperature'],
      ['seaLevelPressure', 'reporter', 'CHIP on I2C [ENGINE] sea level pressure'],
      ['setSeaLevelPressure', 'command', 'set CHIP on I2C [ENGINE] sea level pressure to [SEA_LEVEL_PRESSURE]'],
      ['readRaw', 'reporter', 'CHIP on I2C [ENGINE] read raw channel [CHANNEL]'],
      ['reset', 'command', 'CHIP on I2C [ENGINE] reset'],
    ])
    expect(blocks[0].python).toEqual({
      code: '${INSTANCE}.temperature',
      order: 'ATOMIC',
      imports: ['import spotpear_parts', 'import chip'],
      instance: {
        name: 'chipI2c',
        code:
          'chip.Chip_I2C(spotpear_parts.i2c(${ENGINE:field}), ' +
          'spotpear_parts.address(spotpear_parts.i2c(${ENGINE:field}), (0x77, 0x76), "CHIP"))',
      },
    })
    expect(blocks[2].python.code).toBe('${INSTANCE}.sea_level_pressure = ${SEA_LEVEL_PRESSURE=0}\n')
    expect(blocks[3].python.code).toBe('${INSTANCE}.read_raw(${CHANNEL=0})')
    expect(draft.blocks.categories[0].menus).toEqual({ i2c: { source: 'engines:i2c:enabled' } })
    expect(draft.pack.peripherals).toEqual([{ id: 'chip', name: 'CHIP', bus: 'i2c', addresses: ['0x77', '0x76'] }])
  })

  test('a pin driver: the pin is the engine of the object', () => {
    const draft = draftPack(scanPythonApi(PIN_DRIVER), {
      id: 'drv-dht',
      name: 'DHT22',
      boards: ['spotpear-c3-minitv-144'],
      bus: 'pin',
      module: 'dht',
      className: 'DHT22',
      fetch: { ...fetchList, module: 'chip' },
    })
    const [measure] = draft.blocks.categories[0].blocks
    expect(measure.engine).toEqual({ number: 'PIN' })
    expect(measure.text).toBe('DHT22 on pin [PIN] measure')
    expect(measure.python.instance.code).toBe('dht.DHT22(machine.Pin(pin_gpio(${PIN:field})))')
    expect(measure.python.imports).toEqual(['import machine', 'import dht'])
  })

  test('one address is a tuple of one', () => {
    const draft = draftPack(scanPythonApi(I2C_DRIVER), {
      id: 'drv-chip',
      name: 'CHIP',
      boards: ['*'],
      bus: 'i2c',
      module: 'chip',
      className: 'Chip_I2C',
      addresses: ['0x29'],
      fetch: fetchList,
    })
    expect(draft.blocks.categories[0].blocks[0].python.instance.code).toContain('(0x29,), "CHIP")')
  })

  test('a constructor parameter without a value is an error', () => {
    expect(() =>
      draftPack(scanPythonApi('class D:\n    def __init__(self, width, i2c):\n        pass\n'), {
        id: 'drv-d',
        name: 'D',
        boards: ['*'],
        bus: 'i2c',
        module: 'd',
        className: 'D',
        fetch: fetchList,
      }),
    ).toThrow('no value for the constructor\'s "width"')
  })
})

describe('applyCuration', () => {
  const draft = draftPack(scanPythonApi(I2C_DRIVER), {
    id: 'drv-chip',
    name: 'CHIP',
    boards: ['*'],
    bus: 'i2c',
    module: 'chip',
    className: 'Chip_I2C',
    addresses: ['0x77'],
    fetch: fetchList,
  })

  test('rewords, hides, orders and adds', () => {
    const curated = applyCuration(draft.blocks, {
      category: { name: 'Chip sensor' },
      texts: { temperature: 'CHIP [ENGINE] temperature (°C)' },
      hide: ['readRaw', 'seaLevelPressure'],
      order: ['reset', '---', 'temperature'],
      add: [{ opcode: 'hello', blockType: 'command', text: 'hello', python: { code: 'pass\n' } }],
      instance: 'chip.Chip_I2C(i2c(${ENGINE:field}))',
    })
    const [category] = curated.categories
    expect(category.name).toBe('Chip sensor')
    expect(category.blocks.map((b) => (b === '---' ? b : b.opcode))).toEqual([
      'reset',
      '---',
      'temperature',
      'setSeaLevelPressure',
      'hello',
    ])
    expect(category.blocks[2].text).toBe('CHIP [ENGINE] temperature (°C)')
    expect(category.blocks[2].python.instance.code).toBe('chip.Chip_I2C(i2c(${ENGINE:field}))')
    expect(validateBlocks(curated).errors).toEqual([])
  })

  test('an order naming no block is an error', () => {
    expect(() => applyCuration(draft.blocks, { order: ['nope'] })).toThrow('no block "nope"')
  })
})

describe('draftPart', () => {
  test('an I2C module', () => {
    expect(
      draftPart({
        id: 'chip',
        name: 'CHIP',
        description: 'A chip.',
        category: 'sensors',
        pack: 'drv-chip',
        bus: 'i2c',
        addresses: ['0x77', '0x76'],
      }),
    ).toContain('i2c:\n  addresses: [0x77, 0x76]\nheaders:\n  - { id: J1, side: left, pins: [VCC, GND, SCL, SDA] }\n')
  })
})

describe('inheritance', () => {
  test('a subclass gets the blocks of its base in the same file', () => {
    const api = scanPythonApi(
      'class Base:\n    def __init__(self):\n        pass\n\n    @property\n    def temperature(self):\n        return 1\n\n' +
        'class Base_I2C(Base):\n    def __init__(self, i2c, address=0x77):\n        pass\n',
    )
    const draft = draftPack(api, {
      id: 'drv-chip',
      name: 'CHIP',
      boards: ['*'],
      bus: 'i2c',
      module: 'chip',
      className: 'Base_I2C',
      fetch: fetchList,
    })
    expect(draft.blocks.categories[0].blocks.map((b) => b.opcode)).toEqual(['temperature'])
    expect(draft.blocks.categories[0].blocks[0].python.instance.code).toBe('chip.Base_I2C(i2c(${ENGINE:field}))')
  })
})
