import { describe, expect, test } from 'vitest'
import {
  BOARD_INSTANCE,
  bundledRules,
  checkDiagram,
  fitBoardWires,
  loadBundledParts,
  validateDiagram,
} from '../src/index.ts'

const catalogue = loadBundledParts()
const rules = bundledRules()

const C3 = 'spotpear-c3-minitv-144'
const MICROBIT = 'bbc-microbit'
const BOX = 'spotpear-s3-lcd-128-box'

const wire = (id, from, to) => ({ id, from, to })
const diagramOn = (boardPart, parts, wires) => ({
  version: 1,
  parts: [{ id: BOARD_INSTANCE, part: boardPart, name: catalogue[boardPart].name, x: 4, y: 3 }, ...parts],
  wires,
})

// A servo (power from 5 V, signal on IO6) and an I2C sensor (3.3 V, SDA on IO1, SCL on IO7) on the C3.
const c3Project = () =>
  diagramOn(
    C3,
    [
      { id: 'servo-1', part: 'servo', name: 'Servo 1', x: 30, y: 3 },
      { id: 'bmp280-aht20-1', part: 'bmp280-aht20', name: 'BMP280 1', x: 30, y: 12 },
    ],
    [
      wire('w1', 'board:GND', 'servo-1:GND'),
      wire('w2', 'board:5V', 'servo-1:V+'),
      wire('w3', 'board:IO6', 'servo-1:SIG'),
      wire('w4', 'board:3V3', 'bmp280-aht20-1:VCC'),
      wire('w5', 'board:GND', 'bmp280-aht20-1:GND'),
      wire('w6', 'board:IO1', 'bmp280-aht20-1:SDA'),
      wire('w7', 'board:IO7', 'bmp280-aht20-1:SCL'),
    ],
  )
const ends = (diagram) => Object.fromEntries(diagram.wires.map((w) => [w.id, [w.from, w.to]]))

describe('fitBoardWires (docs/design-board-switch.md decisions 4 and 5)', () => {
  test('the C3 to the micro:bit: ground to ground, I2C to P19 and P20, the servo signal to a PWM pad', () => {
    const fit = fitBoardWires(c3Project(), catalogue, rules, MICROBIT)
    const board = fit.diagram.parts.find((p) => p.id === BOARD_INSTANCE)
    expect(board.part).toBe(MICROBIT)
    expect(board.name).toBe('BBC micro:bit')
    expect(Object.fromEntries(fit.pads)).toEqual({
      GND: 'GND',
      '3V3': '3V',
      IO1: 'P20',
      IO7: 'P19',
      IO6: 'P0',
    })
    expect([...fit.wired].sort()).toEqual(['3V3', '5V', 'GND', 'IO1', 'IO6', 'IO7'])
    const moved = ends(fit.diagram)
    expect(moved.w1).toEqual(['board:GND', 'servo-1:GND'])
    expect(moved.w5).toEqual(['board:GND', 'bmp280-aht20-1:GND'])
    expect(moved.w6).toEqual(['board:P20', 'bmp280-aht20-1:SDA'])
    expect(moved.w7).toEqual(['board:P19', 'bmp280-aht20-1:SCL'])
    expect(moved.w3).toEqual(['board:P0', 'servo-1:SIG'])
    // the micro:bit has no 5 V pad: the servo's supply is left unattached and remembered
    expect(moved.w2).toBeUndefined()
    expect(fit.unattached).toEqual([{ pin: 'servo-1:V+', was: '5V', board: 'SpotPear C3-1.44' }])
    expect(fit.diagram.unattached).toEqual(fit.unattached)
  })

  test('the checker says the pin lost its wire, once, at the level of the finding it stands for', () => {
    const { diagram } = fitBoardWires(c3Project(), catalogue, rules, MICROBIT)
    const verdicts = checkDiagram(diagram, catalogue, rules).filter((v) => v.pins.includes('servo-1:V+'))
    expect(verdicts.map((v) => [v.code, v.level])).toEqual([['UNATTACHED', 'error']])
    expect(verdicts[0].message).toBe(
      'Servo 1 V+ lost its wire when the board was changed: it was on 5V of the SpotPear C3-1.44. Wire it again.',
    )
    expect(verdicts[0].template).toContain('{was}')
  })

  test('wired again, the pin is forgotten at the next change and no longer reported', () => {
    const { diagram } = fitBoardWires(c3Project(), catalogue, rules, MICROBIT)
    const rewired = { ...diagram, wires: [...diagram.wires, wire('w9', 'board:3V', 'servo-1:V+')] }
    expect(checkDiagram(rewired, catalogue, rules).some((v) => v.code === 'UNATTACHED')).toBe(false)
    const back = fitBoardWires(rewired, catalogue, rules, C3)
    expect(back.diagram.unattached).toBeUndefined()
  })

  test('there and back again: the signals return to pads of the C3 that fit', () => {
    const there = fitBoardWires(c3Project(), catalogue, rules, MICROBIT).diagram
    const back = fitBoardWires(there, catalogue, rules, C3)
    const pads = Object.fromEntries(back.pads)
    expect(pads.GND).toBe('GND')
    expect(pads['3V']).toBe('3V3')
    for (const pad of [pads.P19, pads.P20, pads.P0]) expect(['IO1', 'IO6', 'IO7']).toContain(pad)
    expect(new Set([pads.P19, pads.P20, pads.P0]).size).toBe(3)
    expect(back.diagram.unattached).toEqual([{ pin: 'servo-1:V+', was: '5V', board: 'SpotPear C3-1.44' }])
  })

  test('a signal finds no pad when every pad that fits is taken', () => {
    // two sensors on two I2C buses of the C3; the micro:bit has I2C on two pads only
    const diagram = diagramOn(
      C3,
      [
        { id: 'a', part: 'bmp280-aht20', name: 'A', x: 30, y: 3 },
        { id: 'b', part: 'bmp280-aht20', name: 'B', x: 30, y: 12 },
      ],
      [
        wire('w1', 'board:IO1', 'a:SDA'),
        wire('w2', 'board:IO6', 'a:SCL'),
        wire('w3', 'board:IO7', 'b:SDA'),
        wire('w4', 'board:IO20', 'b:SCL'),
      ],
    )
    const fit = fitBoardWires(diagram, catalogue, rules, MICROBIT)
    expect(fit.pads.size).toBe(2)
    expect(fit.unattached).toHaveLength(2)
    expect(fit.diagram.wires).toHaveLength(2)
  })

  test('never a pad the board uses itself', () => {
    const diagram = diagramOn(
      C3,
      Array.from({ length: 5 }, (_, i) => ({
        id: `led-${i}`,
        part: 'led-module',
        name: `LED ${i}`,
        x: 30,
        y: i * 6,
      })),
      ['IO1', 'IO6', 'IO7', 'IO20', 'IO21'].map((pad, i) => wire(`w${i}`, `board:${pad}`, `led-${i}:SIG`)),
    )
    const used = Object.keys(catalogue[MICROBIT].pins).filter((id) =>
      (catalogue[MICROBIT].pins[id].tags ?? []).includes('board-use'),
    )
    expect(used.length).toBeGreaterThan(0)
    const fit = fitBoardWires(diagram, catalogue, rules, MICROBIT)
    for (const pad of fit.pads.values()) expect(used).not.toContain(pad)
  })

  test('the board chosen again, or no board yet', () => {
    const diagram = c3Project()
    expect(fitBoardWires(diagram, catalogue, rules, C3).diagram).toBe(diagram)
    const empty = { version: 1, parts: [], wires: [] }
    const placed = fitBoardWires(empty, catalogue, rules, BOX).diagram
    expect(placed.parts.map((p) => [p.id, p.part])).toEqual([[BOARD_INSTANCE, BOX]])
  })

  test('a saved diagram keeps its unattached pins', () => {
    const { diagram } = fitBoardWires(c3Project(), catalogue, rules, MICROBIT)
    const result = validateDiagram(JSON.parse(JSON.stringify(diagram)))
    expect(result.ok).toBe(true)
    expect(result.value.unattached).toEqual(diagram.unattached)
    expect(validateDiagram({ ...diagram, unattached: [{ pin: 'nope' }] }).ok).toBe(false)
  })
})
