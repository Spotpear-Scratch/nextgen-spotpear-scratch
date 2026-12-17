/**
 * Block packs (TODO 39): pack.json and index validators, the `requires.api` comparison, board matching and the
 * category clash check.
 */
import { describe, expect, test } from 'vitest'
import {
  apiSatisfies,
  assertPack,
  assertPackIndex,
  BoardValidationError,
  clashingCategoryIds,
  driverModuleName,
  packAppliesToBoard,
  validatePack,
  validatePackIndex,
  validatePackTranslation,
} from '../src/index.ts'
import { clone, setAt } from './helpers.js'

const goodPack = () => ({
  packVersion: 1,
  id: 'my-sensors',
  name: 'My sensors',
  description: 'BMP280 and friends',
  version: '1.0.0',
  icon: 'icon.svg',
  boards: ['spotpear-c3-minitv-144', '*'],
  requires: { api: '>=1.0', features: ['i2c', 'gpio'] },
  peripherals: [
    {
      id: 'bmp280',
      name: 'BMP280',
      bus: 'i2c',
      addresses: ['0x76', 119],
      idRegister: { reg: '0xD0', len: 1, expect: ['0x58'] },
    },
    { id: 'ds18b20', name: 'DS18B20', bus: 'onewire' },
  ],
  driver: 'sensors.py',
  blocks: 'blocks.json',
  translations: { 'zh-cn': 'translations/zh-cn.json', de: 'translations/de.json' },
  targets: { 'spotpear-c3-minitv-144': { driver: 'esp32/sensors.py', unavailable: { sensors_tilt: 'no compass' } } },
})

describe('validatePack', () => {
  test('a full pack is valid and typed', () => {
    const result = validatePack(goodPack())
    expect(result.errors).toEqual([])
    expect(result.value.id).toBe('my-sensors')
    expect(assertPack(goodPack()).boards).toEqual(['spotpear-c3-minitv-144', '*'])
  })

  test('the minimal pack is valid', () => {
    expect(validatePack({ packVersion: 1, id: 'p', name: 'P', boards: ['*'], blocks: 'blocks.json' }).ok).toBe(true)
  })

  const BAD = [
    ['not an object', null, [], 'pack', 'expected an object'],
    ['unknown key', 'extra', 1, 'pack.extra', 'unknown property'],
    ['wrong version', 'packVersion', 3, 'pack.packVersion', 'unsupported version 3'],
    ['id not kebab', 'id', 'My_Pack', 'pack.id', 'kebab-case'],
    ['missing name', 'name', undefined, 'pack.name', 'required'],
    ['bad version', 'version', 'v1', 'pack.version', 'expected a version'],
    ['boards empty', 'boards', [], 'pack.boards', 'must not be empty'],
    ['boards entry', 'boards[0]', 'Not a board', 'pack.boards[0]', 'board id or "*"'],
    ['requires key', 'requires.python', '3', 'pack.requires.python', 'unknown property'],
    ['requires api', 'requires.api', '>1', 'pack.requires.api', 'expected ">=1.0"'],
    ['requires feature', 'requires.features[1]', 'laser', 'pack.requires.features[1]', 'unknown feature "laser"'],
    [
      'peripheral bus',
      'peripherals[0].bus',
      'can',
      'pack.peripherals[0].bus',
      'expected one of i2c, onewire, gpio, spi, uart',
    ],
    ['peripheral address', 'peripherals[0].addresses[0]', 'x76', 'pack.peripherals[0].addresses[0]', '"0x..."'],
    ['peripheral id dup', 'peripherals[1].id', 'bmp280', 'pack.peripherals[1].id', 'duplicate peripheral id'],
    ['idRegister len', 'peripherals[0].idRegister.len', 0, 'pack.peripherals[0].idRegister.len', 'must be >= 1'],
    [
      'idRegister expect empty',
      'peripherals[0].idRegister.expect',
      [],
      'pack.peripherals[0].idRegister.expect',
      'must not be empty',
    ],
    ['driver not a module file', 'driver', 'driver.txt', 'pack.driver', '<module>.py'],
    ['missing blocks', 'blocks', undefined, 'pack.blocks', 'required'],
    ['translation file', 'translations.de', 1, 'pack.translations.de', 'expected a string'],
    ['translation language', 'translations.zh-CN', 'x.json', 'pack.translations.zh-CN', 'lower case'],
    ['target not an object', 'targets.x', 1, 'pack.targets.x', 'expected an object'],
    ['target key', 'targets.spotpear-c3-minitv-144.extra', 1, 'pack.targets.spotpear-c3-minitv-144.extra', 'unknown'],
    [
      'target driver of another module',
      'targets.spotpear-c3-minitv-144.driver',
      'esp32/other.py',
      'pack.targets.spotpear-c3-minitv-144.driver',
      'same module name',
    ],
    [
      'target unavailable reason',
      'targets.spotpear-c3-minitv-144.unavailable.sensors_tilt',
      true,
      'pack.targets.spotpear-c3-minitv-144.unavailable.sensors_tilt',
      'expected a string',
    ],
  ]
  for (const [description, dotted, value, expectedPath, fragment] of BAD) {
    test(description, () => {
      const input = dotted === null ? value : setAt(clone(goodPack()), dotted, value)
      const result = validatePack(dotted === null ? value : input)
      expect(result.ok).toBe(false)
      const hit = result.errors.find((e) => e.path === expectedPath)
      expect(hit, `expected an error at ${expectedPath}, got ${JSON.stringify(result.errors)}`).toBeDefined()
      expect(hit.message).toContain(fragment)
    })
  }

  test("a target is for one of the pack's boards", () => {
    const pack = { ...goodPack(), boards: ['bbc-microbit'] }
    const hit = validatePack(pack).errors.find((e) => e.path === 'pack.targets.spotpear-c3-minitv-144')
    expect(hit?.message).toContain('not in pack.boards')
  })

  test('assertPack throws with every problem', () => {
    expect(() => assertPack({ packVersion: 1 })).toThrow(BoardValidationError)
    expect(() => assertPack({ packVersion: 1 })).toThrow(/pack\.id: required.*pack\.name: required/)
  })
})

describe('validatePackTranslation', () => {
  test('texts by their English text', () => {
    const result = validatePackTranslation({
      texts: { 'car stop': '小车停止', 'when [PIN] pulsed': '当 [PIN] 脉冲' },
    })
    expect(result.errors).toEqual([])
    expect(result.value.texts['car stop']).toBe('小车停止')
  })

  test('only texts, and only strings', () => {
    const result = validatePackTranslation({ texts: { a: 1 }, sentences: {} })
    expect(result.errors.map((e) => e.path)).toEqual(['translation.sentences', 'translation.texts["a"]'])
  })
})

describe('validatePackIndex', () => {
  const index = () => ({
    packsVersion: 1,
    name: 'C3 header packs',
    packs: [
      { id: 'a', url: 'https://packs.test/a/pack.json' },
      { id: 'b', url: 'b/pack.json' },
    ],
  })
  test('good', () => {
    expect(validatePackIndex(index()).ok).toBe(true)
    expect(assertPackIndex(index()).packs).toHaveLength(2)
    expect(validatePackIndex({ packsVersion: 1, name: 'empty', packs: [] }).ok).toBe(true)
  })
  test('bad', () => {
    const paths = (input) => validatePackIndex(input).errors.map((e) => `${e.path}: ${e.message}`)
    expect(paths(setAt(index(), 'packsVersion', 3))[0]).toContain('index.packsVersion: unsupported version 3')
    expect(paths(setAt(index(), 'packs[1].id', 'a'))[0]).toContain('index.packs[1].id: duplicate pack id "a"')
    expect(paths(setAt(index(), 'packs[0].url', undefined))[0]).toBe('index.packs[0].url: required')
    expect(paths(setAt(index(), 'packs[0].extra', 1))[0]).toContain('index.packs[0].extra: unknown property')
    expect(() => assertPackIndex({})).toThrow('invalid pack index')
  })
})

describe('helpers', () => {
  test('packAppliesToBoard', () => {
    const pack = assertPack(goodPack())
    expect(packAppliesToBoard(pack, 'spotpear-c3-minitv-144')).toBe(true)
    expect(packAppliesToBoard(pack, 'other')).toBe(true) // '*'
    expect(packAppliesToBoard({ ...pack, boards: ['spotpear-c3-minitv-144'] }, 'other')).toBe(false)
  })

  test('apiSatisfies', () => {
    expect(apiSatisfies('>=1.0', '1.0.0')).toBe(true)
    expect(apiSatisfies('>=1.2', '1.10.0')).toBe(true)
    expect(apiSatisfies('>=1.2', '1.1.9')).toBe(false)
    expect(apiSatisfies('>=1.0', '2.0.0')).toBe(false) // another major
    expect(apiSatisfies('^1.1', '1.3')).toBe(true)
    expect(apiSatisfies('1.0', '1.0.5')).toBe(true)
    expect(apiSatisfies('=1.0', '1.0.5')).toBe(false)
    expect(apiSatisfies('=1.0', '1.0')).toBe(true)
    expect(apiSatisfies('>=1.0', null)).toBeNull()
    expect(apiSatisfies('nonsense', '1.0')).toBeNull()
  })

  test('driverModuleName and clashingCategoryIds', () => {
    expect(driverModuleName('sensors.py')).toBe('sensors')
    expect(driverModuleName('lib/ds18b20.py')).toBe('ds18b20')
    const cats = (...ids) => ({ categories: ids.map((id) => ({ id })) })
    expect(clashingCategoryIds(cats('pin', 'strip'), cats('pin', 'display'))).toEqual(['pin'])
    expect(clashingCategoryIds(cats('strip'), cats('pin'))).toEqual([])
  })
})
