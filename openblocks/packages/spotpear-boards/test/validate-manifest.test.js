import { describe, expect, test } from 'vitest'
import { assertManifest, BoardValidationError, validateManifest } from '../src/index.ts'
import { c3Manifest, clone, readBoardFile, setAt } from './helpers.js'

describe('validateManifest: good manifests', () => {
  test('the bundled C3 manifest is valid', () => {
    const result = validateManifest(c3Manifest())
    expect(result.ok).toBe(true)
    expect(result.errors).toEqual([])
    expect(result.value.deviceId).toBe('spotpear')
  })

  test('the bundled example-blink manifest is valid', () => {
    expect(validateManifest(readBoardFile('example-blink', 'manifest.json')).ok).toBe(true)
  })

  test('the older {bootloader, partitionTable, app} firmware shape is accepted', () => {
    const m = c3Manifest()
    m.firmware = {
      version: '1',
      flashSize: '16MB',
      bootloader: { addr: 0, url: 'b.bin' },
      partitionTable: { addr: 32768, url: 'p.bin' },
      app: { addr: 65536, url: 'a.bin' },
    }
    expect(validateManifest(m).ok).toBe(true)
  })

  test('a minimal manifest without firmware, pins or features is valid', () => {
    const m = {
      manifestVersion: 1,
      id: 'tiny',
      deviceId: 'tiny',
      name: 'Tiny',
      icon: 'icon.svg',
      programMode: ['upload'],
      connection: { transport: 'serial', baudRate: 9600 },
      blocks: 'blocks.json',
      python: { module: 'tiny' },
    }
    expect(validateManifest(m)).toEqual({ ok: true, value: m, errors: [] })
  })
})

/** [description, dotted path to change, new value (undefined deletes), expected error path, message fragment] */
const BAD_CASES = [
  ['not an object', null, null, 'manifest', 'expected an object'],
  ['unknown top-level key', 'bogus', 1, 'manifest.bogus', 'unknown property'],
  ['missing manifestVersion', 'manifestVersion', undefined, 'manifest.manifestVersion', 'required'],
  ['unsupported manifestVersion', 'manifestVersion', 2, 'manifest.manifestVersion', 'unsupported version 2'],
  ['non-integer manifestVersion', 'manifestVersion', 1.5, 'manifest.manifestVersion', 'expected an integer'],
  ['id not kebab-case', 'id', 'Spot_Pear', 'manifest.id', 'kebab-case'],
  ['empty id', 'id', '', 'manifest.id', 'must not be empty'],
  ['deviceId with underscore', 'deviceId', 'spot_pear', 'manifest.deviceId', 'lowercase letters and digits'],
  ['deviceId with hyphen', 'deviceId', 'spot-pear', 'manifest.deviceId', 'lowercase letters and digits'],
  ['deviceId not a string', 'deviceId', 5, 'manifest.deviceId', 'expected a string'],
  ['missing name', 'name', undefined, 'manifest.name', 'required'],
  ['vendor not a string', 'vendor', 7, 'manifest.vendor', 'expected a string'],
  ['missing icon', 'icon', undefined, 'manifest.icon', 'required'],
  ['tags not an array', 'tags', 'microPython', 'manifest.tags', 'expected an array'],
  ['tag not a string', 'tags', ['a', 2], 'manifest.tags[1]', 'expected a string'],
  ['helpUrl not a string', 'helpUrl', {}, 'manifest.helpUrl', 'expected a string'],
  ['missing programMode', 'programMode', undefined, 'manifest.programMode', 'required'],
  ['empty programMode', 'programMode', [], 'manifest.programMode', 'must not be empty'],
  ['unknown programMode', 'programMode', ['debug'], 'manifest.programMode[0]', 'expected one of upload, realtime'],
  ['missing connection', 'connection', undefined, 'manifest.connection', 'required'],
  ['connection not an object', 'connection', 'serial', 'manifest.connection', 'expected an object'],
  ['unknown connection key', 'connection.parity', 'none', 'manifest.connection.parity', 'unknown property'],
  ['unknown transport', 'connection.transport', 'ble', 'manifest.connection.transport', 'expected one of serial'],
  ['missing baudRate', 'connection.baudRate', undefined, 'manifest.connection.baudRate', 'required'],
  ['baudRate not a number', 'connection.baudRate', '115200', 'manifest.connection.baudRate', 'expected a number'],
  ['baudRate zero', 'connection.baudRate', 0, 'manifest.connection.baudRate', 'must be >= 1'],
  [
    'recovery not an array',
    'connection.recovery',
    'reset-pulse',
    'manifest.connection.recovery',
    'expected an array',
  ],
  [
    'unknown recovery strategy',
    'connection.recovery',
    ['soft-reset'],
    'manifest.connection.recovery[0]',
    'expected one of reset-pulse, reacquire',
  ],
  ['baudRate fractional', 'connection.baudRate', 1.5, 'manifest.connection.baudRate', 'expected an integer'],
  ['pnpIds not strings', 'connection.pnpIds', [1], 'manifest.connection.pnpIds[0]', 'expected a string'],
  ['probe not an object', 'connection.probe', 'Spot', 'manifest.connection.probe', 'expected an object'],
  ['unknown probe key', 'connection.probe.regex', 'x', 'manifest.connection.probe.regex', 'unknown property'],
  [
    'bannerPrefix not a string',
    'connection.probe.bannerPrefix',
    1,
    'manifest.connection.probe.bannerPrefix',
    'expected a string',
  ],
  ['firmware not an object', 'firmware', [], 'manifest.firmware', 'expected an object'],
  ['unknown firmware key', 'firmware.md5', 'x', 'manifest.firmware.md5', 'unknown property'],
  ['missing firmware version', 'firmware.version', undefined, 'manifest.firmware.version', 'required'],
  ['flashSize not a string', 'firmware.flashSize', 16, 'manifest.firmware.flashSize', 'expected a string'],
  ['images not an array', 'firmware.images', {}, 'manifest.firmware.images', 'expected an array'],
  [
    'image not an object',
    'firmware.images[0]',
    'bootloader.bin',
    'manifest.firmware.images[0]',
    'expected an object',
  ],
  ['unknown image key', 'firmware.images[0].md5', 'x', 'manifest.firmware.images[0].md5', 'unknown property'],
  ['image without name', 'firmware.images[0].name', undefined, 'manifest.firmware.images[0].name', 'required'],
  ['image addr missing', 'firmware.images[1].addr', undefined, 'manifest.firmware.images[1].addr', 'required'],
  ['image addr not hex', 'firmware.images[1].addr', '8000', 'manifest.firmware.images[1].addr', '"0x..." string'],
  ['image addr negative', 'firmware.images[1].addr', -1, 'manifest.firmware.images[1].addr', 'must be >= 0'],
  ['image url missing', 'firmware.images[2].url', undefined, 'manifest.firmware.images[2].url', 'required'],
  [
    'duplicate image name',
    'firmware.images[2].name',
    'bootloader',
    'manifest.firmware.images[2].name',
    'duplicate image name',
  ],
  ['firmware without any image', 'firmware', { version: '1' }, 'manifest.firmware.images', 'required'],
  [
    'legacy image with unknown key',
    'firmware',
    { version: '1', app: { addr: 0, url: 'a', name: 'app' } },
    'manifest.firmware.app.name',
    'unknown property',
  ],
  ['missing blocks', 'blocks', undefined, 'manifest.blocks', 'required'],
  ['missing python', 'python', undefined, 'manifest.python', 'required'],
  ['unknown python key', 'python.version', '3', 'manifest.python.version', 'unknown property'],
  ['missing python module', 'python.module', undefined, 'manifest.python.module', 'required'],
  [
    'python imports not strings',
    'python.imports',
    ['import x', null],
    'manifest.python.imports[1]',
    'expected a string',
  ],
  ['python setup not a string', 'python.setup', ['init()'], 'manifest.python.setup', 'expected a string'],
  ['firmware built not a date', 'firmware.built', '10 Sep 2026', 'manifest.firmware.built', 'YYYY-MM-DD'],
  ['pins not an array', 'pins', {}, 'manifest.pins', 'expected an array'],
  ['pin not an object', 'pins[0]', 'P0', 'manifest.pins[0]', 'expected an object'],
  ['pin without name', 'pins[0].name', undefined, 'manifest.pins[0].name', 'required'],
  [
    'pin capabilities not strings',
    'pins[1].capabilities',
    [1],
    'manifest.pins[1].capabilities[0]',
    'expected a string',
  ],
  ['unknown pin key', 'pins[2].voltage', 3.3, 'manifest.pins[2].voltage', 'unknown property'],
  ['features not strings', 'features', [{}], 'manifest.features[0]', 'expected a string'],
]

describe("validateManifest: the board's own packs", () => {
  test('a string index, an {index, mode} object; a bad mode or key is reported', () => {
    const base = clone(c3Manifest())
    expect(validateManifest({ ...base, packs: 'packs/index.json' }).ok).toBe(true)
    expect(validateManifest({ ...base, packs: { index: 'packs/index.json', mode: 'replace' } }).ok).toBe(true)
    expect(validateManifest({ ...base, packs: { index: 'packs/index.json' } }).ok).toBe(true)
    const badMode = validateManifest({ ...base, packs: { index: 'x', mode: 'only' } })
    expect(badMode.ok).toBe(false)
    expect(badMode.errors.map((e) => e.path)).toContain('manifest.packs.mode')
    expect(validateManifest({ ...base, packs: { mode: 'replace' } }).ok).toBe(false)
    expect(validateManifest({ ...base, packs: { index: 'x', extra: 1 } }).ok).toBe(false)
    expect(validateManifest({ ...base, packs: 7 }).ok).toBe(false)
  })
})

describe('validateManifest: bad manifests report the path', () => {
  for (const [description, dotted, value, expectedPath, fragment] of BAD_CASES) {
    test(description, () => {
      const input = dotted === null ? value : setAt(c3Manifest(), dotted, value)
      const result = validateManifest(input)
      expect(result.ok).toBe(false)
      expect(result.value).toBeNull()
      const hit = result.errors.find((e) => e.path === expectedPath)
      expect(hit, `expected an error at ${expectedPath}, got ${JSON.stringify(result.errors)}`).toBeDefined()
      expect(hit.message).toContain(fragment)
    })
  }

  test('all problems are collected, not just the first', () => {
    const m = clone(c3Manifest())
    delete m.name
    delete m.icon
    m.connection.baudRate = 'fast'
    const result = validateManifest(m)
    expect(result.errors.map((e) => e.path).sort()).toEqual([
      'manifest.connection.baudRate',
      'manifest.icon',
      'manifest.name',
    ])
  })

  test('assertManifest throws a BoardValidationError naming every path', () => {
    const m = setAt(c3Manifest(), 'deviceId', 'no-good')
    delete m.name
    let error
    try {
      assertManifest(m)
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(BoardValidationError)
    expect(error.errors).toHaveLength(2)
    expect(error.message).toContain('manifest.deviceId')
    expect(error.message).toContain('manifest.name: required')
    expect(assertManifest(c3Manifest()).id).toBe('spotpear-c3-minitv-144')
  })
})

describe('connectionIcon', () => {
  test('is optional and must be a string when present', () => {
    const base = clone(c3Manifest())
    delete base.connectionIcon
    expect(validateManifest(base).ok).toBe(true)
    expect(validateManifest({ ...base, connectionIcon: 'connection.svg' }).ok).toBe(true)
    const bad = validateManifest({ ...base, connectionIcon: 7 })
    expect(bad.ok).toBe(false)
    expect(bad.errors.map((e) => e.path)).toContain('manifest.connectionIcon')
  })
})
