/**
 * The wire router (docs/design-wiring.md, decision 31): wires run on the grid around the bodies of the parts, do
 * not share a stretch with a wire of another net, and report the crossings that are left.
 */
import { describe, expect, test } from 'vitest'
import { assertPart, insideOutline, parseYaml, placedLayout, routeDiagram, validateDiagram } from '../src/index.ts'

const part = (text) => assertPart(parseYaml(text, 'test part'))

const BOARD = part(`
part: 1
id: board
name: Board
kind: board
outline: { shape: rect, width: 8, height: 8 }
headers:
  - { id: R, side: right, pins: [A, B, C, D] }
  - { id: L, side: left, pins: [E] }
pins: { A: { type: io }, B: { type: io }, C: { type: io }, D: { type: ground }, E: { type: io } }
`)
const MODULE = part(`
part: 1
id: module
name: Module
kind: module
outline: { shape: rect, width: 7, height: 6 }
headers: [{ id: L, side: left, pins: [X, Y, Z] }]
pins: { X: { type: in }, Y: { type: in }, Z: { type: ground } }
`)
const ROUND = part(`
part: 1
id: round
name: Round
kind: module
outline: { shape: circle, diameter: 8 }
headers: [{ id: rim, arc: { from: 300, to: 60 }, pins: [P, Q, R] }]
pins: { P: { type: in }, Q: { type: in }, R: { type: in } }
`)
const DOT = part(`
part: 1
id: dot
name: Dot
kind: passive
outline: { shape: circle, diameter: 2 }
headers: [{ id: j, at: [1, 1], exit: any, unlabelled: true, pins: [J] }]
pins: { J: { type: passive } }
`)
const CATALOGUE = { board: BOARD, module: MODULE, round: ROUND, dot: DOT }

const diagram = (parts, wires) => ({
  version: 1,
  parts: parts.map(([id, partId, x, y, more]) => ({ id, part: partId, name: id, x, y, ...more })),
  wires: wires.map(([from, to, via], i) => ({ id: `w${i + 1}`, from, to, ...(via ? { via } : {}) })),
})

/**
 * Points every quarter pitch along a route.
 * @param {{points: number[][]}} route The routed wire.
 * @returns {number[][]} The sampled points.
 */
const along = (route) => {
  const out = []
  for (let k = 0; k + 1 < route.points.length; k++) {
    const [ax, ay] = route.points[k]
    const [bx, by] = route.points[k + 1]
    const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) * 4))
    for (let s = 0; s <= steps; s++) out.push([ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps])
  }
  return out
}

/**
 * Whether a route keeps out of a part's body.
 * @param {{points: number[][]}} route The routed wire.
 * @param {object} d The diagram.
 * @param {string} instanceId The placed part to stay clear of.
 * @returns {boolean} True when no sampled point is inside the body.
 */
const clearOf = (route, d, instanceId) => {
  const instance = d.parts.find((p) => p.id === instanceId)
  const layout = placedLayout(CATALOGUE[instance.part], instance)
  return along(route).every(([x, y]) => !insideOutline(layout, x - instance.x, y - instance.y, -0.05))
}

const orthogonal = (route) =>
  route.points.slice(1, -1).every((p, k, inner) => k === 0 || p[0] === inner[k - 1][0] || p[1] === inner[k - 1][1])

describe('routing', () => {
  test('two pads facing each other are joined by a straight wire', () => {
    const d = diagram(
      [
        ['b', 'board', 0, 0],
        ['m', 'module', 14, 0],
      ],
      [['b:A', 'm:X']],
    )
    expect(routeDiagram(d, CATALOGUE).w1).toEqual({
      points: [
        [8, 1],
        [14, 1],
      ],
      hops: [],
    })
  })
  test('a wire goes around a part that is in its way', () => {
    const d = diagram(
      [
        ['b', 'board', 0, 0],
        ['wall', 'module', 12, -1],
        ['m', 'module', 26, 0],
      ],
      [['b:A', 'm:X']],
    )
    const route = routeDiagram(d, CATALOGUE).w1
    expect(route.points.length).toBeGreaterThan(2)
    expect(orthogonal(route)).toBe(true)
    expect(clearOf(route, d, 'wall')).toBe(true)
  })
  test('with headroom the wire keeps out of the strip above a part, where its name is', () => {
    const d = diagram(
      [
        ['b', 'board', 0, 0],
        ['wall', 'module', 12, 1],
        ['m', 'module', 26, 0],
      ],
      [['b:A', 'm:X']],
    )
    const over = ([x, y]) => x >= 12 && x <= 12 + placedLayout(CATALOGUE.module, d.parts[1]).width && y > -1 && y <= 1
    expect(along(routeDiagram(d, CATALOGUE).w1).some(over)).toBe(true)
    expect(along(routeDiagram(d, CATALOGUE, { headroom: 2 }).w1).some(over)).toBe(false)
  })
  test('a wire from the far side of a board goes round the board, not through it', () => {
    const d = diagram(
      [
        ['b', 'board', 0, 0],
        ['m', 'module', 14, 1],
      ],
      [['b:E', 'm:Y']],
    )
    const route = routeDiagram(d, CATALOGUE).w1
    const [first, second] = route.points
    expect(second[0]).toBeLessThan(first[0])
    expect(
      along({ points: route.points.slice(1) }).every(([x, y]) => !(x > 0.1 && x < 7.9 && y > 0.1 && y < 7.9)),
    ).toBe(true)
  })
  test('wires of different nets take lanes of their own', () => {
    const d = diagram(
      [
        ['b', 'board', 0, 0],
        ['m', 'module', 16, 6],
      ],
      [
        ['b:A', 'm:X'],
        ['b:B', 'm:Y'],
        ['b:D', 'm:Z'],
      ],
    )
    const routes = routeDiagram(d, CATALOGUE)
    const cells = Object.values(routes).map((r) => new Set(along(r).map(([x, y]) => `${x},${y}`)))
    for (let i = 0; i < cells.length; i++) {
      for (let j = i + 1; j < cells.length; j++) {
        // Two wires may cross at single points, never run together.
        expect([...cells[i]].filter((c) => cells[j].has(c)).length).toBeLessThanOrEqual(3)
      }
    }
    expect(Object.values(routes).flatMap((r) => r.hops)).toEqual([])
  })
  test('wires that swap places cross once at most, and the crossing is reported as a hop', () => {
    const d = diagram(
      [
        ['b', 'board', 0, 0],
        ['m', 'module', 14, 0],
      ],
      [
        ['b:A', 'm:Y'],
        ['b:B', 'm:X'],
      ],
    )
    const routes = routeDiagram(d, CATALOGUE)
    const hops = Object.values(routes).flatMap((r) => r.hops)
    expect(hops.length).toBeLessThanOrEqual(1)
    expect(Object.values(routes).every(orthogonal)).toBe(true)
  })
  test('two wires that each lie in the lane the other needs are laid again together', () => {
    // Pads on two sides of a part that sits close to the board: the channel between them has room for two
    // wires and neither can move while the other lies there.
    const corner = part(`
part: 1
id: corner
name: Corner
kind: module
outline: { shape: rect, width: 7, height: 6 }
headers: [{ id: L, side: left, pins: [X, Y, Z] }, { id: B, side: bottom, pins: [U, V] }]
pins: { X: { type: in }, Y: { type: in }, Z: { type: in }, U: { type: in }, V: { type: in } }
`)
    const catalogue = { ...CATALOGUE, corner }
    const d = diagram(
      [
        ['b', 'board', 0, 0],
        ['m', 'corner', 10, -6],
      ],
      [
        ['b:A', 'm:V'],
        ['m:U', 'm:Y'],
      ],
    )
    const hops = (options) => Object.values(routeDiagram(d, catalogue, options)).flatMap((r) => r.hops)
    expect(hops({ swaps: false })).toHaveLength(2)
    const routes = routeDiagram(d, catalogue)
    expect(Object.values(routes).flatMap((r) => r.hops)).toEqual([])
    expect(Object.values(routes).every(orthogonal)).toBe(true)
    expect(Object.values(routes).every((r) => clearOf(r, d, 'b'))).toBe(true)
  })
  test('wires on one net may share a stretch', () => {
    const d = diagram(
      [
        ['b', 'board', 0, 0],
        ['m1', 'module', 14, -4],
        ['m2', 'module', 14, 5],
      ],
      [
        ['b:D', 'm1:Z'],
        ['b:D', 'm2:Z'],
      ],
    )
    const routes = routeDiagram(d, CATALOGUE)
    expect(routes.w1.hops).toEqual([])
    expect(routes.w2.hops).toEqual([])
    expect(routes.w1.points[1]).toEqual(routes.w2.points[1])
  })
  test('pads on a curve leave by a stub, and the rest of the wire is on the grid', () => {
    const d = diagram(
      [
        ['r', 'round', 0, 0],
        ['m', 'module', 14, 0],
      ],
      [
        ['r:P', 'm:X'],
        ['r:R', 'm:Y'],
      ],
    )
    const routes = routeDiagram(d, CATALOGUE)
    for (const route of Object.values(routes)) {
      expect(orthogonal(route)).toBe(true)
      expect(clearOf({ points: route.points.slice(1) }, d, 'r')).toBe(true)
      for (const [x, y] of route.points.slice(1, -1))
        expect([Number.isInteger(x * 2), Number.isInteger(y * 2)]).toEqual([true, true])
    }
  })
  test('a junction dot is no obstacle and its wires leave any way', () => {
    const d = diagram(
      [
        ['b', 'board', 0, 0],
        ['j', 'dot', 12, 0],
        ['m', 'module', 18, 0],
      ],
      [
        ['b:A', 'j:J'],
        ['j:J', 'm:X'],
      ],
    )
    const routes = routeDiagram(d, CATALOGUE)
    expect(routes.w1.points).toEqual([
      [8, 1],
      [13, 1],
    ])
    expect(routes.w2.points).toEqual([
      [13, 1],
      [18, 1],
    ])
  })
  test('a wire pinned by the user passes through its points', () => {
    const d = diagram(
      [
        ['b', 'board', 0, 0],
        ['m', 'module', 14, 0],
      ],
      [['b:A', 'm:X', [[11, -3]]]],
    )
    expect(validateDiagram(d).ok).toBe(true)
    const route = routeDiagram(d, CATALOGUE).w1
    expect(along(route).some(([x, y]) => x === 11 && y === -3)).toBe(true)
  })
  test('a turned or flipped part is routed as it is drawn; a wire to a pad that is gone has no route', () => {
    const d = diagram(
      [
        ['b', 'board', 0, 0],
        ['m', 'module', 14, 0, { rotation: 90, flip: true }],
      ],
      [
        ['b:A', 'm:X'],
        ['b:B', 'm:NOPE'],
      ],
    )
    const routes = routeDiagram(d, CATALOGUE)
    const pad = placedLayout(MODULE, d.parts[1]).pins.X
    expect(routes.w1.points.at(-1)).toEqual([14 + pad.x, pad.y])
    expect(routes.w2).toBeUndefined()
    expect(clearOf({ points: routes.w1.points.slice(0, -1) }, d, 'm')).toBe(true)
  })
})
