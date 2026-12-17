/**
 * A part plugged into another part's socket (docs/design-kits.md decision 6): the diagram's `plugs`, the nets they
 * make, where the plugged part is drawn, and what a change of board does with them. The case is the BBC micro:bit
 * in Siyeenove's Pybit robot car.
 */
import { readFileSync } from 'node:fs'
import Ajv2020 from 'ajv/dist/2020'
import { describe, expect, test } from 'vitest'
import {
  buildNets,
  bundledPartsFor,
  bundledRules,
  checkConnection,
  checkDiagram,
  fitBoardWires,
  getBundledBoard,
  placedLayout,
  placePlugged,
  plugHost,
  validateDiagram,
  withVariant,
} from '../src/index.ts'
import { clone } from './helpers.js'

const microbit = getBundledBoard('bbc-microbit')
const catalogueOf = (version) => bundledPartsFor(withVariant(microbit.manifest, version), version)
const rules = bundledRules()

const PLUG = { part: 'board', header: 'edge', into: { part: 'pybit-1', header: 'socket' } }
/**
 * A micro:bit in a Pybit, and whatever else is given.
 * @param {object} [more] - properties laid over the diagram
 * @returns {object} the diagram
 */
const car = (more = {}) => ({
  version: 1,
  parts: [
    { id: 'board', part: 'bbc-microbit', name: 'BBC micro:bit', x: 0, y: 0 },
    { id: 'pybit-1', part: 'siyeenove-pybit', name: 'Pybit 1', x: 10, y: 5 },
  ],
  wires: [],
  plugs: [PLUG],
  ...more,
})

const schema = JSON.parse(readFileSync(new URL('../schema/wiring-diagram.schema.json', import.meta.url), 'utf8'))
const bySchema = new Ajv2020({ strict: true, allErrors: true }).compile(schema)

describe('plugs in a saved diagram', () => {
  test('are read as written and accepted by the schema', () => {
    const result = validateDiagram(car())
    expect(result.ok).toBe(true)
    expect(result.value.plugs).toEqual([PLUG])
    expect(bySchema(car())).toBe(true)
    // a diagram without plugs carries none
    expect(validateDiagram({ ...car(), plugs: [] }).value.plugs).toBeUndefined()
  })

  test('a plug that is malformed is refused by both the validator and the schema', () => {
    const changes = {
      'plugs as an object': (d) => (d.plugs = PLUG),
      'a plug without a header': (d) => delete d.plugs[0].header,
      'a plug without a socket': (d) => delete d.plugs[0].into,
      'a socket without a header': (d) => delete d.plugs[0].into.header,
      'a part id with a colon': (d) => (d.plugs[0].part = 'board:edge'),
      'a header id with a space': (d) => (d.plugs[0].into.header = 'the socket'),
      'an unknown property': (d) => (d.plugs[0].pins = 21),
      'an unknown property of the socket': (d) => (d.plugs[0].into.pins = 21),
    }
    for (const [what, change] of Object.entries(changes)) {
      const doc = clone(car())
      change(doc)
      expect({ what, validator: validateDiagram(doc).ok, schema: bySchema(doc) }).toEqual({
        what,
        validator: false,
        schema: false,
      })
    }
  })

  test('what a schema cannot say, the validator refuses: one socket per part, one part per socket, no loop', () => {
    const errors = (plugs) => (validateDiagram(car({ plugs })).errors ?? []).map((e) => `${e.path}: ${e.message}`)
    expect(errors([{ ...PLUG, into: { part: 'board', header: 'socket' } }])).toEqual([
      'wiring.plugs[0].into.part: a part cannot plug into itself',
    ])
    expect(errors([PLUG, { ...PLUG, into: { part: 'other', header: 'socket' } }])).toEqual([
      'wiring.plugs[1].part: "board" is plugged in twice',
    ])
    expect(errors([PLUG, { ...PLUG, part: 'other' }])).toEqual([
      'wiring.plugs[1].into: the socket "pybit-1:socket" already takes a part',
    ])
    expect(errors([PLUG, { part: 'pybit-1', header: 'socket', into: { part: 'board', header: 'edge' } }])).toEqual([
      'wiring.plugs: "board" ends up plugged into itself',
      'wiring.plugs: "pybit-1" ends up plugged into itself',
    ])
  })

  test('the schema describes every property of a plug', () => {
    const plug = schema.properties.plugs.items
    expect(Object.keys(plug.properties).sort()).toEqual(['header', 'into', 'part'])
    expect(Object.keys(plug.properties.into.properties).sort()).toEqual(['header', 'part'])
    for (const property of [plug.properties, plug.properties.into.properties].flatMap(Object.values)) {
      expect(property.description).toBeTruthy()
    }
  })
})

describe('the nets of a plugged-in board', () => {
  test('join the socket to the edge pin for pin, but not the contacts the car leaves unconnected', () => {
    const nets = buildNets(car(), catalogueOf('v2'))
    const net = (ref) => nets.netOf.get(ref).pins
    expect(net('board:P8')).toEqual(['board:P8', 'pybit-1:P8'])
    expect(net('board:P20')).toEqual(['board:P20', 'pybit-1:P20'])
    expect(net('board:3V')).toEqual(['board:3V', 'pybit-1:3V'])
    expect(net('board:GND')).toEqual(['board:GND', 'pybit-1:GND'])
    expect(net('board:P3')).toEqual(['board:P3'])
    expect(net('pybit-1:P11')).toEqual(['pybit-1:P11'])
    expect(nets.badPlugs).toEqual([])
  })

  test('the checks run as if wired: a V1 shares P9 with its display, a V2 does not', () => {
    const codes = (version) => checkDiagram(car(), catalogueOf(version), rules).map((v) => `${v.code} ${v.pins}`)
    const v1 = checkDiagram(car(), catalogueOf('v1'), rules)
    const shared = v1.filter((v) => v.code === 'BOARD-USES-PIN')
    expect(shared.map((v) => v.pins)).toEqual([['board:P9']])
    expect(shared[0].message).toContain('LED Col 7')
    expect(codes('v2').filter((c) => c.startsWith('BOARD-USES-PIN'))).toEqual([])
    // P12 is the sonar's echo on the car and a pin to take care with on the board; nothing else is said: the car
    // is powered and grounded, its I2C lines have pull-ups and no wire is missing
    expect(codes('v2')).toEqual(['CAUTION-PIN board:P12'])
  })

  test('the I2C address of the car counts on the bus', () => {
    const catalogue = catalogueOf('v2')
    const clash = {
      ...catalogue,
      'acme-sensor': { ...catalogue['bmp280-aht20'], id: 'acme-sensor', i2c: { addresses: [0x2a] } },
    }
    const diagram = car({
      parts: [...car().parts, { id: 's', part: 'acme-sensor', name: 'Sensor', x: 40, y: 0 }],
      wires: [
        { id: 'w1', from: 's:SDA', to: 'board:P20' },
        { id: 'w2', from: 's:SCL', to: 'board:P19' },
        { id: 'w3', from: 's:VCC', to: 'board:3V' },
        { id: 'w4', from: 's:GND', to: 'board:GND' },
      ],
    })
    const found = checkDiagram(diagram, clash, rules).filter((v) => v.code === 'I2C-ADDRESS-CLASH')
    expect(found.map((v) => v.values.address)).toEqual(['0x2A'])
  })

  test('a wire to a pad the car already joins is judged by the whole net', () => {
    const result = checkConnection(car(), catalogueOf('v2'), rules, { from: 'board:P8', to: 'pybit-1:P8' })
    expect(result.allowed).toBe(false)
    expect(result.verdicts[0].code).toBe('ALREADY-JOINED')
  })

  test('a plug that does not fit is reported and joins nothing', () => {
    const catalogue = catalogueOf('v2')
    const wrong = (plug) =>
      car({ parts: [...car().parts, { id: 's', part: 'servo', name: 'Servo 1', x: 40, y: 0 }], plugs: [plug] })
    for (const plug of [
      { ...PLUG, into: { part: 's', header: 'lead' } },
      { ...PLUG, header: 'nothing' },
      { ...PLUG, into: { part: 'gone', header: 'socket' } },
    ]) {
      const diagram = wrong(plug)
      expect(buildNets(diagram, catalogue).netOf.get('board:GND').pins).toEqual(['board:GND'])
      const found = checkDiagram(diagram, catalogue, rules).filter((v) => v.code === 'PLUG-MISMATCH')
      expect(found).toHaveLength(1)
      expect(found[0].level).toBe('error')
    }
    const [found] = checkDiagram(wrong({ ...PLUG, into: { part: 's', header: 'lead' } }), catalogue, rules).filter(
      (v) => v.code === 'PLUG-MISMATCH',
    )
    expect(found.message).toBe('BBC micro:bit does not fit into Servo 1: the connector and the socket do not match.')
  })
})

describe('where a plugged-in board is drawn', () => {
  const catalogue = catalogueOf('v2')
  /**
   * Where each pin of a header is on the sheet.
   * @param {object} diagram - the placed parts
   * @param {string} id - an instance
   * @param {string} header - one of its headers
   * @returns {number[][]} [x, y] per pin
   */
  const pads = (diagram, id, header) => {
    const instance = diagram.parts.find((p) => p.id === id)
    const part = catalogue[instance.part]
    const layout = placedLayout(part, instance)
    return part.headers
      .find((h) => h.id === header)
      .pins.map((pin) => [instance.x + layout.pins[pin].x, instance.y + layout.pins[pin].y])
  }

  test('lies in the socket, pad on pad, however the car is turned or flipped', () => {
    for (const rotation of [0, 90, 180, 270]) {
      for (const flip of [false, true]) {
        const diagram = car()
        diagram.parts[1] = { ...diagram.parts[1], rotation, ...(flip && { flip }) }
        const placed = placePlugged(diagram, catalogue)
        expect(pads(placed, 'board', 'edge'), `${rotation} ${flip}`).toEqual(pads(placed, 'pybit-1', 'socket'))
        expect(placed.parts[0].rotation ?? 0).toBe(rotation)
        expect(Boolean(placed.parts[0].flip)).toBe(flip)
      }
    }
    // the board lies over the car's body: the edge at the back, the board towards the front
    expect(placePlugged(car(), catalogue).parts[0]).toEqual({
      id: 'board',
      part: 'bbc-microbit',
      name: 'BBC micro:bit',
      x: 14,
      y: 13,
    })
  })

  test('follows the car, and a diagram already in place is returned as it is', () => {
    const placed = placePlugged(car(), catalogue)
    expect(placePlugged(placed, catalogue)).toBe(placed)
    const moved = clone(placed)
    moved.parts[1].x += 3
    expect(placePlugged(moved, catalogue).parts[0].x).toBe(placed.parts[0].x + 3)
    const plain = { ...car(), plugs: undefined }
    expect(placePlugged(plain, catalogue)).toBe(plain)
  })

  test('the part to move for a plugged part is the one it sits in', () => {
    expect(plugHost(car(), 'board')).toBe('pybit-1')
    expect(plugHost(car(), 'pybit-1')).toBe('pybit-1')
  })
})

describe('a change of board', () => {
  test('keeps a plug the new board fits and removes one it does not', () => {
    const catalogue = { ...catalogueOf('v2'), ...bundledPartsFor(getBundledBoard('spotpear-c3-minitv-144').manifest) }
    const away = fitBoardWires(car(), catalogue, rules, 'spotpear-c3-minitv-144').diagram
    expect(away.plugs).toBeUndefined()
    // a board with an edge like the micro:bit's stays in the socket
    const twin = { ...catalogue['bbc-microbit'], id: 'twin' }
    const kept = fitBoardWires(car(), { ...catalogue, twin }, rules, 'twin').diagram
    expect(kept.plugs).toEqual([PLUG])
  })

  test('a wire does not move to a pad the plug already takes', () => {
    const catalogue = { ...catalogueOf('v2') }
    const twin = { ...catalogue['bbc-microbit'], id: 'twin' }
    const diagram = car({
      parts: [...car().parts, { id: 'led', part: 'led-module', name: 'LED 1', x: 40, y: 0 }],
      // P13 is no pad of the twin, so the wire looks for another; the pads the car is plugged into are taken
      wires: [{ id: 'w1', from: 'led:SIG', to: 'board:P13' }],
    })
    twin.pins = { ...catalogue['bbc-microbit'].pins }
    delete twin.pins.P13
    twin.headers = [{ ...twin.headers[0], pins: twin.headers[0].pins.map((p) => (p === 'P13' ? 'X13' : p)) }]
    twin.pins.X13 = { ...catalogue['bbc-microbit'].pins.P13, id: 'X13', label: 'X13' }
    const fit = fitBoardWires(diagram, { ...catalogue, twin }, rules, 'twin')
    expect(fit.diagram.plugs).toEqual([PLUG])
    // every other free pad is one the board uses itself, so the wire has nowhere to go
    expect(fit.pads.has('P13')).toBe(false)
    expect(fit.unattached).toEqual([{ pin: 'led:SIG', was: 'P13', board: 'BBC micro:bit' }])
  })
})
