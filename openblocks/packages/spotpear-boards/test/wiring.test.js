/**
 * The wiring model (docs/design-wiring.md): the restricted YAML, the part / rule-set / diagram validators, pin
 * geometry, nets, the electrical checker and the bindings the Code tab reads.
 */
import { describe, expect, test } from 'vitest'
import {
  assertPart,
  assertRules,
  bestUnit,
  buildNets,
  bundledRules,
  checkConnection,
  checkDiagram,
  connectionTargets,
  fillTemplate,
  findingSentences,
  flipLayout,
  formatParam,
  insideOutline,
  layoutPart,
  loadBundledParts,
  mergeRuleSets,
  paramValue,
  parseYaml,
  pinFunctions,
  resolveBindings,
  resolvePart,
  rotateLayout,
  signalName,
  validateDiagram,
  validatePart,
  validateRules,
} from '../src/index.ts'

const part = (text) => assertPart(parseYaml(text, 'test part'))

const BOARD = part(`
part: 1
id: test-board
name: Board
kind: board
pinDefaults:
  io: { volts: 3.3, tolerates: 3.6, caps: [digital, pwm, i2c, uart] }
headers:
  - { id: L, side: left, pins: [3V3, 5V, GND, GND2] }
  - { id: R, side: right, pins: [IO1, IO2, IO3, IO4, IN5, "6"] }
pins:
  3V3: { type: power-out, volts: 3.3, current: 500 }
  5V: { type: power-out, volts: 5 }
  GND: { type: ground }
  GND2: { type: ground, label: GND }
  IO1: { type: io, gpio: 1, firmwareId: 11, caps: [digital, pwm, adc, i2c, uart] }
  IO2: { type: io, gpio: 2, firmwareId: 12 }
  IO3: { type: io, gpio: 3, firmwareId: 13, tags: [strapping], note: Held low at reset it enters download mode. }
  IO4: { type: io, gpio: 4, firmwareId: 14 }
  IN5: { type: in, gpio: 5, firmwareId: 15, tolerates: 3.6, caps: [digital, adc] }
  "6": { type: nc, note: It is wired to the flash chip. }
internal:
  - [GND, GND2]
`)

const UART = part(`
part: 1
id: uart-module
name: UART module
kind: module
headers:
  - { id: J1, side: left, pins: [VCC, GND, TX, RX] }
pins:
  VCC: { type: power-in, needs: [3.0, 5.5], current: 40 }
  GND: { type: ground }
  TX: { type: out, role: uart.tx, volts: 3.3 }
  RX: { type: in, role: uart.rx, tolerates: 3.6 }
`)

const SENSOR5 = part(`
part: 1
id: sensor5
name: Five volt sensor
kind: module
headers:
  - { id: J1, side: left, pins: [VCC, GND, OUT] }
pins:
  VCC: { type: power-in, needs: [4.5, 5.5], current: 600 }
  GND: { type: ground }
  OUT: { type: out, role: analog.out, volts: 5 }
`)

const CATALOGUE = { ...loadBundledParts(), [BOARD.id]: BOARD, [UART.id]: UART, [SENSOR5.id]: SENSOR5 }
const RULES = bundledRules()

/**
 * A diagram from short forms.
 * @param {Record<string, string>} parts - instance id -> part id
 * @param {Array.<[string, string]>} wires - pin reference pairs
 * @returns {object} a version 1 wiring diagram
 */
const diagram = (parts, wires = []) => ({
  version: 1,
  parts: Object.entries(parts).map(([id, partId], i) => ({ id, part: partId, name: id, x: i * 10, y: 0 })),
  wires: wires.map(([from, to], i) => ({ id: `w${i}`, from, to })),
})

const connect = (d, from, to) => checkConnection(d, CATALOGUE, RULES, { from, to })
const codes = (verdicts) => verdicts.map((v) => v.code)

describe('restricted YAML', () => {
  test('plain data parses, hex numbers are numbers and 3V3 is text', () => {
    expect(parseYaml('a: [3V3, 0x76, 3.3, no]\n', 'x')).toEqual({ a: ['3V3', 0x76, 3.3, 'no'] })
  })
  test('anchors, aliases, merge keys and custom tags are refused', () => {
    expect(() => parseYaml('a: &x 1\nb: *x\n', 'f.yaml')).toThrow(/f\.yaml: .*not allowed/)
    expect(() => parseYaml('a: !secret 1\n', 'f.yaml')).toThrow(/custom tags/)
    expect(() => parseYaml('a: 1\na: 2\n', 'f.yaml')).toThrow(/f\.yaml/)
  })
})

describe('part definitions', () => {
  test('a good part gets ids, labels and the defaults of its pin types', () => {
    expect(BOARD.pins.IO2).toMatchObject({ id: 'IO2', label: 'IO2', volts: 3.3, tolerates: 3.6, gpio: 2 })
    expect(BOARD.pins.IO2.caps).toEqual(['digital', 'pwm', 'i2c', 'uart'])
    expect(BOARD.pins.IO1.caps).toContain('adc')
    expect(BOARD.pins.GND2.label).toBe('GND')
  })
  test('a bare number as a pin id says to quote it', () => {
    const result = validatePart(
      parseYaml(
        'part: 1\nid: p\nname: P\nkind: module\nheaders: [{id: a, side: left, pins: [34]}]\npins: {"34": {type: in}}\n',
        'x',
      ),
    )
    expect(result.ok).toBe(false)
    expect(result.errors[0].message).toMatch(/write "34" in quotes/)
  })
  test('pins and headers must agree', () => {
    const base = { part: 1, id: 'p', name: 'P', kind: 'module' }
    const errors = (extra) => validatePart({ ...base, ...extra }).errors.map((e) => `${e.path}: ${e.message}`)
    expect(
      errors({ headers: [{ id: 'a', side: 'left', pins: ['A', 'B'] }], pins: { A: { type: 'in' } } }).join('\n'),
    ).toMatch(/no pin "B"/)
    expect(
      errors({
        headers: [{ id: 'a', side: 'left', pins: ['A'] }],
        pins: { A: { type: 'in' }, C: { type: 'in' } },
      }).join('\n'),
    ).toMatch(/part\.pins\.C: the pin is on no header/)
    expect(
      errors({
        headers: [{ id: 'a', side: 'left', pins: ['A'] }],
        pins: { A: { type: 'sideways' } },
        colour: 'red',
      }).join('\n'),
    ).toMatch(/unknown property[\s\S]*expected one of/)
  })
})

describe('pin geometry', () => {
  test('pins sit one pitch apart along their side', () => {
    const layout = layoutPart(BOARD)
    expect(layout.height).toBe(7)
    expect(layout.outline).toEqual({ shape: 'rect' })
    expect(layout.pins['3V3']).toEqual({ x: 0, y: 1, side: 'left', nx: -1, ny: 0, room: 1 })
    expect(layout.pins.GND2).toMatchObject({ x: 0, y: 4, side: 'left' })
    expect(layout.pins.IO1).toMatchObject({ x: layout.width, y: 1, side: 'right', nx: 1, ny: 0 })
  })
  test('a quarter turn clockwise moves the left side to the top', () => {
    const layout = layoutPart(BOARD)
    const turned = rotateLayout(layout, 90)
    expect([turned.width, turned.height]).toEqual([layout.height, layout.width])
    expect(turned.pins['3V3']).toEqual({ x: layout.height - 1, y: 0, side: 'top', nx: 0, ny: -1, room: 1 })
    expect(rotateLayout(layout, 360)).toEqual(layout)
  })
  test('a rectangle of a given size: rows spaced by "step", moved inwards by "inset"', () => {
    const layout = layoutPart(
      part(`
part: 1
id: wide
name: Wide
kind: module
outline: { shape: rect, width: 12, height: 6 }
headers:
  - { id: T, side: top, offset: 1, step: 2, inset: 1, pins: [A, B, C] }
  - { id: B1, side: bottom, offset: 2, pins: [D] }
  - { id: B2, side: bottom, offset: 3, pins: [E] }
pins: { A: { type: in }, B: { type: in }, C: { type: in }, D: { type: ground }, E: { type: ground } }
`),
    )
    expect([layout.width, layout.height]).toEqual([12, 6])
    expect(layout.pins.A).toEqual({ x: 2, y: 1, side: 'top', nx: 0, ny: -1, room: 2 })
    expect(layout.pins.C).toMatchObject({ x: 6, y: 1 })
    expect(layout.pins.D).toMatchObject({ x: 3, y: 6, side: 'bottom' })
    expect(layout.pins.E).toMatchObject({ x: 7, y: 6 })
  })
  test('a circle: pads spread along an arc, each facing away from the centre', () => {
    const round = part(`
part: 1
id: round
name: Round
kind: module
outline: { shape: circle, diameter: 10 }
headers:
  - { id: rim, arc: { from: 270, to: 90 }, pins: [W, N, E] }
  - { id: row, at: [4, 8], exit: down, pins: [S1, S2] }
pins: { W: { type: in }, N: { type: in }, E: { type: in }, S1: { type: ground }, S2: { type: ground } }
`)
    const layout = layoutPart(round)
    expect(layout.outline).toEqual({ shape: 'circle', cx: 5, cy: 5, r: 5 })
    expect(layout.pins.W).toMatchObject({ x: 0, y: 5, side: 'left', nx: -1, ny: 0 })
    expect(layout.pins.N).toMatchObject({ x: 5, y: 0, side: 'top', nx: 0, ny: -1 })
    expect(layout.pins.E).toMatchObject({ x: 10, y: 5, side: 'right', nx: 1, ny: 0 })
    expect(layout.pins.S2).toEqual({ x: 5, y: 8, side: 'bottom', nx: 0, ny: 1, room: 1 })
    const turned = rotateLayout(layout, 90)
    expect(turned.pins.N).toMatchObject({ x: 10, y: 5, side: 'right', nx: 1, ny: 0 })
    expect(insideOutline(layout, 5, 5)).toBe(true)
    expect(insideOutline(layout, 0.5, 0.5)).toBe(false)
    expect(insideOutline(layout, 0.5, 0.5, 3)).toBe(true)
  })
  test('a polygon: a row is centred on its edge and faces outwards, whichever way the corners run', () => {
    const shape = (points) =>
      part(`
part: 1
id: poly
name: Poly
kind: module
outline: { shape: polygon, points: ${points} }
headers:
  - { id: slope, edge: ${points.startsWith('[[0, 0]') ? 1 : 2}, pins: [A, B] }
  - { id: base, edge: ${points.startsWith('[[0, 0]') ? 2 : 1}, offset: 0, pins: [C] }
pins: { A: { type: in }, B: { type: in }, C: { type: ground } }
`)
    // A right triangle with its right angle at the top left; the slope runs from (8, 0) down to (0, 6).
    const clockwise = layoutPart(shape('[[0, 0], [8, 0], [0, 6]]'))
    expect([clockwise.width, clockwise.height]).toEqual([8, 6])
    expect(clockwise.pins.A).toMatchObject({ x: 4.4, y: 2.7, nx: 0.6, ny: 0.8, side: 'bottom' })
    expect(clockwise.pins.B).toMatchObject({ x: 3.6, y: 3.3 })
    expect(clockwise.pins.C).toMatchObject({ x: 0, y: 5, nx: -1, ny: 0, side: 'left' })
    const counter = layoutPart(shape('[[8, 0], [0, 0], [0, 6]]'))
    expect(counter.pins.A).toMatchObject({ nx: 0.6, ny: 0.8 })
    expect(counter.pins.C).toMatchObject({ x: 0, y: 1, nx: -1, ny: 0 })
    expect(insideOutline(clockwise, 1, 1)).toBe(true)
    expect(insideOutline(clockwise, 7, 5)).toBe(false)
  })
  test('a way of placing pads that does not fit the outline is an error', () => {
    const errors = (yaml) =>
      validatePart(parseYaml(yaml, 't'))
        .errors.map((e) => e.message)
        .join('\n')
    const head = 'part: 1\nid: x\nname: X\nkind: module\npins: { A: { type: in } }\n'
    expect(errors(`${head}headers: [{ id: h, arc: { from: 0, to: 90 }, pins: [A] }]`)).toMatch(
      /"arc" places pads on a circle outline; this one is a rect/,
    )
    expect(
      errors(`${head}outline: { shape: circle, diameter: 8 }\nheaders: [{ id: h, side: left, pins: [A] }]`),
    ).toMatch(/"side" places pads on a rect outline/)
    expect(errors(`${head}headers: [{ id: h, pins: [A] }]`)).toMatch(/exactly one of "side", "edge", "arc" or "at"/)
    expect(
      errors(
        `${head}outline: { shape: polygon, points: [[0, 0], [4, 0]] }\nheaders: [{ id: h, at: [1, 1], pins: [A] }]`,
      ),
    ).toMatch(/at least three corners/)
  })
  test('a flipped part is mirrored left to right, pads, keys and the way wires leave', () => {
    const layout = layoutPart(BOARD)
    const flipped = flipLayout(layout)
    expect(flipped.pins['3V3']).toMatchObject({ x: layout.width, y: 1, side: 'right', nx: 1, ny: 0 })
    expect(flipped.pins.IO1).toMatchObject({ x: 0, y: 1, side: 'left', nx: -1 })
    expect(flipLayout(flipped)).toEqual(layout)
    expect(
      validateDiagram({ version: 1, parts: [{ id: 'a', part: 'x', name: 'A', x: 0, y: 0, flip: true }], wires: [] })
        .value.parts[0].flip,
    ).toBe(true)
  })
  test('controls are placed and turn with the part', () => {
    const keyed = part(`
part: 1
id: keyed
name: Keyed
kind: board
outline: { shape: rect, width: 8, height: 4 }
headers: [{ id: h, side: left, pins: [A] }]
pins: { A: { type: io } }
controls:
  K1: { kind: button, at: [2, 1], gpio: 8, note: User button. }
`)
    expect(keyed.controls.K1).toEqual({
      id: 'K1',
      kind: 'button',
      label: 'K1',
      at: [2, 1],
      gpio: 8,
      note: 'User button.',
    })
    expect(layoutPart(keyed).controls.K1).toEqual({ x: 2, y: 1 })
    expect(rotateLayout(layoutPart(keyed), 90).controls.K1).toEqual({ x: 3, y: 2 })
  })
})

describe('two-pin parts', () => {
  const found = (d) => checkDiagram(d, CATALOGUE, RULES).map((v) => v.code)
  test('a supply through a resistor to ground is no short', () => {
    const d = diagram({ b: 'test-board', r: 'resistor' }, [['b:3V3', 'r:A']])
    expect(connect(d, 'r:B', 'b:GND')).toEqual({ allowed: true, verdicts: [] })
  })
  test('an LED straight from a pin to ground wants a resistor; either side of it will do', () => {
    const bare = diagram({ b: 'test-board', led: 'led' }, [
      ['b:IO1', 'led:A'],
      ['led:K', 'b:GND'],
    ])
    const finding = checkDiagram(bare, CATALOGUE, RULES).find((v) => v.code === 'NO-SERIES-RESISTOR')
    expect(finding.level).toBe('warning')
    expect(finding.message).toMatch(/^led is wired straight from b IO1 to ground/)
    const before = diagram({ b: 'test-board', led: 'led', r: 'resistor' }, [
      ['b:IO1', 'r:A'],
      ['r:B', 'led:A'],
      ['led:K', 'b:GND'],
    ])
    expect(found(before)).not.toContain('NO-SERIES-RESISTOR')
    const after = diagram({ b: 'test-board', led: 'led', r: 'resistor' }, [
      ['b:IO1', 'led:A'],
      ['led:K', 'r:A'],
      ['r:B', 'b:GND'],
    ])
    expect(found(after)).not.toContain('NO-SERIES-RESISTOR')
  })
  test('an LED the wrong way round is reported; a capacitor only when it is polarised', () => {
    const led = diagram({ b: 'test-board', led: 'led', r: 'resistor' }, [
      ['b:3V3', 'led:K'],
      ['led:A', 'b:GND'],
    ])
    expect(found(led)).toContain('REVERSED-POLARITY')
    const behindResistor = diagram({ b: 'test-board', led: 'led', r: 'resistor' }, [
      ['b:IO1', 'r:A'],
      ['r:B', 'led:K'],
      ['led:A', 'b:GND'],
    ])
    expect(found(behindResistor)).toContain('REVERSED-POLARITY')
    const rightWay = diagram({ b: 'test-board', led: 'led', r: 'resistor' }, [
      ['b:IO1', 'r:A'],
      ['r:B', 'led:A'],
      ['led:K', 'b:GND'],
    ])
    expect(found(rightWay)).not.toContain('REVERSED-POLARITY')
    const cap = diagram({ b: 'test-board', c: 'capacitor' }, [
      ['b:3V3', 'c:N'],
      ['c:P', 'b:GND'],
    ])
    expect(found(cap)).not.toContain('REVERSED-POLARITY')
    cap.parts[1].config = { polarised: true }
    expect(found(cap)).toContain('REVERSED-POLARITY')
    cap.wires = [
      { id: 'w1', from: 'b:3V3', to: 'c:P' },
      { id: 'w2', from: 'c:N', to: 'b:GND' },
    ]
    expect(found(cap)).toEqual([])
  })
  test('resistors from SDA and SCL to a supply are the pull-ups of an I2C bus', () => {
    const NO_PULLUPS = part(`
part: 1
id: bare-i2c
name: Bare sensor
kind: module
headers: [{ id: h, side: left, pins: [VCC, GND, SDA, SCL] }]
pins:
  VCC: { type: power-in, needs: [3.0, 3.6] }
  GND: { type: ground }
  SDA: { type: open-drain, role: i2c.sda }
  SCL: { type: open-drain, role: i2c.scl }
`)
    const catalogue = { ...CATALOGUE, 'bare-i2c': NO_PULLUPS }
    const wires = [
      ['b:3V3', 's:VCC'],
      ['b:GND', 's:GND'],
      ['b:IO1', 's:SDA'],
      ['b:IO2', 's:SCL'],
    ]
    const bare = diagram({ b: 'test-board', s: 'bare-i2c' }, wires)
    expect(checkDiagram(bare, catalogue, RULES).map((v) => v.code)).toContain('I2C-PULLUP')
    const pulled = diagram({ b: 'test-board', s: 'bare-i2c', r1: 'resistor', r2: 'resistor' }, [
      ...wires,
      ['b:IO1', 'r1:A'],
      ['r1:B', 'b:3V3'],
      ['b:IO2', 'r2:A'],
      ['r2:B', 'b:3V3'],
    ])
    expect(checkDiagram(pulled, catalogue, RULES).map((v) => v.code)).not.toContain('I2C-PULLUP')
  })
  test('a line pulled up to 5 V is told when a pin on it tolerates less', () => {
    const pull = (d) => checkDiagram(d, CATALOGUE, RULES).filter((v) => v.code === 'PULLUP-VOLTAGE')
    const sensor = (supply) =>
      diagram({ b: 'test-board', t: 'ds18b20' }, [
        [`b:${supply}`, 't:VCC'],
        ['b:GND', 't:GND'],
        ['b:IO1', 't:DQ'],
      ])
    // The module carries the pull-up, so the line rests at the module's supply.
    const found = pull(sensor('5V'))
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ level: 'warning', pins: ['t:DQ', 'b:IO1'] })
    expect(found[0].message).toBe(
      't pulls this wire up to 5 V, but b IO1 only tolerates 3.6 V. Feed t from a supply of 3.6 V or less.',
    )
    expect(pull(sensor('3V3'))).toEqual([])
    // A resistor from the line to a supply does the same; from 3.3 V it is fine.
    const resistor = (supply) =>
      diagram({ b: 'test-board', r: 'resistor' }, [
        ['b:IO2', 'r:A'],
        ['r:B', `b:${supply}`],
      ])
    expect(pull(resistor('5V')).map((v) => v.pins)).toEqual([['r:A', 'b:IO2']])
    expect(pull(resistor('3V3'))).toEqual([])
    // With a second resistor to ground the two divide the voltage: nothing is said.
    const divider = resistor('5V')
    divider.parts.push({ id: 'r2', part: 'resistor', name: 'r2', x: 30, y: 0 })
    divider.wires.push({ id: 'd1', from: 'b:IO2', to: 'r2:A' }, { id: 'd2', from: 'r2:B', to: 'b:GND' })
    expect(pull(divider)).toEqual([])
    // A rule set may switch the check off.
    const off = mergeRuleSets([RULES, assertRules({ rules: 1, id: 'quiet', checks: { 'pullup-voltage': 'off' } })])
    expect(checkDiagram(sensor('5V'), CATALOGUE, off).map((v) => v.code)).not.toContain('PULLUP-VOLTAGE')
  })
  test("a module whose outputs follow its supply raises them to that supply's voltage", () => {
    const LEVEL = part(`
part: 1
id: level-module
name: Level module
kind: module
onboard: [supply-level]
headers:
  - { id: J1, side: left, pins: [VCC, GND, AO, DO, OUT3] }
pins:
  VCC: { type: power-in, needs: [3.3, 5.5] }
  GND: { type: ground }
  AO: { type: out, role: analog.out }
  DO: { type: open-drain, role: digital.out }
  OUT3: { type: out, role: digital.out, volts: 3.3 }
`)
    const catalogue = { ...CATALOGUE, [LEVEL.id]: LEVEL }
    const pull = (d) => checkDiagram(d, catalogue, RULES).filter((v) => v.code === 'PULLUP-VOLTAGE')
    const module = (supply, pin) =>
      diagram({ b: 'test-board', m: 'level-module' }, [
        [`b:${supply}`, 'm:VCC'],
        ['b:GND', 'm:GND'],
        [`m:${pin}`, 'b:IO1'],
      ])
    // An analog output taken across the supply reaches 5 V when the module is fed 5 V.
    const found = pull(module('5V', 'AO'))
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ level: 'warning', pins: ['m:AO', 'b:IO1'] })
    expect(found[0].message).toBe(
      'm pulls this wire up to 5 V, but b IO1 only tolerates 3.6 V. Feed m from a supply of 3.6 V or less.',
    )
    expect(pull(module('3V3', 'AO'))).toEqual([])
    // An open-drain pin is not an output that follows the supply, and an output that states its level keeps it.
    expect(pull(module('5V', 'DO'))).toEqual([])
    expect(pull(module('5V', 'OUT3'))).toEqual([])
    // A divider on the line brings it down: nothing is said.
    const divided = module('5V', 'AO')
    divided.parts.push({ id: 'r2', part: 'resistor', name: 'r2', x: 30, y: 0 })
    divided.wires.push({ id: 'd1', from: 'b:IO1', to: 'r2:A' }, { id: 'd2', from: 'r2:B', to: 'b:GND' })
    expect(pull(divided)).toEqual([])
  })
  test('a supply set to 12 V is refused on a 3.3 V pin; a junction joins what is wired to it', () => {
    const d = diagram({ b: 'test-board', psu: 'power-supply', j: 'junction', s: 'servo' }, [['psu:V+', 'j:J']])
    d.parts[1].config = { voltage: 12 }
    const hot = connect(d, 'j:J', 'b:IO1')
    expect(hot.allowed).toBe(false)
    expect(hot.verdicts[0].code).toBe('OVER-VOLTAGE')
    d.parts[1].config = { voltage: 5 }
    expect(connect(d, 'j:J', 's:V+').allowed).toBe(true)
  })
  test('a breadboard column half is one wire; the groove separates the halves', () => {
    const d = diagram({ b: 'test-board', bb: 'breadboard' }, [['b:3V3', 'bb:a3']])
    expect(connect(d, 'bb:e3', 'b:GND').allowed).toBe(false)
    expect(connect(d, 'bb:f3', 'b:GND').allowed).toBe(true)
    expect(connect(d, 'bb:a4', 'b:GND').allowed).toBe(true)
    const layout = layoutPart(CATALOGUE.breadboard)
    expect(layout.pins.a1).toMatchObject({ x: 1, y: 1, ny: -1, labelled: false })
    expect(layout.pins.j17).toMatchObject({ x: 17, y: 11, ny: 1 })
    expect(layoutPart(CATALOGUE.junction).pins.J).toMatchObject({ x: 0.5, y: 0.5, nx: 0, ny: 0 })
  })
})

describe('what a pad is used for', () => {
  test('a part pin by its role, a board pin by what it is wired to', () => {
    const rules = bundledRules()
    expect(signalName('i2c.sda', 'board', rules)).toBe('SDA')
    expect(signalName('uart.rx', 'part', rules)).toBe('RX')
    expect(signalName('uart.rx', 'board', rules)).toBe('TX')
    expect(signalName('pwm.in', 'board', rules)).toBe('PWM')
    expect(signalName('digital.in', 'board', rules)).toBe('OUT')
    expect(signalName('analog.out', 'board', rules)).toBe('ADC')
    const diagram = {
      version: 1,
      parts: [
        { id: 'board', part: 'test-board', name: 'Board', x: 0, y: 0 },
        { id: 'uart', part: 'uart-module', name: 'UART', x: 9, y: 0 },
      ],
      wires: [{ id: 'w1', from: 'board:IO1', to: 'uart:RX' }],
    }
    const functions = pinFunctions(diagram, { 'test-board': BOARD, 'uart-module': UART }, rules)
    expect(functions['board:IO1']).toBe('TX')
    expect(functions['uart:RX']).toBe('RX')
    expect(functions['board:IO2']).toBeUndefined()
  })
})

describe('parameters', () => {
  const SUPPLY = part(`
part: 1
id: supply
name: Supply
kind: module
params:
  voltage: { type: number, label: Voltage, default: 5, min: 0, max: 24, units: { V: 1 }, presets: [3.3, 5] }
  polarised: { type: boolean, label: Polarised, default: false }
  colour: { type: choice, label: Colour, default: red, options: [red, green] }
headers: [{ id: h, side: right, pins: [OUT, GND] }]
pins:
  OUT: { type: power-out, volts: $voltage }
  GND: { type: ground }
`)
  test('a pin fact that names a parameter takes its default', () => {
    expect(SUPPLY.pins.OUT).toMatchObject({ volts: 5, from: { volts: 'voltage' } })
    expect(SUPPLY.params.voltage).toEqual({
      id: 'voltage',
      type: 'number',
      label: 'Voltage',
      default: 5,
      min: 0,
      max: 24,
      units: { V: 1 },
      presets: [3.3, 5],
    })
  })
  test('a placed part is checked with its own values', () => {
    expect(resolvePart(SUPPLY, { voltage: 3.3 }).pins.OUT.volts).toBe(3.3)
    expect(resolvePart(SUPPLY, { voltage: 99 }).pins.OUT.volts).toBe(24)
    expect(resolvePart(SUPPLY, { voltage: 'high' })).toBe(SUPPLY)
    expect(resolvePart(SUPPLY)).toBe(SUPPLY)
    const diagram = (voltage) => ({
      version: 1,
      parts: [
        { id: 'psu', part: 'supply', name: 'Supply', x: 0, y: 0, config: { voltage } },
        { id: 'uart', part: 'uart-module', name: 'UART', x: 9, y: 0 },
      ],
      wires: [],
    })
    const catalogue = { supply: SUPPLY, 'uart-module': UART }
    const wire = { from: 'psu:OUT', to: 'uart:VCC' }
    expect(checkConnection(diagram(5), catalogue, bundledRules(), wire).allowed).toBe(true)
    const hot = checkConnection(diagram(12), catalogue, bundledRules(), wire)
    expect(hot.allowed).toBe(false)
    expect(hot.verdicts[0].code).toBe('OVER-VOLTAGE')
  })
  test('values read in the unit that suits them', () => {
    const ohms = { id: 'r', type: 'number', label: 'R', default: 220, units: { Ω: 1, kΩ: 1000, MΩ: 1000000 } }
    expect(formatParam(ohms, 220)).toBe('220 Ω')
    expect(formatParam(ohms, 4700)).toBe('4.7 kΩ')
    expect(formatParam(ohms, 2200000)).toBe('2.2 MΩ')
    expect(bestUnit(0.5, ohms.units)).toEqual({ unit: 'Ω', value: 0.5 })
    expect(paramValue(SUPPLY.params.colour, { colour: 'blue' })).toBe('red')
    expect(paramValue(SUPPLY.params.polarised, { polarised: true })).toBe(true)
  })
  test('a fact that names no number parameter is an error', () => {
    const result = validatePart(
      parseYaml(
        'part: 1\nid: x\nname: X\nkind: module\nheaders: [{ id: h, side: left, pins: [A] }]\n' +
          'pins: { A: { type: power-out, volts: $nothing } }',
        't',
      ),
    )
    expect(result.errors.map((e) => e.message).join('\n')).toMatch(/"\$nothing" names no number in params/)
  })
})

describe('nets', () => {
  test('wires and pins joined inside a part make one net', () => {
    const d = diagram({ b: 'test-board', rails: 'breadboard-rails' }, [['b:GND', 'rails:N1']])
    const nets = buildNets(d, CATALOGUE)
    const net = nets.netOf.get('rails:N6')
    expect(net.pins).toContain('b:GND2')
    expect(net.pins).toContain('b:GND')
    expect(nets.netOf.get('rails:P1').pins).toHaveLength(6)
  })
})

describe('checkConnection', () => {
  const board = diagram({ b: 'test-board', servo: 'servo' })

  test('a supply to ground is refused with the reason', () => {
    const result = connect(board, 'b:3V3', 'servo:GND')
    expect(result.allowed).toBe(false)
    expect(result.verdicts[0]).toMatchObject({ code: 'SHORT-CIRCUIT', level: 'refuse' })
    expect(result.verdicts[0].message).toBe(
      'b 3V3 is a power supply and servo GND is ground. Joining them is a short circuit.',
    )
  })
  test('a short through a breadboard rail is still a short', () => {
    const d = diagram({ b: 'test-board', rails: 'breadboard-rails' }, [['b:GND', 'rails:N1']])
    const result = connect(d, 'rails:N6', 'b:5V')
    expect(result.allowed).toBe(false)
    expect(codes(result.verdicts)).toContain('SHORT-CIRCUIT')
  })
  test('the short is the reason given, before what follows from it', () => {
    const d = diagram({ b: 'test-board', rails: 'breadboard-rails', s: 'servo' }, [
      ['b:5V', 'rails:P1'],
      ['rails:P2', 's:V+'],
      ['b:GND', 'rails:N1'],
      ['rails:N2', 's:GND'],
    ])
    const result = connect(d, 'rails:P6', 'rails:N6')
    expect(result.allowed).toBe(false)
    expect(result.verdicts[0].code).toBe('SHORT-CIRCUIT')
    expect(codes(result.verdicts)).toContain('POWER-PIN-TO-GROUND')
  })
  test('two supplies are not joined', () => {
    expect(codes(connect(board, 'b:3V3', 'b:5V').verdicts)).toContain('SUPPLY-CLASH')
  })
  test('TX to TX is refused with the hint, TX to RX is fine', () => {
    const d = diagram({ u1: 'uart-module', u2: 'uart-module' })
    const clash = connect(d, 'u1:TX', 'u2:TX')
    expect(clash.allowed).toBe(false)
    expect(clash.verdicts[0].code).toBe('SIGNAL-CLASH')
    expect(clash.verdicts[0].message).toMatch(/both uart\.tx.*TX goes to the other part's RX\./)
    expect(connect(d, 'u1:TX', 'u2:RX')).toEqual({ allowed: true, verdicts: [] })
  })
  test('SDA and SCL do not share a wire, two SDA pins do', () => {
    const d = diagram({ b: 'test-board', s1: 'bmp280-aht20', s2: 'bmp280-aht20' }, [['b:IO1', 's1:SDA']])
    expect(connect(d, 'b:IO1', 's2:SDA').allowed).toBe(true)
    const mixed = connect(d, 'b:IO1', 's2:SCL')
    expect(mixed.allowed).toBe(false)
    expect(mixed.verdicts[0].message).toMatch(/SDA goes to SDA/)
  })
  test('five volts on a pin that tolerates 3.6 V is refused, whichever way the wire is drawn', () => {
    const d = diagram({ b: 'test-board', s: 'sensor5' })
    for (const [from, to] of [
      ['s:OUT', 'b:IO1'],
      ['b:IO1', 's:OUT'],
    ]) {
      const result = connect(d, from, to)
      expect(result.allowed).toBe(false)
      expect(result.verdicts[0].code).toBe('OVER-VOLTAGE')
      expect(result.verdicts[0].message).toBe('s OUT puts 5 V on this wire, but b IO1 only tolerates 3.6 V.')
    }
    expect(connect(diagram({ b: 'test-board', s: 'bmp280-aht20' }), 'b:5V', 's:VCC').verdicts[0].code).toBe(
      'OVER-VOLTAGE',
    )
  })
  test('a servo on 3.3 V is allowed with a warning', () => {
    const result = connect(board, 'b:3V3', 'servo:V+')
    expect(result.allowed).toBe(true)
    expect(result.verdicts).toHaveLength(1)
    expect(result.verdicts[0]).toMatchObject({ code: 'UNDER-VOLTAGE', level: 'warning' })
  })
  test('a signal needs a board pin that can carry it', () => {
    const d = diagram({ b: 'test-board', s: 'sensor5', servo: 'servo' })
    expect(connect(d, 'servo:SIG', 'b:IO1').allowed).toBe(true)
    const noPwm = connect(d, 'servo:SIG', 'b:IN5')
    expect(noPwm.allowed).toBe(false)
    expect(noPwm.verdicts[0].message).toBe('b IN5 cannot do pwm, which servo SIG needs. Pick a pin that can.')
    const led = connect(diagram({ b: 'test-board', led: 'led-module' }), 'led:SIG', 'b:IN5')
    expect(codes(led.verdicts)).toEqual(['INPUT-ONLY-PIN'])
  })
  test('a pad that must stay unconnected, a boot pin and a pin wired to a supply', () => {
    expect(connect(board, 'servo:SIG', 'b:6').verdicts[0].message).toBe(
      'b 6 must stay unconnected. It is wired to the flash chip.',
    )
    const boot = connect(board, 'servo:SIG', 'b:IO3')
    expect(boot.allowed).toBe(true)
    expect(boot.verdicts[0]).toMatchObject({ code: 'BOOT-PIN', level: 'warning' })
    expect(boot.verdicts[0].message).toMatch(/Held low at reset/)
    expect(connect(board, 'b:IO2', 'b:GND')).toMatchObject({ allowed: true, verdicts: [{ code: 'PIN-ON-GROUND' }] })
  })
  test('only what the new wire adds is reported', () => {
    const d = diagram({ b: 'test-board', servo: 'servo' }, [['servo:SIG', 'b:IO3']])
    expect(connect(d, 'b:GND', 'servo:GND')).toEqual({ allowed: true, verdicts: [] })
    expect(connect(d, 'servo:SIG', 'b:IO3').verdicts[0].code).toBe('ALREADY-JOINED')
    expect(connect(d, 'servo:SIG', 'nobody:X').verdicts[0].code).toBe('UNKNOWN-PIN')
  })
  test('targets while dragging: a valid pin, a pin with a remark, a refused pin', () => {
    const targets = connectionTargets(board, CATALOGUE, RULES, 'b:3V3')
    expect(targets['servo:GND']).toBe('refuse')
    expect(targets['servo:V+']).toBe('warning')
    expect(targets['b:IN5']).toBe('ok')
    expect(targets['b:3V3']).toBeUndefined()
  })
})

describe('checkDiagram', () => {
  test('a part that is placed but not wired', () => {
    const verdicts = checkDiagram(diagram({ b: 'test-board', servo: 'servo' }), CATALOGUE, RULES)
    expect(verdicts).toMatchObject([{ code: 'NOT-WIRED', level: 'warning', parts: ['servo'] }])
  })
  test('a part needs power, ground and its signal', () => {
    const d = diagram({ b: 'test-board', servo: 'servo' }, [['servo:SIG', 'b:IO1']])
    expect(codes(checkDiagram(d, CATALOGUE, RULES))).toEqual(['NO-GROUND', 'UNPOWERED-PART'])
    const wired = diagram({ b: 'test-board', servo: 'servo' }, [
      ['servo:SIG', 'b:IO1'],
      ['servo:GND', 'b:GND2'],
      ['servo:V+', 'b:5V'],
    ])
    expect(checkDiagram(wired, CATALOGUE, RULES)).toEqual([])
    const noSignal = diagram({ b: 'test-board', servo: 'servo' }, [
      ['servo:GND', 'b:GND'],
      ['servo:V+', 'b:5V'],
    ])
    expect(checkDiagram(noSignal, CATALOGUE, RULES)).toMatchObject([
      { code: 'MUST-CONNECT', level: 'error', message: 'servo SIG is not connected.' },
    ])
  })
  test('two parts at one I2C address, until one address is changed', () => {
    const wires = [
      ['s1:SDA', 'b:IO1'],
      ['s2:SDA', 'b:IO1'],
      ['s1:SCL', 'b:IO2'],
      ['s2:SCL', 'b:IO2'],
      ['s1:VCC', 'b:3V3'],
      ['s2:VCC', 'b:3V3'],
      ['s1:GND', 'b:GND'],
      ['s2:GND', 'b:GND'],
    ]
    const d = diagram({ b: 'test-board', s1: 'bmp280-aht20', s2: 'bmp280-aht20' }, wires)
    const clash = checkDiagram(d, CATALOGUE, RULES)
    expect(codes(clash)).toEqual(['I2C-ADDRESS-CLASH'])
    expect(clash[0].message).toMatch(/s1 and s2 both use address 0x76/)
    // The AHT20 half of the module has one fixed address, so a second module clashes whatever the BMP280 is set to.
    d.parts[2].config = { address: 0x77 }
    expect(checkDiagram(d, CATALOGUE, RULES)[0].message).toMatch(/address 0x38/)
  })
  test('a rail asked for more than it supplies', () => {
    const d = diagram({ b: 'test-board', s: 'sensor5' }, [
      ['s:VCC', 'b:3V3'],
      ['s:GND', 'b:GND'],
    ])
    const verdicts = checkDiagram(d, CATALOGUE, RULES)
    expect(codes(verdicts)).toContain('RAIL-CURRENT')
    expect(verdicts.find((v) => v.code === 'RAIL-CURRENT').message).toMatch(/600 mA.*500 mA/)
  })
  test('a part the catalogue no longer has keeps its place and is reported', () => {
    const d = diagram({ b: 'test-board', old: 'gone-part' }, [['old:A', 'b:IO1']])
    expect(codes(checkDiagram(d, CATALOGUE, RULES))).toEqual(['MISSING-PART', 'DANGLING-WIRE'])
  })
  test('a diagram edited by hand into a short is found', () => {
    const d = diagram({ b: 'test-board' }, [['b:5V', 'b:GND']])
    expect(checkDiagram(d, CATALOGUE, RULES)[0]).toMatchObject({ code: 'SHORT-CIRCUIT', level: 'refuse' })
  })
})

describe('findings for translation', () => {
  const sentences = new Set(findingSentences(RULES))
  const found = [
    ...connect(diagram({ b: 'test-board', servo: 'servo' }), 'b:3V3', 'servo:GND').verdicts,
    ...connect(diagram({ u1: 'uart-module', u2: 'uart-module' }), 'u1:TX', 'u2:TX').verdicts,
    ...connect(diagram({ b: 'test-board' }), 'b:3V3', 'b:3V3').verdicts,
    ...checkDiagram(
      diagram({ b: 'test-board', servo: 'servo', led: 'led', gone: 'no-such-part' }, [
        ['b:5V', 'led:A'],
        ['led:K', 'b:GND'],
        ['b:IO4', 'servo:SIG'],
      ]),
      CATALOGUE,
      RULES,
    ),
  ]

  test('a finding keeps the sentence it was made from and the values that fill it', () => {
    expect(found.length).toBeGreaterThan(4)
    for (const verdict of found) {
      expect(sentences.has(verdict.template), verdict.template).toBe(true)
      expect(fillTemplate(verdict.template, verdict.values)).toBe(verdict.message)
    }
  })
  test('a hint is a sentence of its own, so it can be translated too', () => {
    const clash = found.find((verdict) => verdict.code === 'SIGNAL-CLASH')
    expect(clash.template).toContain('{hint}')
    expect(sentences.has(clash.values.hint)).toBe(true)
  })
  test('a placeholder without a value stays as written', () => {
    expect(fillTemplate('{a} needs {cap}. {hint}', { a: 'Servo 1 SIG', hint: '' })).toBe('Servo 1 SIG needs {cap}.')
  })
})

describe('rule sets', () => {
  const lax = assertRules({
    rules: 1,
    id: 'lax',
    matrix: [
      { a: 'power-out', b: 'ground', level: 'info', code: 'FINE', message: 'fine' },
      { a: 'out', b: 'out', level: 'warning', code: 'TWO-DRIVERS', message: '{a} and {b}' },
    ],
    checks: { voltage: 'off', 'signal-clash': 'off', 'unpowered-part': 'off' },
  })
  const rules = mergeRuleSets([RULES, lax])

  test('a later set changes levels and switches checks off', () => {
    const d = diagram({ u1: 'uart-module', u2: 'uart-module' })
    expect(checkConnection(d, CATALOGUE, rules, { from: 'u1:TX', to: 'u2:TX' })).toMatchObject({
      allowed: true,
      verdicts: [{ code: 'TWO-DRIVERS', level: 'warning' }],
    })
  })
  test('the built-in protections cannot be lowered or switched off', () => {
    const d = diagram({ b: 'test-board', s: 'sensor5' })
    expect(checkConnection(d, CATALOGUE, rules, { from: 'b:3V3', to: 'b:GND' }).verdicts[0]).toMatchObject({
      code: 'SHORT-CIRCUIT',
      level: 'refuse',
    })
    expect(checkConnection(d, CATALOGUE, rules, { from: 's:OUT', to: 'b:IO1' }).allowed).toBe(false)
  })
  test('unknown checks and levels are errors', () => {
    const result = validateRules({ rules: 1, id: 'x', checks: { voltage: 'maybe', gravity: 'refuse' } })
    expect(result.errors.map((e) => e.path)).toEqual(['rules.checks.voltage', 'rules.checks.gravity'])
  })
})

describe('bindings', () => {
  test('module pins land on board pins, buses and packs follow', () => {
    const d = diagram({ b: 'test-board', servo: 'servo', s1: 'bmp280-aht20', s2: 'bmp280-aht20', u: 'uart-module' }, [
      ['servo:SIG', 'b:IO4'],
      ['s1:SDA', 'b:IO1'],
      ['s1:SCL', 'b:IO2'],
      ['s2:SDA', 's1:SDA'],
      ['s2:SCL', 's1:SCL'],
      ['u:TX', 'b:IO3'],
    ])
    const bindings = resolveBindings(d, CATALOGUE)
    expect(bindings.board).toBe('b')
    expect(bindings.pins.find((p) => p.instance === 'servo')).toEqual({
      instance: 'servo',
      pin: 'SIG',
      role: 'pwm.in',
      boardPin: { instance: 'b', pin: 'IO4', label: 'IO4', gpio: 4, firmwareId: 14 },
    })
    expect(bindings.pins.find((p) => p.instance === 'u' && p.pin === 'RX').boardPin).toBeNull()
    expect(bindings.buses).toEqual([{ protocol: 'i2c', pins: { sda: 'IO1', scl: 'IO2' }, parts: ['s1', 's2'] }])
    expect(bindings.packs).toEqual(['c3-header-servo', 'c3-header-bmp280-aht20'])
  })
})

describe('diagram files', () => {
  test('a saved diagram is checked for shape, not for parts', () => {
    const d = diagram({ b: 'anything' }, [['b:X', 'b:Y']])
    expect(validateDiagram(d).ok).toBe(true)
    const bad = validateDiagram({
      version: 1,
      parts: [{ id: 'a b', part: 'x', name: 'A', x: 0, y: 0, rotation: 45 }],
      wires: [{ id: 'w', from: 'a', to: 'b:c' }],
    })
    expect(bad.errors.map((e) => e.path)).toEqual(['wiring.parts[0].id', 'wiring.wires[0].from'])
  })
})
