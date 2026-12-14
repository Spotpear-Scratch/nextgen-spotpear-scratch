/**
 * The wiring model (docs/design-wiring.md): the restricted YAML, the part / rule-set / diagram validators, pin
 * geometry, nets, the electrical checker and the bindings the Code tab reads.
 */
import { describe, expect, test } from 'vitest'
import {
  assertPart,
  assertRules,
  buildNets,
  bundledRules,
  checkConnection,
  checkDiagram,
  connectionTargets,
  layoutPart,
  loadBundledParts,
  mergeRuleSets,
  parseYaml,
  resolveBindings,
  rotateLayout,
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
    expect(layout.pins['3V3']).toEqual({ x: 0, y: 1, side: 'left' })
    expect(layout.pins.GND2).toEqual({ x: 0, y: 4, side: 'left' })
    expect(layout.pins.IO1).toEqual({ x: layout.width, y: 1, side: 'right' })
  })
  test('a quarter turn clockwise moves the left side to the top', () => {
    const layout = layoutPart(BOARD)
    const turned = rotateLayout(layout, 90)
    expect([turned.width, turned.height]).toEqual([layout.height, layout.width])
    expect(turned.pins['3V3']).toEqual({ x: layout.height - 1, y: 0, side: 'top' })
    expect(rotateLayout(layout, 360)).toEqual(layout)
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
    const led = connect(diagram({ b: 'test-board', led: 'led' }), 'led:SIG', 'b:IN5')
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
