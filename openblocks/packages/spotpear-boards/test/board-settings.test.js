import fs from 'node:fs'
import path from 'node:path'
import Ajv2020 from 'ajv/dist/2020'
import { describe, expect, test } from 'vitest'
import {
  getBundledBoard,
  makeCodeSettingValues,
  resolveBoardSettings,
  settingModules,
  settingTexts,
  settingsToApply,
  settingsToStore,
  toLinkDescriptor,
  validateManifest,
  validatePack,
} from '../src/index.ts'
import { BOARDS_DIR, clone, readBoardFile } from './helpers.js'

const microbit = () => readBoardFile('bbc-microbit', 'manifest.json')
const security = () => microbit().settings[0]
const schema = new Ajv2020({ strict: false, allErrors: true }).compile(
  JSON.parse(fs.readFileSync(path.join(BOARDS_DIR, '../schema/manifest.schema.json'), 'utf8')),
)
const packSchema = new Ajv2020({ strict: false, allErrors: true }).compile(
  JSON.parse(fs.readFileSync(path.join(BOARDS_DIR, '../schema/pack.schema.json'), 'utf8')),
)

describe('the micro:bit declares its Bluetooth security', () => {
  test('three options, Just Works by default, applied through spotpear_ble', () => {
    const setting = security()
    expect(setting).toMatchObject({ id: 'ble-security', type: 'choice', default: 'just-works' })
    expect(setting.requires).toEqual({ module: 'spotpear_ble' })
    expect(setting.options.map((o) => [o.value, o.python])).toEqual([
      ['open', 'import spotpear_ble\nspotpear_ble.set_security(1)'],
      ['just-works', 'import spotpear_ble\nspotpear_ble.set_security(None)'],
      ['passkey', 'import spotpear_ble\nspotpear_ble.set_security(3)'],
    ])
  })

  test("each option names CODAL's and MakeCode's settings", () => {
    const raw = (value) =>
      Object.fromEntries(
        security()
          .options.find((o) => o.value === value)
          .raw.map((r) => [`${r.system} ${r.name}`, r.value]),
      )
    expect(raw('open')).toEqual({
      'CODAL MICROBIT_BLE_OPEN': 1,
      'CODAL MICROBIT_BLE_WHITELIST': 0,
      'CODAL MICROBIT_BLE_SECURITY_MODE': 1,
      'MakeCode microbit-dal.bluetooth.open': 1,
      'MakeCode microbit-dal.bluetooth.whitelist': 0,
      'MakeCode microbit-dal.bluetooth.security_level': null,
    })
    expect(raw('just-works')).toMatchObject({
      'CODAL MICROBIT_BLE_SECURITY_MODE': 2,
      'MakeCode microbit-dal.bluetooth.security_level': 'SECURITY_MODE_ENCRYPTION_NO_MITM',
    })
    expect(raw('passkey')).toMatchObject({
      'CODAL MICROBIT_BLE_OPEN': 0,
      'CODAL MICROBIT_BLE_WHITELIST': 1,
      'CODAL MICROBIT_BLE_SECURITY_MODE': 3,
      'MakeCode microbit-dal.bluetooth.security_level': 'SECURITY_MODE_ENCRYPTION_WITH_MITM',
    })
  })

  test('the manifest is valid for the validator and the schema', () => {
    expect(validateManifest(microbit()).errors).toEqual([])
    expect(schema(microbit())).toBe(true)
    expect(getBundledBoard('bbc-microbit').manifest.settings[0].id).toBe('ble-security')
  })

  test('the connect probe looks for the module the settings need', () => {
    expect(settingModules(microbit())).toEqual(['spotpear_ble'])
    expect(toLinkDescriptor(microbit()).modules).toEqual(['spotpear_ble'])
    const c3 = readBoardFile('spotpear-c3-minitv-144', 'manifest.json')
    expect(settingModules(c3)).toEqual(['spotpear_settings'])
    expect(toLinkDescriptor(c3).modules).toEqual(['spotpear_settings'])
    expect(toLinkDescriptor(c3).identity).toBeNull()
  })

  test('its texts are listed for the language packs', () => {
    const texts = settingTexts(microbit())
    expect(texts).toContain('Bluetooth security')
    expect(texts).toContain('No pairing required')
    expect(texts).toContain(security().options[2].description)
    expect(texts).not.toContain('just-works')
  })
})

const ESP32_BOARDS = ['spotpear-c3-minitv-144', 'spotpear-s3-lcd-128-box', 'spotpear-s3-amoled-143']

describe("the ESP32 boards' settings for the micro:bit's LED matrix and buttons", () => {
  const settingsOf = (board) => readBoardFile(board, 'manifest.json').settings

  test.each(ESP32_BOARDS)('%s: matrix size and LED colour, stored by spotpear_settings', (board) => {
    const settings = settingsOf(board)
    const round = board !== 'spotpear-c3-minitv-144'
    expect(settings.map((s) => s.id)).toEqual(
      round
        ? ['matrix-size', 'matrix-color', 'button-b', 'primary-display']
        : ['matrix-size', 'matrix-color', 'primary-display'],
    )
    expect(settings.map((s) => [s.id, s.default, s.options.map((o) => o.value)])).toEqual([
      ['matrix-size', 'full', ['full', 'corner']],
      ['matrix-color', 'red', ['red', 'white']],
      ...(round ? [['button-b', 'touch', ['touch', 'none']]] : []),
      ['primary-display', 'board', ['board', 'attached']],
    ])
    expect(validateManifest(readBoardFile(board, 'manifest.json')).errors).toEqual([])
    expect(settingModules({ settings })).toEqual(['spotpear_settings'])
  })

  test.each(ESP32_BOARDS)('%s: the default forgets the stored value, any other option stores it', (board) => {
    for (const setting of settingsOf(board)) {
      for (const option of setting.options) {
        const call =
          option.value === setting.default
            ? `spotpear_settings.reset("${setting.id}")`
            : `spotpear_settings.set("${setting.id}", "${option.value}")`
        expect(option.python).toBe(`import spotpear_settings\n${call}`)
      }
    }
  })

  test('an upload stores every setting, the default included', () => {
    const settings = settingsOf('spotpear-s3-lcd-128-box')
    const { settings: resolved } = resolveBoardSettings(
      settings,
      { 'matrix-color': { value: 'white', source: 'user' } },
      [],
    )
    expect(settingsToApply(resolved).map((s) => [s.id, s.value, s.isDefault, s.module])).toEqual([
      ['matrix-size', 'full', true, 'spotpear_settings'],
      ['matrix-color', 'white', false, 'spotpear_settings'],
      ['button-b', 'touch', true, 'spotpear_settings'],
      ['primary-display', 'board', true, 'spotpear_settings'],
    ])
    expect(settingsToStore(resolved)).toEqual({ 'matrix-color': { value: 'white', source: 'user' } })
    expect(settingTexts({ settings })).toContain('LED matrix size')
  })
})

describe("the ESP32 boards' primary display (spotpear_screens reads it when an attached display is set up)", () => {
  const primaryOf = (board) => readBoardFile(board, 'manifest.json').settings.find((s) => s.id === 'primary-display')

  test.each(ESP32_BOARDS)("%s: the board's screen by default, or the first attached display", (board) => {
    const setting = primaryOf(board)
    expect(setting).toMatchObject({
      type: 'choice',
      label: 'Primary display',
      default: 'board',
      requires: { module: 'spotpear_settings' },
    })
    expect(setting.options.map((o) => [o.value, o.label, o.python])).toEqual([
      ['board', "The board's screen", 'import spotpear_settings\nspotpear_settings.reset("primary-display")'],
      [
        'attached',
        'An attached display',
        'import spotpear_settings\nspotpear_settings.set("primary-display", "attached")',
      ],
    ])
    const texts = settingTexts({ settings: [setting] })
    expect(texts).toContain('Primary display')
    expect(texts).toContain(setting.description)
    expect(texts).toContain(setting.options[1].description)
  })

  test('the AI Dog has none: its own screen is an OLED, and its firmware has no spotpear_settings', () => {
    expect(readBoardFile('spotpear-s3-ai-dog', 'manifest.json').settings ?? []).toEqual([])
  })
})

describe('validateManifest: settings', () => {
  // [description, change, expected error path, message fragment, whether JSON Schema can say it too]
  const BAD = [
    ['not an array', (m) => (m.settings = {}), 'manifest.settings', 'expected an array'],
    ['an unknown key', (m) => (m.settings[0].colour = 'red'), 'manifest.settings[0].colour', 'unknown property'],
    ['an id not kebab-case', (m) => (m.settings[0].id = 'BLE'), 'manifest.settings[0].id', 'kebab-case'],
    ['a duplicate id', (m) => m.settings.push(clone(m.settings[0])), 'manifest.settings[1].id', 'duplicate', false],
    ['another type', (m) => (m.settings[0].type = 'number'), 'manifest.settings[0].type', 'expected one of'],
    ['no label', (m) => delete m.settings[0].label, 'manifest.settings[0].label', 'required'],
    [
      'a default that is no option',
      (m) => (m.settings[0].default = 'nope'),
      'manifest.settings[0].default',
      'not one',
      false,
    ],
    [
      'one option',
      (m) => (m.settings[0].options = [m.settings[0].options[1]]),
      'manifest.settings[0].options',
      'two',
    ],
    [
      'an option without python',
      (m) => delete m.settings[0].options[0].python,
      'manifest.settings[0].options[0].python',
      'required',
    ],
    [
      'a duplicate option',
      (m) => (m.settings[0].options[2].value = 'open'),
      'manifest.settings[0].options[2].value',
      'duplicate',
      false,
    ],
    [
      'a raw value that is an object',
      (m) => (m.settings[0].options[0].raw[0].value = {}),
      'manifest.settings[0].options[0].raw[0].value',
      'expected a string, number, boolean or null',
    ],
    [
      'a module that is no Python name',
      (m) => (m.settings[0].requires.module = 'spotpear-ble'),
      'manifest.settings[0].requires.module',
      'module name',
    ],
  ]
  test.each(BAD)('%s', (_, change, at, fragment, schemaToo = true) => {
    const m = microbit()
    change(m)
    const errors = validateManifest(m).errors
    expect(errors.find((e) => e.path === at)?.message ?? errors).toMatch(fragment)
    if (schemaToo) expect(schema(m)).toBe(false)
  })
})

describe('validatePack: the settings a pack needs of a board', () => {
  const pack = () => ({
    packVersion: 2,
    id: 'makecode-ble',
    name: 'BLE',
    boards: ['bbc-microbit'],
    driver: 'mc_ble.py',
    blocks: 'blocks.json',
    targets: { 'bbc-microbit': { settings: { 'ble-security': 'passkey' } } },
  })
  test('setting id -> option value', () => {
    expect(validatePack(pack()).errors).toEqual([])
    expect(packSchema(pack())).toBe(true)
  })
  test('ids and values are kebab-case strings', () => {
    const bad = pack()
    bad.targets['bbc-microbit'].settings = { BLE: 3 }
    expect(validatePack(bad).errors.map((e) => e.path)).toEqual([
      'pack.targets.bbc-microbit.settings.BLE',
      'pack.targets.bbc-microbit.settings.BLE',
    ])
    expect(packSchema(bad)).toBe(false)
  })
})

describe('resolveBoardSettings', () => {
  const settings = () => [security()]
  const one = (stored, requests = []) => {
    const out = resolveBoardSettings(settings(), stored, requests)
    return { ...out.settings[0], notices: out.notices }
  }

  test('nothing chosen: the default', () => {
    expect(one({})).toMatchObject({
      id: 'ble-security',
      value: 'just-works',
      source: 'default',
      isDefault: true,
      requests: [],
      notices: [],
    })
  })

  test("the person's choice", () => {
    expect(one({ 'ble-security': { value: 'open', source: 'user' } })).toMatchObject({
      value: 'open',
      source: 'user',
      isDefault: false,
    })
  })

  test("an extension's request, named by its source", () => {
    const requests = [{ source: 'extension:makecode-ble', values: { 'ble-security': 'passkey' } }]
    expect(one({}, requests)).toMatchObject({
      value: 'passkey',
      source: 'extension:makecode-ble',
      requests: [{ source: 'extension:makecode-ble', value: 'passkey' }],
      notices: [],
    })
  })

  test("the person's choice wins over an extension's; the panel is told", () => {
    const requests = [{ source: 'extension:makecode-ble', values: { 'ble-security': 'passkey' } }]
    const out = one({ 'ble-security': { value: 'just-works', source: 'user' } }, requests)
    expect(out).toMatchObject({ value: 'just-works', source: 'user', isDefault: true })
    expect(out.notices).toEqual([
      { kind: 'overridden', setting: 'ble-security', sources: ['extension:makecode-ble'], value: 'passkey' },
    ])
  })

  test('two extensions that disagree: the stricter option, and a notice naming both', () => {
    const requests = [
      { source: 'extension:makecode-a', values: { 'ble-security': 'passkey' } },
      { source: 'extension:makecode-b', values: { 'ble-security': 'open' } },
    ]
    const out = one({}, requests)
    expect(out).toMatchObject({ value: 'passkey', source: 'extension:makecode-a' })
    expect(out.notices).toEqual([
      {
        kind: 'conflict',
        setting: 'ble-security',
        sources: ['extension:makecode-a', 'extension:makecode-b'],
        values: ['passkey', 'open'],
        value: 'passkey',
      },
    ])
    expect(one({}, requests.slice().reverse())).toMatchObject({ value: 'passkey', source: 'extension:makecode-a' })
  })

  test('two extensions that agree: no notice', () => {
    const requests = [
      { source: 'extension:makecode-a', values: { 'ble-security': 'open' } },
      { source: 'extension:makecode-b', values: { 'ble-security': 'open' } },
    ]
    expect(one({}, requests)).toMatchObject({ value: 'open', source: 'extension:makecode-a', notices: [] })
  })

  test('a saved extension value stands in for its pack while the pack is not loaded, and not once it is', () => {
    const stored = { 'ble-security': { value: 'passkey', source: 'extension:makecode-gone' } }
    expect(one(stored)).toMatchObject({ value: 'passkey', source: 'extension:makecode-gone' })
    expect(one(stored, [{ source: 'extension:makecode-gone', values: {} }])).toMatchObject({ source: 'default' })
  })

  test('a value that is no option is left out, with a notice', () => {
    const out = one({ 'ble-security': { value: 'maybe', source: 'user' } }, [
      { source: 'extension:makecode-x', values: { 'ble-security': 'secure' } },
    ])
    expect(out).toMatchObject({ value: 'just-works', source: 'default' })
    expect(out.notices).toEqual([
      { kind: 'unknown-value', setting: 'ble-security', sources: ['extension:makecode-x'], value: 'secure' },
      { kind: 'unknown-value', setting: 'ble-security', sources: ['user'], value: 'maybe' },
    ])
  })

  test('a setting the board does not declare is ignored', () => {
    const out = resolveBoardSettings(settings(), { brightness: { value: 'high', source: 'user' } }, [])
    expect(out.settings.map((s) => s.id)).toEqual(['ble-security'])
    expect(out.notices).toEqual([])
  })
})

describe('settingsToStore: what a project saves', () => {
  const store = (stored, requests = []) =>
    settingsToStore(resolveBoardSettings([security()], stored, requests).settings)
  test('only values that are not the default, each with its source', () => {
    expect(store({})).toEqual({})
    expect(store({ 'ble-security': { value: 'just-works', source: 'user' } })).toEqual({})
    expect(store({ 'ble-security': { value: 'open', source: 'user' } })).toEqual({
      'ble-security': { value: 'open', source: 'user' },
    })
    expect(store({}, [{ source: 'extension:makecode-a', values: { 'ble-security': 'passkey' } }])).toEqual({
      'ble-security': { value: 'passkey', source: 'extension:makecode-a' },
    })
  })
  test('the default the person chose over an extension is kept, or the extension would win again', () => {
    const requests = [{ source: 'extension:makecode-a', values: { 'ble-security': 'passkey' } }]
    expect(store({ 'ble-security': { value: 'just-works', source: 'user' } }, requests)).toEqual({
      'ble-security': { value: 'just-works', source: 'user' },
    })
  })
})

describe('settingsToApply: what an upload runs on the board', () => {
  test('every setting, the default too, with the module it needs', () => {
    const resolved = resolveBoardSettings([security()], { 'ble-security': { value: 'passkey', source: 'user' } }, [])
    expect(settingsToApply(resolved.settings)).toEqual([
      {
        id: 'ble-security',
        label: 'Bluetooth security',
        value: 'passkey',
        python: 'import spotpear_ble\nspotpear_ble.set_security(3)',
        module: 'spotpear_ble',
        isDefault: false,
      },
    ])
    const plain = resolveBoardSettings([security()], {}, [])
    expect(settingsToApply(plain.settings)[0]).toMatchObject({
      python: 'import spotpear_ble\nspotpear_ble.set_security(None)',
      isDefault: true,
    })
  })
})

describe("makeCodeSettingValues: an extension's pxt.json yotta.config", () => {
  const read = (config) => makeCodeSettingValues([security()], config)
  const bluetooth = (values) => ({ 'microbit-dal': { bluetooth: values } })

  test("MakeCode's three Project Settings choices", () => {
    expect(read(bluetooth({ open: 1, whitelist: 0, security_level: null }))).toEqual({
      values: { 'ble-security': 'open' },
      warnings: [],
    })
    expect(read(bluetooth({ open: 0, whitelist: 1, security_level: 'SECURITY_MODE_ENCRYPTION_NO_MITM' }))).toEqual({
      values: { 'ble-security': 'just-works' },
      warnings: [],
    })
    expect(read(bluetooth({ open: 0, whitelist: 1, security_level: 'SECURITY_MODE_ENCRYPTION_WITH_MITM' }))).toEqual({
      values: { 'ble-security': 'passkey' },
      warnings: [],
    })
  })

  test('a part of a combination that only one option has', () => {
    expect(read(bluetooth({ open: 1 })).values).toEqual({ 'ble-security': 'open' })
    expect(read(bluetooth({ security_level: 'SECURITY_MODE_ENCRYPTION_WITH_MITM' })).values).toEqual({
      'ble-security': 'passkey',
    })
    // MakeCode fills what an extension leaves out with its defaults: Just Works
    expect(read(bluetooth({ open: 0, whitelist: 1 })).values).toEqual({ 'ble-security': 'just-works' })
  })

  test('no Bluetooth settings: nothing', () => {
    expect(read(undefined)).toEqual({ values: {}, warnings: [] })
    expect(read({ 'microbit-dal': { bluetooth: { tx_power: 7 } } })).toEqual({ values: {}, warnings: [] })
  })

  test('a combination none of the options has is a warning, and nothing is asked', () => {
    const out = read(bluetooth({ open: 1, whitelist: 1 }))
    expect(out.values).toEqual({})
    expect(out.warnings).toEqual([
      'yotta.config sets microbit-dal.bluetooth.open = 1, microbit-dal.bluetooth.whitelist = 1, which is none of ' +
        'the Bluetooth security choices (No pairing required, Just Works pairing, Passkey pairing): not used',
    ])
    expect(read(bluetooth({ security_level: 'SECURITY_MODE_SOMETHING' })).warnings).toHaveLength(1)
  })
})
