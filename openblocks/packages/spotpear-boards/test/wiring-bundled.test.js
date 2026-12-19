/**
 * The bundled wiring catalogue: every part.yaml and rule set loads, boards take their pin facts from their
 * manifest, and parts only use roles, tags and packs that exist.
 */
import { describe, expect, test } from 'vitest'
import {
  bundledRules,
  checkConnection,
  checkDiagram,
  codeWiring,
  layoutPart,
  loadBundledBoards,
  loadBundledPacks,
  loadBundledParts,
  loadBundledRuleSets,
} from '../src/index.ts'

const parts = loadBundledParts()
const rules = bundledRules()

describe('bundled parts', () => {
  test('the catalogue has the boards with pads and the first parts', () => {
    expect(Object.keys(parts).sort()).toEqual([
      'bbc-microbit',
      'bmp280-aht20',
      'breadboard',
      'breadboard-rails',
      'button-module',
      'buzzer',
      'capacitor',
      'ds18b20',
      'flame-sensor',
      'hc-05-bluetooth',
      'joystick-module',
      'junction',
      'led',
      'led-module',
      'lm35-tmp36',
      'mq-gas-sensor',
      'neopixel',
      'photoresistor',
      'pir-motion-sensor',
      'potentiometer',
      'power-supply',
      'push-button',
      'raindrop-sensor',
      'relay',
      'resistor',
      'servo',
      'siyeenove-pybit',
      'sound-sensor',
      'spotpear-c3-minitv-144',
      'spotpear-s3-lcd-128-box',
      'tcrt5000',
      'tilt-switch',
      'ttp223-touch',
      'water-level-sensor',
    ])
  })
  test('a board pin takes its GPIO, firmware id, capabilities and note from the manifest', () => {
    const c3 = parts['spotpear-c3-minitv-144']
    expect(c3.pins.IO7).toMatchObject({ gpio: 7, firmwareId: 5, volts: 3.3, tolerates: 3.6 })
    expect(c3.pins.IO1.caps).toContain('adc')
    expect(c3.pins.IO21.note).toMatch(/ROM bootloader/)
    expect(c3.pins['3V3']).toEqual({ id: '3V3', label: '3V3', type: 'power-out', volts: 3.3 })
  })
  test('the MiniTV is laid out as the board is: the IO row on top, the power pads below, four keys', () => {
    const c3 = parts['spotpear-c3-minitv-144']
    expect(c3.layoutVerified).toBe(true)
    const layout = layoutPart(c3)
    expect([layout.width, layout.height]).toEqual([18, 13])
    const top = ['IO1', 'IO6', 'IO7', 'IO20', 'IO21', 'GND']
    expect(top.map((id) => layout.pins[id].x)).toEqual([4, 6, 8, 10, 12, 14])
    for (const id of top) expect(layout.pins[id]).toMatchObject({ y: 1, side: 'top' })
    expect(layout.pins['3V3']).toMatchObject({ x: 6, y: 12, side: 'bottom' })
    expect(layout.pins['5V']).toMatchObject({ x: 12, y: 12, side: 'bottom' })
    expect(top.slice(0, 5).map((id) => c3.pins[id].silk)).toEqual(['1', '6', '7', '20', '21'])
    expect(c3.pins.IO6.label).toBe('IO6')
    expect(Object.keys(c3.controls)).toEqual(['K1', 'K2', 'RESET', 'BOOT'])
    expect(c3.controls.K1.gpio).toBe(8)
    expect(c3.controls.K2.gpio).toBe(10)
  })
  test('the S3 BOX is round, every pad inside its rim, and says its pad positions are not verified', () => {
    const box = parts['spotpear-s3-lcd-128-box']
    expect(box.layoutVerified).toBe(false)
    const layout = layoutPart(box)
    expect(layout.outline).toEqual({ shape: 'circle', cx: 8, cy: 8, r: 8 })
    for (const [id, pin] of Object.entries(layout.pins)) {
      expect(Math.hypot(pin.x - 8, pin.y - 8), id).toBeLessThanOrEqual(7.001)
    }
  })
  test('every board pin of a manifest is a pad of the board part', () => {
    for (const board of loadBundledBoards()) {
      const part = parts[board.id]
      if (!part) continue
      for (const pin of board.manifest.pins ?? [])
        expect(part.pins[pin.name], `${board.id} ${pin.name}`).toBeDefined()
    }
  })
  test('roles, tags and packs that parts name exist, and every part can be drawn', () => {
    const packs = loadBundledPacks().map((p) => p.id)
    for (const part of Object.values(parts)) {
      if (part.pack) expect(packs, part.id).toContain(part.pack)
      for (const pin of Object.values(part.pins)) {
        if (pin.role) expect(Object.keys(rules.signals), `${part.id} ${pin.id}`).toContain(pin.role)
        for (const tag of pin.tags ?? []) expect(Object.keys(rules.tags), `${part.id} ${pin.id}`).toContain(tag)
      }
      expect(Object.keys(layoutPart(part).pins).sort()).toEqual(Object.keys(part.pins).sort())
    }
  })
})

describe('bundled rules', () => {
  test('the electrical set is the default', () => {
    expect(Object.keys(loadBundledRuleSets())).toEqual(['electrical'])
    expect(rules.id).toBe('electrical')
  })
  test('on the MiniTV: 5 V into the sensor is refused, a servo signal on IO21 is allowed with a remark', () => {
    const d = {
      version: 1,
      parts: [
        { id: 'board', part: 'spotpear-c3-minitv-144', name: 'MiniTV', x: 0, y: 0 },
        { id: 'env', part: 'bmp280-aht20', name: 'Sensor', x: 10, y: 0 },
        { id: 'servo', part: 'servo', name: 'Servo', x: 10, y: 10 },
      ],
      wires: [],
    }
    const hot = checkConnection(d, parts, rules, { from: 'board:5V', to: 'env:VCC' })
    expect(hot.allowed).toBe(false)
    expect(hot.verdicts[0].message).toBe('MiniTV 5V puts 5 V on this wire, but Sensor VCC only tolerates 3.6 V.')
    const boot = checkConnection(d, parts, rules, { from: 'servo:SIG', to: 'board:IO21' })
    expect(boot.allowed).toBe(true)
    expect(boot.verdicts[0].code).toBe('CONSOLE-PIN')
    expect(checkConnection(d, parts, rules, { from: 'servo:V+', to: 'board:5V' })).toEqual({
      allowed: true,
      verdicts: [],
    })
  })
})

describe('parts the pin blocks drive', () => {
  // The part on the MiniTV (or another board), fed from `supply`, with `wires` besides power and ground.
  const onBoard = (partId, supply, wires, board = 'spotpear-c3-minitv-144', power = ['VCC', 'GND']) => ({
    version: 1,
    parts: [
      { id: 'board', part: board, name: 'Board', x: 0, y: 0 },
      { id: 'p', part: partId, name: 'Part', x: 30, y: 0 },
    ],
    wires: [...(supply ? [[`board:${supply}`, `p:${power[0]}`]] : []), ['board:GND', `p:${power[1]}`], ...wires].map(
      ([from, to], i) => ({ id: `w${i}`, from, to }),
    ),
  })
  const found = (d) => checkDiagram(d, parts, rules).map((v) => v.code)

  test('a 5 V module on 3.3 V may not work: relay, HC-SR501, MQ heater, LM35, HC-05', () => {
    const cases = [
      ['relay', [['p:IN', 'board:IO6']]],
      ['pir-motion-sensor', [['p:OUT', 'board:IO6']]],
      ['mq-gas-sensor', [['p:AO', 'board:IO1']]],
      ['lm35-tmp36', [['p:VOUT', 'board:IO1']], ['VS', 'GND']],
      [
        'hc-05-bluetooth',
        [
          ['p:TXD', 'board:IO6'],
          ['p:RXD', 'board:IO7'],
        ],
      ],
    ]
    for (const [id, wires, power] of cases) {
      expect(found(onBoard(id, '3V3', wires, undefined, power)), id).toContain('UNDER-VOLTAGE')
      expect(found(onBoard(id, '5V', wires, undefined, power)), id).not.toContain('UNDER-VOLTAGE')
    }
  })

  test("outputs that follow a 5 V supply warn on a 3.3 V pin; the HC-SR501's 3.3 V output does not", () => {
    const pullup = (d) => checkDiagram(d, parts, rules).filter((v) => v.code === 'PULLUP-VOLTAGE')
    expect(pullup(onBoard('mq-gas-sensor', '5V', [['p:AO', 'board:IO1']])).map((v) => v.pins)).toEqual([
      ['p:AO', 'board:IO1'],
    ])
    expect(pullup(onBoard('mq-gas-sensor', '5V', [['p:DO', 'board:IO6']])).map((v) => v.pins)).toEqual([
      ['p:DO', 'board:IO6'],
    ])
    for (const [id, pin] of [
      ['flame-sensor', 'AO'],
      ['sound-sensor', 'DO'],
      ['raindrop-sensor', 'AO'],
      ['tcrt5000', 'DO'],
      ['ttp223-touch', 'IO'],
      ['photoresistor', 'S'],
      ['water-level-sensor', 'S'],
      ['joystick-module', 'VRX'],
    ]) {
      const target = pin === 'DO' || pin === 'IO' ? 'IO6' : 'IO1'
      expect(pullup(onBoard(id, '5V', [[`p:${pin}`, `board:${target}`]])).length, id).toBe(1)
      expect(pullup(onBoard(id, '3V3', [[`p:${pin}`, `board:${target}`]])), id).toEqual([])
    }
    expect(pullup(onBoard('pir-motion-sensor', '5V', [['p:OUT', 'board:IO6']]))).toEqual([])
  })

  test('an analog output needs an ADC pin; the HC-05 needs UART pins, which the micro:bit does not offer', () => {
    const joystick = onBoard('joystick-module', '3V3', [])
    expect(checkConnection(joystick, parts, rules, { from: 'p:VRX', to: 'board:IO1' }).allowed).toBe(true)
    const io6 = checkConnection(joystick, parts, rules, { from: 'p:VRY', to: 'board:IO6' })
    expect(io6.allowed).toBe(false)
    expect(io6.verdicts[0].code).toBe('NO-CAPABILITY')
    const bt = onBoard('hc-05-bluetooth', '3V', [], 'bbc-microbit')
    expect(checkConnection(bt, parts, rules, { from: 'p:TXD', to: 'board:P1' }).verdicts[0].code).toBe(
      'NO-CAPABILITY',
    )
  })

  test('a module with two outputs works with either one wired; the relay works with its contacts open', () => {
    expect(found(onBoard('flame-sensor', '3V3', [['p:DO', 'board:IO6']]))).toEqual([])
    expect(found(onBoard('sound-sensor', '3V3', [['p:AO', 'board:IO1']]))).toEqual([])
    expect(found(onBoard('relay', '5V', [['p:IN', 'board:IO6']]))).toEqual([])
    expect(
      found(
        onBoard('hc-05-bluetooth', '5V', [
          ['p:TXD', 'board:IO6'],
          ['p:RXD', 'board:IO7'],
        ]),
      ),
    ).toEqual([])
    expect(found(onBoard('joystick-module', '3V3', [['p:VRX', 'board:IO1']]))).toContain('MUST-CONNECT')
  })

  test('in the Code tab each signal pin is offered by name, and the HC-05 is a UART', () => {
    const code = (d) => codeWiring(d, parts, rules)
    const named = (d) => code(d).pins.map((p) => [p.name, p.role, p.boardPin])
    expect(named(onBoard('pir-motion-sensor', '5V', [['p:OUT', 'board:IO6']]))).toEqual([
      ['Part', 'digital.out', '2'],
    ])
    expect(named(onBoard('mq-gas-sensor', '5V', [['p:AO', 'board:IO1']]))).toEqual([
      ['Part D0', 'digital.out', null],
      ['Part A0', 'analog.out', '1'],
    ])
    const tilt = {
      version: 1,
      parts: [
        { id: 'board', part: 'spotpear-c3-minitv-144', name: 'Board', x: 0, y: 0 },
        { id: 't', part: 'tilt-switch', name: 'Tilt', x: 30, y: 0 },
      ],
      wires: [
        { id: 'a', from: 't:S', to: 'board:IO7' },
        { id: 'b', from: 't:G', to: 'board:GND' },
      ],
    }
    expect(named(tilt)).toEqual([['Tilt', 'digital.out', '5']])
    const bt = code(
      onBoard('hc-05-bluetooth', '5V', [
        ['p:TXD', 'board:IO6'],
        ['p:RXD', 'board:IO7'],
      ]),
    )
    expect(bt.buses).toEqual([{ protocol: 'uart', pins: { rx: '2', tx: '5' }, names: ['Part'] }])
    expect(bt.pins.map((p) => p.name)).toEqual(['Part EN', 'Part STATE'])
  })
})
