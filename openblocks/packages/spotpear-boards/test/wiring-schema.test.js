/**
 * The JSON Schemas of the wiring files (`schema/part.schema.json`, `wiring-rules`, `wiring-diagram`,
 * `catalogue-index`) against the hand-written validators. An editor completes a `part.yaml` from the schema and
 * the program reads it with the validator, so the two must say the same: every bundled file and every example of
 * the README passes both, every wrong document here fails both, and the property names and the allowed values of
 * the schemas are those of the code. Where they differ on purpose, the last two blocks say how.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import Ajv2020 from 'ajv/dist/2020'
import { describe, expect, test } from 'vitest'
import {
  bundledRules,
  CATALOGUE_LIMITS,
  CATALOGUE_VERSION,
  checkDiagram,
  CHECKS,
  CONTROL_KINDS,
  DIAGRAM_VERSION,
  diagramCatalogue,
  DIRECTIONS,
  HEADER_SIDES,
  INSTANCE_ID,
  LEVELS,
  loadBundledParts,
  OUTLINE_SHAPES,
  PARAM_FACTS,
  PARAM_TYPES,
  parseYaml,
  PART_KINDS,
  PART_VERSION,
  partFromSource,
  PIN_ID,
  PIN_TYPES,
  RULES_VERSION,
  validateCatalogueIndex,
  validateDiagram,
  validatePart,
  validateRules,
} from '../src/index'
import { clone } from './helpers'

const here = (path) => new URL(`../${path}`, import.meta.url)
const file = (path) => readFileSync(here(path), 'utf8')
const schemaFile = (name) => JSON.parse(file(`schema/${name}.schema.json`))

const SCHEMAS = {
  part: schemaFile('part'),
  rules: schemaFile('wiring-rules'),
  diagram: schemaFile('wiring-diagram'),
  index: schemaFile('catalogue-index'),
}
const VALIDATORS = {
  part: validatePart,
  rules: validateRules,
  diagram: validateDiagram,
  index: validateCatalogueIndex,
}
// Strict mode: an unknown keyword, a keyword without its type or a required property the schema does not
// describe is an error when the schema is compiled, not a silent no-op in somebody's editor.
const ajv = new Ajv2020({ strict: true, allErrors: true })
const COMPILED = Object.fromEntries(Object.entries(SCHEMAS).map(([format, schema]) => [format, ajv.compile(schema)]))

/**
 * What the validator and the schema say about a document.
 * @param {'part' | 'rules' | 'diagram' | 'index'} format - which file format
 * @param {unknown} doc - the parsed document
 * @returns {{validator: string[], schema: string[]}} the problems each of them finds
 */
const problems = (format, doc) => {
  const result = VALIDATORS[format](doc)
  const check = COMPILED[format]
  return {
    validator: result.ok ? [] : result.errors.map((e) => `${e.path}: ${e.message}`),
    schema: check(doc) ? [] : check.errors.map((e) => `${e.instancePath || '/'}: ${e.message}`),
  }
}
const expectAccepted = (format, doc, what) => {
  expect({ what, ...problems(format, doc) }).toEqual({ what, validator: [], schema: [] })
}
/**
 * Who refuses a document.
 * @param {'part' | 'rules' | 'diagram' | 'index'} format - which file format
 * @param {unknown} doc - the parsed document
 * @returns {{validator: boolean, schema: boolean}} whether each of them finds a problem
 */
const refusedBy = (format, doc) => {
  const found = problems(format, doc)
  return { validator: found.validator.length > 0, schema: found.schema.length > 0 }
}
/**
 * Applies each change to a copy of a good document and says who refuses the result.
 * @param {'part' | 'rules' | 'diagram' | 'index'} format - which file format
 * @param {object} good - a document both accept
 * @param {Record<string, function(object): void>} changes - what is wrong -> how to make it so
 * @returns {Record<string, {validator: boolean, schema: boolean}>} what is wrong -> who refuses it
 */
const refusals = (format, good, changes) =>
  Object.fromEntries(
    Object.entries(changes).map(([what, change]) => {
      const doc = clone(good)
      change(doc)
      return [what, refusedBy(format, doc)]
    }),
  )
const everyOne = (changes, verdict) => Object.fromEntries(Object.keys(changes).map((what) => [what, verdict]))
const BOTH = { validator: true, schema: true }

const folders = (root) =>
  readdirSync(here(root), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(here(`${root}/${entry.name}/part.yaml`)))
    .map((entry) => `${root}/${entry.name}/part.yaml`)
const PART_FILES = [...folders('parts'), ...folders('boards')]
const RULE_FILES = readdirSync(here('rules'))
  .filter((name) => name.endsWith('.yaml'))
  .map((name) => `rules/${name}`)

// A part that says everything a part on a rectangle can say.
const PART = parseYaml(
  `
part: 1
id: test-part
name: Test part
kind: module
category: test.parts
description: Everything a part can say.
version: 2
pack: test-pack
onboard: [i2c-pullups]
profiles: [electrical]
i2c: { addresses: [0x40, 0x41], fixed: [0x38] }
art: art.svg
layoutVerified: false
outline: { shape: rect, width: 8, height: 6 }
pinDefaults:
  open-drain: { tolerates: 3.6 }
params:
  voltage: { type: number, label: Voltage, default: 5, min: 0, max: 12, units: { V: 1, mV: 0.001 }, presets: [3.3, 5] }
  mode: { type: choice, label: Mode, default: slow, options: [slow, fast] }
  inverted: { type: boolean, label: Inverted, default: false }
headers:
  - { id: J1, side: left, offset: 1, step: 2, inset: 0.5, pins: [VCC, GND, SDA, SCL] }
  - { id: J2, side: right, unlabelled: true, pins: [OUT, "7"] }
  - { id: T, at: [3, 2], direction: down, exit: left, step: 1.5, pins: [T1, T2] }
pins:
  VCC: { type: power-in, needs: [3.0, 5.5], current: 12, label: V+, silk: '+', mustConnect: true }
  GND: { type: ground }
  SDA: { type: open-drain, role: i2c.sda }
  SCL: { type: open-drain, role: i2c.scl, tolerates: 5 }
  OUT: { type: power-out, volts: $voltage, current: 100, note: Follows the setting. }
  "7": { type: io, gpio: 7, firmwareId: 3, caps: [digital, pwm], tags: [strapping], volts: 3.3 }
  T1: { type: passive }
  T2: { type: passive }
controls:
  K1: { kind: button, at: [1.5, 2], label: Key, gpio: 9, note: A key. }
  PWR: { kind: led, at: [6, 1] }
internal:
  - [T1, T2]
i18n:
  de: { name: Testteil, description: Alles., params: { voltage: Spannung, mode: Modus } }
  zh-cn: { name: 测试元件 }
`,
  'test-part',
)

const DIODE = parseYaml(
  `
part: 1
id: test-diode
name: Diode
kind: passive
element: diode
polarity: { plus: A, minus: K, when: polarised, seriesResistor: true }
params:
  polarised: { type: boolean, label: Polarised, default: true }
headers:
  - { id: a, side: left, pins: [A] }
  - { id: k, side: right, pins: [K] }
pins:
  A: { type: passive }
  K: { type: passive }
`,
  'test-diode',
)

const ROUND = parseYaml(
  `
part: 1
id: test-round
name: Round board
kind: board
outline: { shape: circle, diameter: 12 }
headers:
  - { id: rim, arc: { from: 240, to: 120 }, inset: 1, step: 1, unlabelled: true, pins: [A, B, C] }
  - { id: mid, at: [5, 6], pins: [D] }
pins:
  A: { type: io }
  B: { type: io }
  C: { type: ground }
  D: { type: nc }
`,
  'test-round',
)

const POLYGON = parseYaml(
  `
part: 1
id: test-polygon
name: Odd shape
kind: passive
outline: { shape: polygon, points: [[0, 0], [8, 0], [8, 4], [0, 6]] }
headers:
  - { id: top, edge: 0, offset: 1, step: 2, inset: 0.5, pins: [A, B] }
  - { id: slope, edge: 2, pins: [C] }
  - { id: mid, at: [4, 2], exit: any, pins: [D] }
pins:
  A: { type: passive }
  B: { type: passive }
  C: { type: passive }
  D: { type: passive }
`,
  'test-polygon',
)

const RULES = parseYaml(
  `
rules: 1
id: test-rules
matrix:
  - { a: out, b: out, level: refuse, code: TWO-DRIVERS, message: '{a} and {b} both drive this wire.' }
signals:
  uart.tx: { joins: [uart.rx], shared: false, needs: uart, hint: "TX goes to the other part's RX." }
  pwm.in: {}
checks:
  voltage: refuse
  i2c-pullup: 'off'
tags:
  strapping: { level: warning, code: BOOT-PIN, message: '{a} decides how the board starts.' }
`,
  'test-rules',
)

const INDEX = parseYaml(
  `
catalogue: 1
id: acme-parts
name: Acme parts
description: Parts for the rover kit.
categories: { robots: Robots, rover.wheels: Wheels }
groups:
  - { id: kit, name: Robot kit, description: Everything., parts: [acme-motor] }
parts:
  - { id: acme-motor, path: parts/acme-motor/part.yaml }
  - { id: acme-wheel, path: wheel.yaml }
i18n:
  ja:
    name: アクメのパーツ
    description: ロボット用。
    categories: { robots: ロボット }
    groups:
      kit: { name: ロボットキット, description: 全部。 }
`,
  'index.yaml',
)

/**
 * A diagram from short forms, as the other wiring tests build theirs.
 * @param {Record<string, string>} parts - instance id -> part id
 * @param {Array.<[string, string]>} wires - pin reference pairs
 * @returns {object} a version 1 wiring diagram
 */
const diagram = (parts, wires = []) => ({
  version: 1,
  parts: Object.entries(parts).map(([id, partId], i) => ({ id, part: partId, name: id, x: i * 10, y: 0 })),
  wires: wires.map(([from, to], i) => ({ id: `w${i}`, from, to })),
})

const MOTOR = file('parts/servo/part.yaml').replace('id: servo', 'id: acme-motor')
// A diagram that says everything a diagram can say.
const DIAGRAM = {
  version: 1,
  parts: [
    {
      id: 'board',
      part: 'spotpear-c3-minitv-144',
      version: '1',
      name: 'SpotPear C3-1.44',
      x: 0,
      y: 0,
      functions: { IO6: 'pwm', IO1: 'i2c' },
    },
    { id: 'motor_1', part: 'acme-motor', name: 'Motor 1', x: 24, y: 2.5, rotation: 90, flip: true },
    { id: 'psu-1', part: 'power-supply', name: 'Power supply 1', x: 24, y: -12, rotation: 0, config: { voltage: 5 } },
    { id: 'env', part: 'bmp280-aht20', name: 'BMP280', x: -20, y: 0, config: { address: 0x77, note: 'x', on: true } },
  ],
  wires: [
    {
      id: 'w1',
      from: 'board:IO6',
      to: 'motor_1:SIG',
      color: '#ff8800',
      via: [
        [20, 3.5],
        [22, 3.5],
      ],
    },
    { id: 'w2', from: 'psu-1:V+', to: 'motor_1:V+', via: [] },
    { id: 'w-3', from: 'board:GND', to: 'motor_1:GND' },
  ],
  definitions: {
    'acme-motor': { yaml: MOTOR, art: file('parts/servo/art.svg'), source: 'https://parts.example/index.yaml' },
  },
}

describe('the schema files', () => {
  test('are draft 2020-12 schemas with an id and compile in strict mode', () => {
    for (const [format, schema] of Object.entries(SCHEMAS)) {
      expect(schema.$schema, format).toBe('https://json-schema.org/draft/2020-12/schema')
      expect(schema.$id, format).toMatch(/^https:\/\/spotpear-scratch\.github\.io\/schema\/wiring-[a-z-]+-v1\.json$/)
      expect(typeof COMPILED[format], format).toBe('function')
    }
  })

  /**
   * Every property a schema describes at one place, with its description.
   * @param {object} schema - a schema, or one of its sub-schemas
   * @param {string} path - where it is, for the message
   * @returns {string[]} the properties without a description
   */
  const undescribed = (schema, path) => {
    const root = path.split('#')[0]
    const resolve = (s) => {
      let at = s
      while (at.$ref && at.description === undefined) {
        at = at.$ref
          .slice(2)
          .split('/')
          .reduce((node, key) => node[key], SCHEMAS[root])
      }
      return at
    }
    const out = []
    const visit = (s, where) => {
      if (typeof s !== 'object' || s === null) return
      for (const [key, sub] of Object.entries(s.properties ?? {})) {
        if (typeof sub !== 'object') continue
        // `shape: { const: rect }` in a variant repeats a property that is described where the variants meet.
        if (resolve(sub).description === undefined && sub.const === undefined) out.push(`${where}.${key}`)
        visit(sub, `${where}.${key}`)
      }
      for (const key of ['items', 'additionalProperties']) visit(s[key], `${where}.${key}`)
      for (const [name, sub] of Object.entries(s.$defs ?? {})) visit(sub, `${where}.$defs.${name}`)
    }
    visit(schema, path)
    return out
  }
  test('describe every property, for the hover text', () => {
    for (const [format, schema] of Object.entries(SCHEMAS)) {
      expect(undescribed({ properties: schema.properties, $defs: schema.$defs }, `${format}#`)).toEqual([])
    }
  })

  test('the bundled files name their schema on the first line, where the YAML language server reads it', () => {
    const expected = [
      ...PART_FILES.map((path) => [path, '../../schema/part.schema.json']),
      ['parts/index.yaml', '../schema/catalogue-index.schema.json'],
      ...RULE_FILES.map((path) => [path, '../schema/wiring-rules.schema.json']),
    ]
    expect(expected.length).toBeGreaterThan(18)
    for (const [path, schema] of expected) {
      expect([path, file(path).split('\n')[0]]).toEqual([path, `# yaml-language-server: $schema=${schema}`])
      expect(existsSync(new URL(schema, here(path))), `${path} -> ${schema}`).toBe(true)
    }
  })
})

describe('what both accept', () => {
  test('every bundled part and board', () => {
    expect(PART_FILES).toContain('parts/servo/part.yaml')
    expect(PART_FILES).toContain('boards/spotpear-c3-minitv-144/part.yaml')
    for (const path of PART_FILES) expectAccepted('part', parseYaml(file(path), path), path)
  })
  test('the bundled index and every bundled rule set', () => {
    expectAccepted('index', parseYaml(file('parts/index.yaml'), 'parts/index.yaml'), 'parts/index.yaml')
    expect(RULE_FILES).toContain('rules/electrical.yaml')
    for (const path of RULE_FILES) expectAccepted('rules', parseYaml(file(path), path), path)
  })
  test('parts on a rectangle, a circle and a polygon, with every property there is', () => {
    expectAccepted('part', PART, 'rectangle')
    expectAccepted('part', DIODE, 'two pins with a polarity')
    expectAccepted('part', ROUND, 'circle')
    expectAccepted('part', POLYGON, 'polygon')
    expectAccepted('part', { ...PART, version: '2.0.1', outline: { shape: 'rect' } }, 'a rectangle sized by its pads')
    const { outline, ...unsized } = PART
    expect(outline.shape).toBe('rect')
    expectAccepted('part', unsized, 'no outline')
  })
  test('a part in two versions', () => {
    const v2 = {
      name: 'V2',
      description: 'With a second sensor.',
      looks: 'A blue board.',
      art: 'art-v2.svg',
      outline: { shape: 'rect', width: 8, height: 6 },
      facts: { ram: 2048, flash: 32768 },
      pins: { OUT: { note: 'Also the sensor.', tags: ['board-use'], volts: 5, tolerates: 5.5, current: 20 } },
      features: ['sensor'],
      without: ['test_part.slow', 'ir'],
    }
    expectAccepted('part', { ...PART, variants: { v2, v1: { name: 'V1' } } }, 'every property of a version')
  })
  test('a board whose versions look different', () => {
    const v1 = { art: 'art-v1.svg', outline: { shape: 'rect', width: 8, height: 6 } }
    expectAccepted('part', { ...PART, kind: 'board', variants: { v1, 'rev-b': {} } }, 'a picture and a shape')
    const triangle = { outline: { shape: 'polygon', points: POLYGON.outline.points.slice(0, 3) } }
    expectAccepted('part', { ...POLYGON, kind: 'board', variants: { v1: triangle } }, 'another polygon')
  })
  test('rule sets and indexes, the smallest and a full one', () => {
    expectAccepted('rules', RULES, 'full')
    expectAccepted('rules', { rules: 1, id: 'empty' }, 'smallest')
    expectAccepted('rules', { rules: 1, id: 'empty', matrix: [], signals: {}, checks: {}, tags: {} }, 'empty tables')
    expectAccepted('index', INDEX, 'full')
    expectAccepted('index', { catalogue: 1, id: 'a', name: 'A' }, 'smallest')
    const many = Array.from({ length: CATALOGUE_LIMITS.parts }, (_, i) => ({ id: `p${i}`, path: `p${i}/part.yaml` }))
    expectAccepted('index', { catalogue: 1, id: 'a', name: 'A', parts: many }, 'as many parts as allowed')
  })
  test('diagrams: empty, built from short forms, and one with via, config, functions and definitions', () => {
    expectAccepted('diagram', { version: 1, parts: [], wires: [] }, 'empty')
    expectAccepted(
      'diagram',
      diagram({ b: 'spotpear-c3-minitv-144', s: 'servo' }, [
        ['b:IO6', 's:SIG'],
        ['b:5V', 's:V+'],
        ['b:GND', 's:GND'],
      ]),
      'a servo',
    )
    // Structure only: a part nobody knows and a wire to nowhere are for the checker to report.
    expectAccepted('diagram', diagram({ x: 'gone', y: 'led' }, [['x:A', 'nobody:B.2']]), 'a part that is gone')
    expectAccepted('diagram', DIAGRAM, 'full')
    // What the diagram carries is a part the catalogue reads.
    expect(diagramCatalogue(DIAGRAM, loadBundledParts())['acme-motor'].id).toBe('acme-motor')
  })
})

describe('what both refuse', () => {
  test('a document that is no object', () => {
    for (const format of Object.keys(SCHEMAS)) {
      for (const doc of [null, [], 'text', 1])
        expect([format, doc, refusedBy(format, doc)]).toEqual([format, doc, BOTH])
    }
  })

  test('part.yaml: the head of the file', () => {
    const changes = {
      'an unknown property': (d) => (d.colour = 'red'),
      'another version': (d) => (d.part = 2),
      'the version as text': (d) => (d.part = '1'),
      'no version': (d) => delete d.part,
      'an id that is not kebab-case': (d) => (d.id = 'Test_Part'),
      'no id': (d) => delete d.id,
      'an empty name': (d) => (d.name = ''),
      'an unknown kind': (d) => (d.kind = 'sensor'),
      'no kind': (d) => delete d.kind,
      'a category in capitals': (d) => (d.category = 'Sensors'),
      'a description that is no text': (d) => (d.description = ['a']),
      'a version that is neither text nor a number': (d) => (d.version = true),
      'a version as a number with a fraction': (d) => (d.version = 1.1),
      'a pack id with a space': (d) => (d.pack = 'my pack'),
      'onboard as text': (d) => (d.onboard = 'i2c-pullups'),
      'a profile in capitals': (d) => (d.profiles = ['Strict']),
      'an unknown element': (d) => (d.element = 'inductor'),
      'a picture that is no SVG file name': (d) => (d.art = 'Art.PNG'),
      'a picture in another folder': (d) => (d.art = '../art.svg'),
      'layoutVerified as text': (d) => (d.layoutVerified = 'no'),
      'an I2C address above 0x7f': (d) => (d.i2c.addresses = [0x80]),
      'an I2C address as text': (d) => (d.i2c.addresses = ['0x40']),
      'no I2C addresses': (d) => (d.i2c.addresses = []),
      'i2c without addresses': (d) => delete d.i2c.addresses,
      'an empty list of fixed addresses': (d) => (d.i2c.fixed = []),
      'an unknown property of i2c': (d) => (d.i2c.bus = 1),
      'a pin type that does not exist in pinDefaults': (d) => (d.pinDefaults.input = { volts: 3.3 }),
      'internal as an object': (d) => (d.internal = { a: ['T1', 'T2'] }),
      'a group of one pin': (d) => (d.internal = [['T1']]),
      'a number in a group': (d) => (d.internal = [['T1', 2]]),
      'the same pin twice in a group': (d) => (d.internal = [['T1', 'T1']]),
    }
    expect(refusals('part', PART, changes)).toEqual(everyOne(changes, BOTH))
  })

  test('part.yaml: pins', () => {
    const changes = {
      'no pins': (d) => delete d.pins,
      'pins as a list': (d) => (d.pins = [{ type: 'in' }]),
      'a pin id with a colon': (d) => (d.pins['a:b'] = { type: 'passive' }),
      'a pin id with a space': (d) => (d.pins['a b'] = { type: 'passive' }),
      'a pin without a type': (d) => delete d.pins.GND.type,
      'an unknown pin type': (d) => (d.pins.GND.type = 'input'),
      'an unknown property of a pin': (d) => (d.pins.GND.colour = 'black'),
      'a pin that is no object': (d) => (d.pins.GND = 'ground'),
      'a label that is no text': (d) => (d.pins.GND.label = 0),
      'silk that is no text': (d) => (d.pins.GND.silk = 1),
      'negative volts': (d) => (d.pins.OUT.volts = -5),
      'volts as text': (d) => (d.pins.OUT.volts = '5 V'),
      'volts from something that is no parameter id': (d) => (d.pins.OUT.volts = '$Voltage!'),
      'tolerates as text': (d) => (d.pins.SCL.tolerates = 'five'),
      'negative current': (d) => (d.pins.VCC.current = -1),
      'needs with one number': (d) => (d.pins.VCC.needs = [3]),
      'needs with three numbers': (d) => (d.pins.VCC.needs = [3, 4, 5]),
      'needs as text': (d) => (d.pins.VCC.needs = ['3', '5']),
      'needs as one number': (d) => (d.pins.VCC.needs = 5),
      'needs from a parameter': (d) => (d.pins.VCC.needs = '$voltage'),
      'a role in capitals': (d) => (d.pins.SDA.role = 'I2C.SDA'),
      'a role that ends in a dot': (d) => (d.pins.SDA.role = 'i2c.'),
      'caps as text': (d) => (d.pins['7'].caps = 'pwm'),
      'a capability in capitals': (d) => (d.pins['7'].caps = ['PWM']),
      'a GPIO number that is no integer': (d) => (d.pins['7'].gpio = 7.5),
      'a negative GPIO number': (d) => (d.pins['7'].gpio = -1),
      'a firmware id as text': (d) => (d.pins['7'].firmwareId = '3'),
      'a tag with a space': (d) => (d.pins['7'].tags = ['boot pin']),
      'mustConnect as text': (d) => (d.pins.VCC.mustConnect = 'yes'),
      'a note that is no text': (d) => (d.pins.OUT.note = { en: 'x' }),
      'an unknown property in pinDefaults': (d) => (d.pinDefaults['open-drain'].colour = 'red'),
      'a type in pinDefaults': (d) => (d.pinDefaults['open-drain'].type = 'io'),
      'pinDefaults for a type that are no object': (d) => (d.pinDefaults.io = 3.3),
      'a wrong fact for a pin type the part does not use': (d) => (d.pinDefaults.analog = { volts: 'high' }),
    }
    expect(refusals('part', PART, changes)).toEqual(everyOne(changes, BOTH))
    expect(refusedBy('part', { ...PART, pins: {}, headers: [] })).toEqual(BOTH)
  })

  test('part.yaml: the outline', () => {
    const changes = {
      'an unknown shape': (d) => (d.outline = { shape: 'hexagon' }),
      'an outline without a shape': (d) => (d.outline = { width: 8 }),
      'an outline that is no object': (d) => (d.outline = 'rect'),
      'an unknown property': (d) => (d.outline.depth = 2),
      'a rectangle with a diameter': (d) => (d.outline.diameter = 8),
      'a rectangle with points': (d) => (d.outline.points = []),
      'a width below one pitch': (d) => (d.outline.width = 0.5),
      'a height as text': (d) => (d.outline.height = '6'),
    }
    expect(refusals('part', PART, changes)).toEqual(everyOne(changes, BOTH))
    const round = {
      'a circle without a diameter': (d) => delete d.outline.diameter,
      'a circle with a width': (d) => (d.outline.width = 12),
      'a diameter below one pitch': (d) => (d.outline.diameter = 0),
    }
    expect(refusals('part', ROUND, round)).toEqual(everyOne(round, BOTH))
    const polygon = {
      'a polygon without points': (d) => delete d.outline.points,
      'a polygon with two corners': (d) => (d.outline.points = d.outline.points.slice(0, 2)),
      'a corner with three numbers': (d) => (d.outline.points[0] = [0, 0, 0]),
      'a corner as text': (d) => (d.outline.points[0] = '0,0'),
      'a polygon with a diameter': (d) => (d.outline.diameter = 8),
    }
    expect(refusals('part', POLYGON, polygon)).toEqual(everyOne(polygon, BOTH))
  })

  test('part.yaml: the versions of a board', () => {
    const board = { ...PART, kind: 'board', variants: { v1: { art: 'art-v1.svg', outline: { shape: 'rect' } } } }
    const changes = {
      'variants as a list': (d) => (d.variants = ['v1']),
      'a version that is no object': (d) => (d.variants.v1 = 'art-v1.svg'),
      'a version id in capitals': (d) => (d.variants.V1 = {}),
      'an unknown property of a version': (d) => (d.variants.v1.headers = []),
      'a picture that is no SVG file name': (d) => (d.variants.v1.art = 'v1.png'),
      'an outline without a shape': (d) => (d.variants.v1.outline = { width: 8 }),
      'a rectangle with a diameter': (d) => (d.variants.v1.outline.diameter = 8),
    }
    expect(refusals('part', board, changes)).toEqual(everyOne(changes, BOTH))
    const part = { ...PART, variants: { v1: { name: 'V1', pins: { OUT: { volts: 5 } } } } }
    const versions = {
      'a version with an empty name': (d) => (d.variants.v1.name = ''),
      'a fact that is not memory': (d) => (d.variants.v1.facts = { cpu: 64 }),
      'a fact that is no whole number': (d) => (d.variants.v1.facts = { ram: 1.5 }),
      'a pin fact a version cannot change': (d) => (d.variants.v1.pins.OUT.type = 'in'),
      'a pin level from a parameter': (d) => (d.variants.v1.pins.OUT.volts = '$voltage'),
      'a feature in capitals': (d) => (d.variants.v1.features = ['Sensor']),
      'something lacked that is no module or function': (d) => (d.variants.v1.without = ['a.b.c']),
    }
    expect(refusals('part', part, versions)).toEqual(everyOne(versions, BOTH))
  })

  test('part.yaml: where a row of pads sits', () => {
    const changes = {
      'no headers': (d) => delete d.headers,
      'headers as an object': (d) => (d.headers = { J1: d.headers[0] }),
      'a header without a placement': (d) => delete d.headers[0].side,
      'a header with two placements': (d) => (d.headers[0].at = [1, 1]),
      'a header without an id': (d) => delete d.headers[0].id,
      'a header id with a space': (d) => (d.headers[0].id = 'J 1'),
      'a header without pins': (d) => delete d.headers[0].pins,
      'a header that is no object': (d) => (d.headers[0] = 'J1'),
      'an unknown property of a header': (d) => (d.headers[0].pitch = 2.54),
      'a side that does not exist': (d) => (d.headers[0].side = 'front'),
      'a pin id written as a number': (d) => (d.headers[1].pins = ['OUT', 7]),
      'an edge on a rectangle': (d) => (d.headers[0] = { id: 'J1', edge: 0, pins: d.headers[0].pins }),
      'an arc on a rectangle': (d) =>
        (d.headers[0] = { id: 'J1', arc: { from: 0, to: 90 }, pins: d.headers[0].pins }),
      'a direction on a side': (d) => (d.headers[0].direction = 'down'),
      'an exit on a side': (d) => (d.headers[0].exit = 'left'),
      'an offset with at': (d) => (d.headers[2].offset = 1),
      'an inset with at': (d) => (d.headers[2].inset = 1),
      'at with three numbers': (d) => (d.headers[2].at = [1, 2, 3]),
      'at with text': (d) => (d.headers[2].at = ['1', '2']),
      'at as an object': (d) => (d.headers[2].at = { x: 1, y: 2 }),
      'a direction that does not exist': (d) => (d.headers[2].direction = 'north'),
      'an exit that does not exist': (d) => (d.headers[2].exit = 'out'),
      'a step below half a pitch': (d) => (d.headers[0].step = 0.25),
      'a negative offset': (d) => (d.headers[0].offset = -1),
      'a negative inset': (d) => (d.headers[0].inset = -0.5),
      'unlabelled as text': (d) => (d.headers[1].unlabelled = 'yes'),
    }
    expect(refusals('part', PART, changes)).toEqual(everyOne(changes, BOTH))
    // An empty row, checked apart: its pins then sit on no header, which only the validator would notice.
    expect(refusedBy('part', { ...DIODE, headers: [{ id: 'a', side: 'left', pins: [] }] })).toEqual(BOTH)
    expect(refusedBy('part', { ...DIODE, headers: [] })).toEqual(BOTH)
    const noOutline = { 'an edge without an outline': (d) => (d.headers[0] = { id: 'a', edge: 0, pins: ['A'] }) }
    expect(refusals('part', DIODE, noOutline)).toEqual(everyOne(noOutline, BOTH))
    const round = {
      'a side on a circle': (d) => (d.headers[0] = { id: 'rim', side: 'left', pins: d.headers[0].pins }),
      'an edge on a circle': (d) => (d.headers[0] = { id: 'rim', edge: 0, pins: d.headers[0].pins }),
      'an arc beyond 360 degrees': (d) => (d.headers[0].arc.to = 400),
      'a negative angle': (d) => (d.headers[0].arc.from = -90),
      'an arc without an end': (d) => delete d.headers[0].arc.to,
      'an unknown property of an arc': (d) => (d.headers[0].arc.radius = 5),
      'an arc as a list': (d) => (d.headers[0].arc = [240, 120]),
      'an offset on an arc': (d) => (d.headers[0].offset = 1),
      'an exit on an arc': (d) => (d.headers[0].exit = 'up'),
    }
    expect(refusals('part', ROUND, round)).toEqual(everyOne(round, BOTH))
    const polygon = {
      'a side on a polygon': (d) => (d.headers[0] = { id: 'top', side: 'top', pins: d.headers[0].pins }),
      'an arc on a polygon': (d) => (d.headers[0] = { id: 'top', arc: { from: 0, to: 90 }, pins: d.headers[0].pins }),
      'an edge that is no integer': (d) => (d.headers[0].edge = 0.5),
      'a negative edge': (d) => (d.headers[0].edge = -1),
      'a direction on an edge': (d) => (d.headers[0].direction = 'right'),
    }
    expect(refusals('part', POLYGON, polygon)).toEqual(everyOne(polygon, BOTH))
  })

  test('part.yaml: parameters, controls, polarity and texts', () => {
    const changes = {
      'params as a list': (d) => (d.params = [d.params.voltage]),
      'a parameter id with a dash': (d) => (d.params['max-volts'] = d.params.voltage),
      'a parameter id that starts with a capital': (d) => (d.params.Volts = d.params.voltage),
      'an unknown parameter type': (d) => (d.params.voltage.type = 'text'),
      'a parameter without a type': (d) => delete d.params.voltage.type,
      'a parameter without a label': (d) => delete d.params.voltage.label,
      'a parameter with an empty label': (d) => (d.params.mode.label = ''),
      'a parameter without a default': (d) => delete d.params.voltage.default,
      'an unknown property of a parameter': (d) => (d.params.voltage.unit = 'V'),
      'a number with a default as text': (d) => (d.params.voltage.default = '5'),
      'a minimum as text': (d) => (d.params.voltage.min = '0'),
      'a maximum as text': (d) => (d.params.voltage.max = 'high'),
      'no units in units': (d) => (d.params.voltage.units = {}),
      'a unit of size zero': (d) => (d.params.voltage.units.kV = 0),
      'a unit with a size as text': (d) => (d.params.voltage.units.kV = '1000'),
      'units as a list': (d) => (d.params.voltage.units = ['V']),
      'no presets in presets': (d) => (d.params.voltage.presets = []),
      'a preset as text': (d) => (d.params.voltage.presets = [3.3, '5']),
      'a choice without options': (d) => delete d.params.mode.options,
      'options on a number': (d) => (d.params.voltage.options = ['3.3', '5']),
      'a range on a choice': (d) => (d.params.mode.min = 0),
      'units on a boolean': (d) => (d.params.inverted.units = { V: 1 }),
      'a choice with no options': (d) => (d.params.mode.options = []),
      'an option that is no text': (d) => (d.params.mode.options = ['slow', 2]),
      'a choice with a default that is no text': (d) => (d.params.mode.default = 1),
      'a boolean with a default as text': (d) => (d.params.inverted.default = 'no'),
      'controls as a list': (d) => (d.controls = [d.controls.K1]),
      'a control id with a space': (d) => (d.controls['K 2'] = d.controls.K1),
      'an unknown kind of control': (d) => (d.controls.K1.kind = 'slider'),
      'a control without a kind': (d) => delete d.controls.K1.kind,
      'a control without a place': (d) => delete d.controls.K1.at,
      'a control at one number': (d) => (d.controls.K1.at = [1]),
      'an unknown property of a control': (d) => (d.controls.K1.colour = 'red'),
      'a control with a GPIO number as text': (d) => (d.controls.K1.gpio = '9'),
      'a control label that is no text': (d) => (d.controls.K1.label = 1),
      'a locale in capitals': (d) => (d.i18n.DE = d.i18n.de),
      'a locale with an underscore': (d) => (d.i18n.zh_cn = { name: 'x' }),
      'a language that is no object': (d) => (d.i18n.es = 'Pieza'),
      'an unknown property of a language': (d) => (d.i18n.de.pins = { VCC: 'Plus' }),
      'a translated name that is no text': (d) => (d.i18n.de.name = 1),
      'a parameter label that is no text': (d) => (d.i18n.de.params.voltage = 5),
      'an empty parameter label': (d) => (d.i18n.de.params.voltage = ''),
      'i18n as a list': (d) => (d.i18n = [d.i18n.de]),
    }
    expect(refusals('part', PART, changes)).toEqual(everyOne(changes, BOTH))
    const diode = {
      'a polarity without minus': (d) => delete d.polarity.minus,
      'a polarity whose plus is no pin id': (d) => (d.polarity.plus = 'A:1'),
      'an unknown property of polarity': (d) => (d.polarity.forward = 2.1),
      'seriesResistor as text': (d) => (d.polarity.seriesResistor = 'yes'),
      'when as a boolean': (d) => (d.polarity.when = true),
      'polarity as text': (d) => (d.polarity = 'A to K'),
    }
    expect(refusals('part', DIODE, diode)).toEqual(everyOne(diode, BOTH))
  })

  test('a rule set', () => {
    const changes = {
      'an unknown property': (d) => (d.profiles = []),
      'another version': (d) => (d.rules = 2),
      'no id': (d) => delete d.id,
      'an id in capitals': (d) => (d.id = 'Electrical'),
      'the matrix as an object': (d) => (d.matrix = { out: 'out' }),
      'a matrix rule without b': (d) => delete d.matrix[0].b,
      'a matrix rule with an unknown pin type': (d) => (d.matrix[0].a = 'output'),
      'a level that does not exist': (d) => (d.matrix[0].level = 'fatal'),
      'a level that only a check takes': (d) => (d.matrix[0].level = 'off'),
      'a code in lower case': (d) => (d.matrix[0].code = 'two-drivers'),
      'a code with a space': (d) => (d.matrix[0].code = 'TWO DRIVERS'),
      'a matrix rule without a message': (d) => delete d.matrix[0].message,
      'an empty message': (d) => (d.matrix[0].message = ''),
      'an unknown property of a matrix rule': (d) => (d.matrix[0].hint = 'x'),
      'a role in capitals': (d) => (d.signals['UART.TX'] = {}),
      'a signal that is no object': (d) => (d.signals['pwm.in'] = 'pwm'),
      'joins as text': (d) => (d.signals['uart.tx'].joins = 'uart.rx'),
      'a joined role in capitals': (d) => (d.signals['uart.tx'].joins = ['RX']),
      'shared as text': (d) => (d.signals['uart.tx'].shared = 'no'),
      'a capability with a space': (d) => (d.signals['uart.tx'].needs = 'serial port'),
      'a hint that is no text': (d) => (d.signals['uart.tx'].hint = ['x']),
      'an unknown property of a signal': (d) => (d.signals['uart.tx'].level = 'refuse'),
      'a check that does not exist': (d) => (d.checks.overheating = 'warning'),
      'a check level that does not exist': (d) => (d.checks.voltage = 'fatal'),
      'a check switched off with a boolean': (d) => (d.checks['i2c-pullup'] = false),
      'checks as a list': (d) => (d.checks = ['voltage']),
      'a tag in capitals': (d) => (d.tags.Boot = d.tags.strapping),
      'a tag without a level': (d) => delete d.tags.strapping.level,
      'a tag that is switched off': (d) => (d.tags.strapping.level = 'off'),
      'a tag without a code': (d) => delete d.tags.strapping.code,
      'a tag without a message': (d) => delete d.tags.strapping.message,
      'an unknown property of a tag': (d) => (d.tags.strapping.a = 'io'),
    }
    expect(refusals('rules', RULES, changes)).toEqual(everyOne(changes, BOTH))
  })

  test('a diagram', () => {
    const changes = {
      'an unknown property': (d) => (d.board = 'spotpear-c3-minitv-144'),
      'another version': (d) => (d.version = 2),
      'no version': (d) => delete d.version,
      'no parts': (d) => delete d.parts,
      'no wires': (d) => delete d.wires,
      'parts as an object': (d) => (d.parts = { board: d.parts[0] }),
      'a part id with a colon': (d) => (d.parts[1].id = 'motor:1'),
      'a part without an id': (d) => delete d.parts[1].id,
      'a part id in capitals for the definition': (d) => (d.parts[1].part = 'Acme_Motor'),
      'a part without its definition': (d) => delete d.parts[1].part,
      'a part without a name': (d) => delete d.parts[1].name,
      'a part with an empty name': (d) => (d.parts[1].name = ''),
      'a part without x': (d) => delete d.parts[1].x,
      'y as text': (d) => (d.parts[1].y = '2'),
      'a part version as a number': (d) => (d.parts[0].version = 1),
      'a rotation that is no quarter turn': (d) => (d.parts[1].rotation = 45),
      'a rotation as text': (d) => (d.parts[1].rotation = '90'),
      'flip as text': (d) => (d.parts[1].flip = 'yes'),
      'a setting that is a list': (d) => (d.parts[2].config.voltage = [5]),
      'a setting that is null': (d) => (d.parts[2].config.voltage = null),
      'config as a list': (d) => (d.parts[2].config = [5]),
      'a function that is no capability name': (d) => (d.parts[0].functions.IO6 = 'PWM'),
      'a function that is a number': (d) => (d.parts[0].functions.IO6 = 1),
      'an unknown property of a part': (d) => (d.parts[1].mirror = true),
      'a wire without an id': (d) => delete d.wires[0].id,
      'a wire id with a space': (d) => (d.wires[0].id = 'wire 1'),
      'a wire without an end': (d) => delete d.wires[0].to,
      'a wire end without a pin': (d) => (d.wires[0].to = 'motor_1'),
      'a wire end with two colons': (d) => (d.wires[0].to = 'motor_1:SIG:2'),
      'a wire end as an object': (d) => (d.wires[0].from = { part: 'board', pin: 'IO6' }),
      'a colour by name': (d) => (d.wires[0].color = 'orange'),
      'a colour with three digits': (d) => (d.wires[0].color = '#f80'),
      'via as one point': (d) => (d.wires[0].via = [20, 3.5]),
      'a via point with three numbers': (d) => (d.wires[0].via = [[1, 2, 3]]),
      'a via point as text': (d) => (d.wires[0].via = [['1', '2']]),
      'an unknown property of a wire': (d) => (d.wires[0].colour = '#ff8800'),
      'a definition under an id in capitals': (d) => (d.definitions.Acme = d.definitions['acme-motor']),
      'a definition without its text': (d) => delete d.definitions['acme-motor'].yaml,
      'a definition with empty text': (d) => (d.definitions['acme-motor'].yaml = ''),
      'a definition whose text is parsed already': (d) => (d.definitions['acme-motor'].yaml = { part: 1 }),
      'a picture that is no text': (d) => (d.definitions['acme-motor'].art = 1),
      'a source that is no web address': (d) => (d.definitions['acme-motor'].source = 'file:///etc/passwd'),
      'an unknown property of a definition': (d) => (d.definitions['acme-motor'].fetched = '2026-12-14'),
      'definitions as a list': (d) => (d.definitions = [d.definitions['acme-motor']]),
    }
    expect(refusals('diagram', DIAGRAM, changes)).toEqual(everyOne(changes, BOTH))
  })

  test('an index', () => {
    const changes = {
      'an unknown property': (d) => (d.rules = {}),
      'another version': (d) => (d.catalogue = 2),
      'no id': (d) => delete d.id,
      'an id with an underscore': (d) => (d.id = 'acme_parts'),
      'no name': (d) => delete d.name,
      'a description that is no text': (d) => (d.description = 1),
      'a category id in capitals': (d) => (d.categories.Robots = 'Robots'),
      'a category name that is no text': (d) => (d.categories.robots = { en: 'Robots' }),
      'an empty category name': (d) => (d.categories.robots = ''),
      'categories as a list': (d) => (d.categories = ['robots']),
      'parts as an object': (d) => (d.parts = { 'acme-motor': 'parts/acme-motor/part.yaml' }),
      'a part without an id': (d) => delete d.parts[0].id,
      'a part id in capitals': (d) => (d.parts[0].id = 'AcmeMotor'),
      'a part without a path': (d) => delete d.parts[0].path,
      'a path from the root': (d) => (d.parts[0].path = '/parts/part.yaml'),
      'a path that leaves the folder': (d) => (d.parts[0].path = '../other/part.yaml'),
      'a path that leaves the folder on its way': (d) => (d.parts[0].path = 'a/../../b.yaml'),
      'a web address as a path': (d) => (d.parts[0].path = 'https://x.test/p.yaml'),
      'a path to something that is no YAML file': (d) => (d.parts[0].path = 'p.json'),
      'an unknown property of a part': (d) => (d.parts[0].name = 'Motor'),
      'more parts than a catalogue may list': (d) =>
        (d.parts = Array.from({ length: CATALOGUE_LIMITS.parts + 1 }, (_, i) => ({
          id: `p${i}`,
          path: `p${i}.yaml`,
        }))),
      'groups as an object': (d) => (d.groups = { kit: d.groups[0] }),
      'a group without an id': (d) => delete d.groups[0].id,
      'a group without a name': (d) => delete d.groups[0].name,
      'a group without parts': (d) => delete d.groups[0].parts,
      'a group with no parts': (d) => (d.groups[0].parts = []),
      'a group of something that is no part id': (d) => (d.groups[0].parts = ['Acme Motor']),
      'a group of numbers': (d) => (d.groups[0].parts = [1]),
      'an unknown property of a group': (d) => (d.groups[0].icon = 'kit.svg'),
      'a locale in capitals': (d) => (d.i18n.JA = d.i18n.ja),
      'a language that is no object': (d) => (d.i18n.de = 'Acme-Teile'),
      'an unknown property of a language': (d) => (d.i18n.ja.parts = {}),
      'a translated name that is no text': (d) => (d.i18n.ja.name = 1),
      'a translated category that is no text': (d) => (d.i18n.ja.categories.robots = 1),
      'a translated group that is text': (d) => (d.i18n.ja.groups.kit = 'ロボットキット'),
      'an unknown property of a translated group': (d) => (d.i18n.ja.groups.kit.parts = []),
    }
    expect(refusals('index', INDEX, changes)).toEqual(everyOne(changes, BOTH))
  })
})

describe('the schemas list what the code lists', () => {
  /**
   * The property names a validator allows at one place, read from what it says about a property it does not know.
   * @param {'part' | 'rules' | 'diagram' | 'index'} format - which file format
   * @param {object} doc - a document with a property `zzz` at that place
   * @param {string} at - the place, as the validator's paths name it
   * @returns {string[]} the names, sorted
   */
  const allowedAt = (format, doc, at) => {
    const result = VALIDATORS[format](doc)
    const error = result.errors.find((e) => e.path === `${at}.zzz` && e.message.startsWith('unknown property'))
    if (!error) throw new Error(`the validator said nothing about ${at}.zzz`)
    return error.message
      .replace(/^unknown property \(allowed: |\)$/g, '')
      .split(', ')
      .sort()
  }
  const described = (...schemas) => [...new Set(schemas.flatMap((schema) => Object.keys(schema.properties)))].sort()
  const zzz = { zzz: 1 }

  test('part.yaml: the same property names at every level', () => {
    const { $defs } = SCHEMAS.part
    expect(described(SCHEMAS.part)).toEqual(allowedAt('part', zzz, 'part'))
    expect(described($defs.pin)).toEqual(allowedAt('part', { pins: { A: zzz } }, 'part.pins.A'))
    // `pinDefaults` takes every fact of a pin but its type.
    expect(described($defs.pinFacts)).toEqual(described($defs.pin).filter((key) => key !== 'type'))
    expect(described($defs.headerOnSide, $defs.headerOnEdge, $defs.headerOnArc, $defs.headerAt)).toEqual(
      allowedAt('part', { headers: [zzz] }, 'part.headers[0]'),
    )
    const round = { outline: { shape: 'circle', diameter: 4 }, headers: [{ id: 'a', pins: ['A'], arc: zzz }] }
    expect(described($defs.headerOnArc.properties.arc)).toEqual(allowedAt('part', round, 'part.headers[0].arc'))
    expect(described($defs.outlineRect, $defs.outlineCircle, $defs.outlinePolygon)).toEqual(
      allowedAt('part', { outline: zzz }, 'part.outline'),
    )
    expect(described($defs.paramNumber, $defs.paramChoice, $defs.paramBoolean)).toEqual(
      allowedAt('part', { params: { a: zzz } }, 'part.params.a'),
    )
    expect(described($defs.control)).toEqual(allowedAt('part', { controls: { K: zzz } }, 'part.controls.K'))
    expect(described(SCHEMAS.part.properties.i2c)).toEqual(allowedAt('part', { i2c: zzz }, 'part.i2c'))
    expect(described(SCHEMAS.part.properties.polarity)).toEqual(allowedAt('part', { polarity: zzz }, 'part.polarity'))
    expect(described($defs.texts)).toEqual(allowedAt('part', { i18n: { de: zzz } }, 'part.i18n.de'))
    const version = SCHEMAS.part.properties.variants.additionalProperties
    expect(described(version)).toEqual(allowedAt('part', { variants: { v1: zzz } }, 'part.variants.v1'))
    // A board's version says how it looks; the rest is its manifest's, and the schema's descriptions say so.
    expect(allowedAt('part', { kind: 'board', variants: { v1: zzz } }, 'part.variants.v1')).toEqual([
      'art',
      'outline',
    ])
    expect(described(version.properties.pins.additionalProperties)).toEqual(
      allowedAt(
        'part',
        { pins: { A: { type: 'io' } }, variants: { v1: { pins: { A: zzz } } } },
        'part.variants.v1.pins.A',
      ),
    )
    expect(described(version.properties.facts)).toEqual(
      allowedAt('part', { variants: { v1: { facts: zzz } } }, 'part.variants.v1.facts'),
    )
  })
  test('rule set, diagram and index: the same property names at every level', () => {
    const rules = SCHEMAS.rules.properties
    expect(described(SCHEMAS.rules)).toEqual(allowedAt('rules', zzz, 'rules'))
    expect(described(rules.matrix.items)).toEqual(allowedAt('rules', { matrix: [zzz] }, 'rules.matrix[0]'))
    expect(described(rules.signals.additionalProperties)).toEqual(
      allowedAt('rules', { signals: { a: zzz } }, 'rules.signals.a'),
    )
    expect(described(rules.tags.additionalProperties)).toEqual(
      allowedAt('rules', { tags: { a: zzz } }, 'rules.tags.a'),
    )

    const wiring = SCHEMAS.diagram.properties
    expect(described(SCHEMAS.diagram)).toEqual(allowedAt('diagram', zzz, 'wiring'))
    expect(described(wiring.parts.items)).toEqual(allowedAt('diagram', { parts: [zzz] }, 'wiring.parts[0]'))
    expect(described(wiring.wires.items)).toEqual(allowedAt('diagram', { wires: [zzz] }, 'wiring.wires[0]'))
    expect(described(wiring.definitions.additionalProperties)).toEqual(
      allowedAt('diagram', { definitions: { a: zzz } }, 'wiring.definitions.a'),
    )

    const index = SCHEMAS.index.properties
    const texts = SCHEMAS.index.$defs.texts
    expect(described(SCHEMAS.index)).toEqual(allowedAt('index', zzz, 'index'))
    expect(described(index.parts.items)).toEqual(allowedAt('index', { parts: [zzz] }, 'index.parts[0]'))
    expect(described(index.groups.items)).toEqual(allowedAt('index', { groups: [zzz] }, 'index.groups[0]'))
    expect(described(texts)).toEqual(allowedAt('index', { i18n: { de: zzz } }, 'index.i18n.de'))
    expect(described(texts.properties.groups.additionalProperties)).toEqual(
      allowedAt('index', { i18n: { de: { groups: { g: zzz } } } }, 'index.i18n.de.groups.g'),
    )
  })
  test('the same versions, pin types, kinds, levels, checks and limits', () => {
    const part = SCHEMAS.part
    expect(part.properties.part.const).toBe(PART_VERSION)
    expect(part.properties.kind.enum).toEqual(PART_KINDS)
    expect(part.$defs.pin.properties.type.enum).toEqual(PIN_TYPES)
    expect(Object.keys(part.properties.pinDefaults.properties)).toEqual(PIN_TYPES)
    expect(part.properties.outline.properties.shape.enum).toEqual(OUTLINE_SHAPES)
    expect(
      [part.$defs.outlineRect, part.$defs.outlineCircle, part.$defs.outlinePolygon].map(
        (s) => s.properties.shape.const,
      ),
    ).toEqual(OUTLINE_SHAPES)
    expect(part.$defs.headerOnSide.properties.side.enum).toEqual(HEADER_SIDES)
    expect(part.$defs.headerAt.properties.direction.enum).toEqual(DIRECTIONS)
    expect(part.$defs.headerAt.properties.exit.enum).toEqual([...DIRECTIONS, 'any'])
    expect(part.$defs.param.properties.type.enum).toEqual(PARAM_TYPES)
    expect(
      [part.$defs.paramNumber, part.$defs.paramChoice, part.$defs.paramBoolean].map((s) => s.properties.type.const),
    ).toEqual(PARAM_TYPES)
    expect(part.$defs.control.properties.kind.enum).toEqual(CONTROL_KINDS)
    // The facts a parameter may set are the ones that take "$name".
    const facts = Object.entries(part.$defs.pin.properties).filter(([, schema]) => schema.$ref === '#/$defs/fact')
    expect(facts.map(([name]) => name).sort()).toEqual([...PARAM_FACTS].sort())
    expect(part.$defs.pinId.pattern).toBe(PIN_ID.source)

    const rules = SCHEMAS.rules
    expect(rules.properties.rules.const).toBe(RULES_VERSION)
    expect(rules.$defs.pinType.enum).toEqual(PIN_TYPES)
    expect(rules.$defs.level.enum).toEqual(LEVELS)
    expect(rules.$defs.checkLevel.enum).toEqual([...LEVELS, 'off'])
    expect(Object.keys(rules.properties.checks.properties)).toEqual(CHECKS)

    const wiring = SCHEMAS.diagram
    expect(wiring.properties.version.const).toBe(DIAGRAM_VERSION)
    expect(wiring.$defs.instanceId.pattern).toBe(INSTANCE_ID.source)
    expect(wiring.$defs.pinRef.pattern).toBe(`${INSTANCE_ID.source.slice(0, -1)}:${PIN_ID.source.slice(1)}`)

    const index = SCHEMAS.index
    expect(index.properties.catalogue.const).toBe(CATALOGUE_VERSION)
    expect(index.properties.parts.maxItems).toBe(CATALOGUE_LIMITS.parts)
  })
})

describe('where the two differ', () => {
  // A schema describes one value at a time. What holds between two places of a file is the validator's to
  // check, and the schema's descriptions say so.
  test('only the validator checks references inside a file and unique ids', () => {
    const ONLY_VALIDATOR = { validator: true, schema: false }
    const part = {
      'a header with a pin that is not in pins': (d) => d.headers[1].pins.push('NOPE'),
      'a pin on no header': (d) => (d.pins.SPARE = { type: 'passive' }),
      'a pin on two headers': (d) => d.headers[1].pins.push('T1'),
      'two headers with one id': (d) => (d.headers[1].id = 'J1'),
      'a fact from a parameter the part does not have': (d) => (d.pins.OUT.volts = '$level'),
      'a fact from a parameter that is no number': (d) => (d.pins.OUT.volts = '$mode'),
      'a fact from a parameter with a negative default': (d) => (d.params.voltage.default = -1),
      'a minimum above the maximum': (d) => (d.params.voltage.min = 24),
      'a default below the minimum': (d) => (d.params.voltage.min = 6),
      'a default above the maximum': (d) => (d.params.voltage.default = 12.5),
      'a default that is none of the options': (d) => (d.params.mode.default = 'medium'),
      'a supply range the wrong way round': (d) => (d.pins.VCC.needs = [5.5, 3]),
      'a group with a pin that is not in pins': (d) => d.internal.push(['GND', 'GND2']),
      'a pin in two groups': (d) => d.internal.push(['T1', 'GND']),
      'a label for a parameter the part does not have': (d) => (d.i18n.de.params.torque = 'Drehmoment'),
    }
    expect(refusals('part', PART, part)).toEqual(everyOne(part, ONLY_VALIDATOR))
    const diode = {
      'a polarity that names no pin': (d) => (d.polarity.plus = 'ANODE'),
      'a polarity that depends on no parameter': (d) => (d.polarity.when = 'electrolytic'),
    }
    expect(refusals('part', DIODE, diode)).toEqual(everyOne(diode, ONLY_VALIDATOR))
    const polygon = { 'an edge the polygon does not have': (d) => (d.headers[0].edge = 4) }
    expect(refusals('part', POLYGON, polygon)).toEqual(everyOne(polygon, ONLY_VALIDATOR))
    const triangle = { shape: 'polygon', points: POLYGON.outline.points.slice(0, 3) }
    const versions = {
      'a version of a part that is no board without a name': (d) => (d.variants = { v1: {} }),
      "a version's pin that is not in pins": (d) => (d.variants = { v1: { name: 'V1', pins: { NOPE: {} } } }),
      'a version of a board with a name': (d) => {
        d.kind = 'board'
        d.variants = { v1: { name: 'V1' } }
      },
      "a version with another kind of shape than the part's": (d) => {
        d.kind = 'board'
        d.variants = { v1: { outline: { shape: 'circle', diameter: 8 } } }
      },
      'a version whose polygon lacks an edge a row sits on': (d) => {
        d.kind = 'board'
        d.headers[1].edge = 3
        d.variants = { v1: { outline: triangle } }
      },
    }
    expect(refusals('part', POLYGON, versions)).toEqual(everyOne(versions, ONLY_VALIDATOR))

    const wiring = {
      'two parts with one id': (d) => (d.parts[1].id = 'board'),
      'two wires with one id': (d) => (d.wires[1].id = 'w1'),
    }
    expect(refusals('diagram', DIAGRAM, wiring)).toEqual(everyOne(wiring, ONLY_VALIDATOR))
    const index = {
      'one part listed twice': (d) => (d.parts[1].id = 'acme-motor'),
      'two groups with one id': (d) => d.groups.push(d.groups[0]),
      'a group with a part the index does not list': (d) => d.groups[0].parts.push('acme-gearbox'),
    }
    expect(refusals('index', INDEX, index)).toEqual(everyOne(index, ONLY_VALIDATOR))
  })

  test('a mistake in pinDefaults is reported there, once, and not at every pin of the type', () => {
    const doc = clone(PART)
    doc.pinDefaults['open-drain'].tolerates = 'five'
    const found = validatePart(doc)
    expect(found.errors.map((e) => e.path)).toEqual(['part.pinDefaults.open-drain.tolerates'])
  })

  test('a version that YAML reads as another number has to be written in quotes', () => {
    const text = (version) => README_MOTION.replace("version: '1.2'", `version: ${version}`)
    const bare = validatePart(parseYaml(text('1.10'), 'part.yaml'))
    expect(bare.errors).toEqual([{ path: 'part.version', message: expect.stringContaining('quotes') }])
    expect(validatePart(parseYaml(text("'1.10'"), 'part.yaml')).value.version).toBe('1.10')
    expect(validatePart(parseYaml(text('3'), 'part.yaml')).value.version).toBe('3')
  })

  test('an index that lists no parts, as the bundled one, may name the parts of its groups freely', () => {
    const doc = clone(INDEX)
    delete doc.parts
    expect(refusedBy('index', doc)).toEqual({ validator: false, schema: false })
  })
})

// The examples of the README's "Wiring: parts, rules and diagrams" section, word for word. The first test
// fails when one of the two is changed without the other.
const README_THERMISTOR = `
# yaml-language-server: $schema=../../schema/part.schema.json
part: 1
id: acme-thermistor
name: Thermistor
kind: passive
category: basics
description: A resistor that changes with temperature.
element: resistor
outline: { shape: rect, width: 5, height: 2 }
params:
  resistance:
    type: number
    label: Resistance at 25 °C
    default: 10000
    min: 0
    units: { Ω: 1, kΩ: 1000 }
    presets: [10000, 100000]
headers:
  - { id: a, side: left, unlabelled: true, pins: [A] }
  - { id: b, side: right, unlabelled: true, pins: [B] }
pins:
  A: { type: passive }
  B: { type: passive }
`
const README_MOTION = `
part: 1
id: acme-motion
name: Motion sensor
kind: module
category: rover
description: Its output is high while something moves in front of it.
version: '1.2'
headers:
  - { id: J1, side: left, pins: [VCC, OUT, GND] }
pins:
  VCC: { type: power-in, needs: [4.5, 12], current: 1 }
  OUT: { type: out, role: digital.out, volts: 3.3 }
  GND: { type: ground }
i18n:
  de:
    name: Bewegungsmelder
    description: Der Ausgang ist an, solange sich davor etwas bewegt.
  zh-cn: { name: 人体感应模块 }
`
const README_RULES = `
rules: 1
id: classroom
matrix:
  - { a: io, b: io, level: refuse, code: PINS-JOINED, message: '{a} and {b} are two processor pins.' }
signals:
  pwm.in: { needs: pwm }
  uart.tx: { joins: [uart.rx], shared: false, needs: uart, hint: "TX goes to the other part's RX." }
checks:
  undervoltage: error
  i2c-pullup: 'off'
tags:
  strapping: { level: refuse, code: BOOT-PIN, message: '{a} decides how the board starts. {a.note}' }
`
const README_DIAGRAM = `
{
  "version": 1,
  "parts": [
    {
      "id": "board",
      "part": "spotpear-c3-minitv-144",
      "version": "1",
      "name": "SpotPear C3-1.44",
      "x": 0,
      "y": 0,
      "functions": { "IO6": "digital" }
    },
    { "id": "motion1", "part": "acme-motion", "version": "1.2", "name": "Motion sensor 1", "x": 26, "y": 2 },
    {
      "id": "psu1",
      "part": "power-supply",
      "name": "Power supply 1",
      "x": 26,
      "y": 10,
      "rotation": 180,
      "config": { "voltage": 9 }
    }
  ],
  "wires": [
    { "id": "w1", "from": "psu1:V+", "to": "motion1:VCC", "color": "#d32f2f" },
    { "id": "w2", "from": "psu1:GND", "to": "board:GND" },
    { "id": "w3", "from": "motion1:GND", "to": "board:GND" },
    { "id": "w4", "from": "motion1:OUT", "to": "board:IO6", "via": [[22, 4.5]] }
  ],
  "definitions": {
    "acme-motion": { "yaml": "(the text of its part.yaml)", "source": "https://parts.example/index.yaml" }
  }
}
`
const README_INDEX = `
catalogue: 1
id: acme-parts
name: Acme rover parts
description: Parts for the rover kit.
categories: { rover: Rover }
groups:
  - { id: kit, name: Rover kit, description: Everything for the rover., parts: [acme-motion, acme-thermistor] }
parts:
  - { id: acme-motion, path: parts/acme-motion/part.yaml }
  - { id: acme-thermistor, path: parts/acme-thermistor/part.yaml }
i18n:
  de: { name: Acme-Rover-Bauteile, categories: { rover: Rover }, groups: { kit: { name: Rover-Set } } }
`
const README_MODELINE = `
# yaml-language-server: $schema=../../schema/part.schema.json
`

describe('the examples of the README', () => {
  test('are the ones checked here', () => {
    const readme = file('README.md')
    const start = readme.indexOf('\n## Wiring: parts, rules and diagrams\n')
    const end = readme.indexOf('\n## API\n')
    expect(start).toBeGreaterThan(0)
    expect(end).toBeGreaterThan(start)
    const blocks = [...readme.slice(start, end).matchAll(/```(\w+)\n([\s\S]*?)```/g)]
    expect(blocks.map(([, language, text]) => [language, text.trim()])).toEqual([
      ['yaml', README_THERMISTOR.trim()],
      ['yaml', README_MOTION.trim()],
      ['yaml', README_RULES.trim()],
      ['json', README_DIAGRAM.trim()],
      ['yaml', README_INDEX.trim()],
      ['yaml', README_MODELINE.trim()],
    ])
  })
  test('the two parts, the rule set and the index pass the validator and the schema', () => {
    expectAccepted('part', parseYaml(README_THERMISTOR, 'thermistor'), 'thermistor')
    expectAccepted('part', parseYaml(README_MOTION, 'motion sensor'), 'motion sensor')
    expectAccepted('rules', parseYaml(README_RULES, 'rule set'), 'rule set')
    expectAccepted('index', parseYaml(README_INDEX, 'index'), 'index')
    // The schema the first example names is the one the bundled parts name.
    expect(README_THERMISTOR.trim().split('\n')[0]).toBe(README_MODELINE.trim())
  })
  test('the parts are ones a catalogue may bring, in the languages they say', () => {
    const thermistor = partFromSource({ yaml: README_THERMISTOR }, 'thermistor')
    expect(thermistor.params.resistance.units).toEqual({ Ω: 1, kΩ: 1000 })
    const motion = partFromSource({ yaml: README_MOTION }, 'motion sensor')
    expect([motion.version, motion.pins.OUT.role, motion.i18n.de.name]).toEqual([
      '1.2',
      'digital.out',
      'Bewegungsmelder',
    ])
    const index = validateCatalogueIndex(parseYaml(README_INDEX, 'index')).value
    expect(index.parts.map((entry) => entry.id).sort()).toEqual([motion.id, thermistor.id].sort())
    expect(index.groups[0].parts.sort()).toEqual([motion.id, thermistor.id].sort())
    expect(Object.keys(index.categories)).toEqual([motion.category])
  })
  test('the diagram passes both, and with the text of its part it is a circuit without findings', () => {
    const saved = JSON.parse(README_DIAGRAM)
    expectAccepted('diagram', saved, 'diagram')
    saved.definitions['acme-motion'].yaml = README_MOTION
    const wiring = validateDiagram(saved).value
    const catalogue = diagramCatalogue(wiring, loadBundledParts())
    expect(catalogue['acme-motion'].name).toBe('Motion sensor')
    expect(checkDiagram(wiring, catalogue, bundledRules()).map((finding) => finding.code)).toEqual([])
  })
})
