/**
 * Where the wires of a diagram run (docs/design-wiring.md, decision 31): around the bodies of the parts, with as
 * few bends and crossings as the search finds. The method is the one of orthogonal connector routing (Wybrow,
 * Marriott, Stuckey 2009) on a plain grid, which the pin pitch gives for free: a shortest-path search per wire
 * with a price per bend, per crossing and, much higher, per stretch shared with another wire, so wires take
 * lanes of their own. The search is repeated with the price of a crossing rising each round (negotiated
 * congestion, as FPGA routers do), so a wire routed early gives way to one routed late. A crossing that stays is
 * reported, so the drawing can show a hop there instead of something that looks like a joint.
 *
 * Positions are in pin pitches, like the diagram's.
 */
import { flipLayout, insideOutline, layoutPart, rotateLayout, type PartLayout } from './geometry'
import { buildNets } from './nets'
import type { Catalogue, Diagram, DiagramPart, PartDefinition } from './types'

export interface WireRoute {
  /** The wire's line from pad to pad: its corners in order. */
  points: [number, number][]
  /** Where it passes over a wire it is not joined to; the wire that runs across the page gets the hop. */
  hops: [number, number][]
}

export interface RouteOptions {
  /** How often every wire is routed again, in another order and with crossings priced higher (default 8). */
  rounds?: number
  /** Room kept free above every part for the name drawn there, in pitches (default 0). */
  headroom?: number
  /** Whether two wires that still cross are taken off together and laid again in both orders (default true). */
  swaps?: boolean
}

/** The grid's spacing: half a pitch, so a wire fits between two rows of pads and wires get lanes. */
export const ROUTE_STEP = 0.5
/** How far wires stay from a body. */
const CLEARANCE = 1
/** Free sheet around everything placed. */
const MARGIN = 4
/** A part smaller than this both ways is no obstacle (a junction dot). */
const SMALL = 3
/** Prices, in grid steps. */
const BEND = 3
const CROSSING = 8
const SHARED = 40

/** Right, down, left, up; the fifth value means "no direction yet". */
const DX = [1, 0, -1, 0]
const DY = [0, 1, 0, -1]
const NONE = 4

interface Placed {
  instance: DiagramPart
  layout: PartLayout
  obstacle: boolean
}

interface End {
  /** The pad. */
  x: number
  y: number
  /** The grid node outside the part where the search starts or ends. */
  node: number
  /** The direction a wire leaves the pad in, or NONE. */
  dir: number
}

/**
 * A part's layout as it is placed: flipped first, then turned.
 * @param part - the part definition
 * @param instance - the placed part
 * @returns the layout in the instance's own coordinates
 */
export function placedLayout(part: PartDefinition, instance: DiagramPart): PartLayout {
  const flat = layoutPart(part)
  return rotateLayout(instance.flip ? flipLayout(flat) : flat, instance.rotation ?? 0)
}

/**
 * A list in another order, the same one for the same seed: the routes of a diagram must not change between two
 * drawings of it.
 * @param list - the items
 * @param seed - which order; 0 keeps the list as it is and 1 reverses it
 * @returns a new list
 */
function shuffled<T>(list: readonly T[], seed: number): T[] {
  const out = [...list]
  if (seed === 0) return out
  if (seed === 1) return out.reverse()
  let state = seed * 2654435761
  for (let k = out.length - 1; k > 0; k--) {
    state = (Math.imul(state ^ (state >>> 15), 2246822507) + 0x9e3779b9) | 0
    const pick = (state >>> 0) % (k + 1)
    ;[out[k], out[pick]] = [out[pick], out[k]]
  }
  return out
}

/** A binary heap of search states by price. */
class Queue {
  private readonly keys: number[] = []
  private readonly values: number[] = []
  get size(): number {
    return this.keys.length
  }
  push(key: number, value: number): void {
    const { keys, values } = this
    let i = keys.length
    keys.push(key)
    values.push(value)
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (keys[parent] <= key) break
      keys[i] = keys[parent]
      values[i] = values[parent]
      i = parent
    }
    keys[i] = key
    values[i] = value
  }
  pop(): number {
    const { keys, values } = this
    const top = values[0]
    const key = keys.pop() ?? 0
    const value = values.pop() ?? 0
    const length = keys.length
    if (length > 0) {
      let i = 0
      for (;;) {
        let child = 2 * i + 1
        if (child >= length) break
        if (child + 1 < length && keys[child + 1] < keys[child]) child += 1
        if (keys[child] >= key) break
        keys[i] = keys[child]
        values[i] = values[child]
        i = child
      }
      keys[i] = key
      values[i] = value
    }
    return top
  }
}

/**
 * Routes every wire of a diagram.
 * @param diagram - the placed parts and wires
 * @param catalogue - the part definitions by id
 * @param options - how hard to try
 * @returns one route per wire id; a wire with an end that names no pad has none
 */
export function routeDiagram(
  diagram: Diagram,
  catalogue: Catalogue,
  options: RouteOptions = {},
): Record<string, WireRoute> {
  const placed = new Map<string, Placed>()
  for (const instance of diagram.parts) {
    const part = catalogue[instance.part]
    if (!part) continue
    const layout = placedLayout(part, instance)
    placed.set(instance.id, { instance, layout, obstacle: Math.max(layout.width, layout.height) >= SMALL })
  }
  if (!placed.size || !diagram.wires.length) return {}

  // The grid: every half pitch of the sheet around what is placed.
  const boxes = [...placed.values()]
  const via = diagram.wires.flatMap((w) => w.via ?? [])
  const left = Math.floor(Math.min(...boxes.map((p) => p.instance.x), ...via.map((p) => p[0]))) - MARGIN
  const top = Math.floor(Math.min(...boxes.map((p) => p.instance.y), ...via.map((p) => p[1]))) - MARGIN
  const right =
    Math.ceil(Math.max(...boxes.map((p) => p.instance.x + p.layout.width), ...via.map((p) => p[0]))) + MARGIN
  const bottom =
    Math.ceil(Math.max(...boxes.map((p) => p.instance.y + p.layout.height), ...via.map((p) => p[1]))) + MARGIN
  const cols = Math.round((right - left) / ROUTE_STEP) + 1
  const rows = Math.round((bottom - top) / ROUTE_STEP) + 1
  const size = cols * rows
  const worldX = (node: number): number => left + (node % cols) * ROUTE_STEP
  const worldY = (node: number): number => top + Math.floor(node / cols) * ROUTE_STEP
  const nodeAt = (x: number, y: number): number => {
    const i = Math.min(cols - 1, Math.max(0, Math.round((x - left) / ROUTE_STEP)))
    const j = Math.min(rows - 1, Math.max(0, Math.round((y - top) / ROUTE_STEP)))
    return j * cols + i
  }
  const covers = (p: Placed, x: number, y: number): boolean =>
    insideOutline(p.layout, x - p.instance.x, y - p.instance.y, CLEARANCE - 0.01)

  const headroom = options.headroom ?? 0
  const blocked = new Uint8Array(size)
  for (const p of boxes) {
    if (!p.obstacle) continue
    const from = nodeAt(p.instance.x - CLEARANCE, p.instance.y - CLEARANCE)
    const to = nodeAt(p.instance.x + p.layout.width + CLEARANCE, p.instance.y + p.layout.height + CLEARANCE)
    for (let j = Math.floor(from / cols); j <= Math.floor(to / cols); j++) {
      for (let i = from % cols; i <= to % cols; i++) {
        const node = j * cols + i
        if (covers(p, worldX(node), worldY(node))) blocked[node] = 1
      }
    }
    if (headroom > 0) {
      const first = nodeAt(p.instance.x, p.instance.y - headroom)
      const last = nodeAt(p.instance.x + p.layout.width, p.instance.y)
      for (let j = Math.floor(first / cols); j <= Math.floor(last / cols); j++) {
        for (let i = first % cols; i <= last % cols; i++) blocked[j * cols + i] = 1
      }
    }
  }

  /**
   * The free grid node nearest to a point, looking further and further around it.
   * @param x - the point
   * @param y - the point
   * @returns the node; the point's own node when nothing around it is free
   */
  const freeNear = (x: number, y: number): number => {
    const home = nodeAt(x, y)
    if (!blocked[home]) return home
    const hi = home % cols
    const hj = Math.floor(home / cols)
    for (let reach = 1; reach < 12; reach++) {
      let best = -1
      let bestDistance = Infinity
      for (let j = hj - reach; j <= hj + reach; j++) {
        for (let i = hi - reach; i <= hi + reach; i++) {
          if (i < 0 || j < 0 || i >= cols || j >= rows) continue
          const node = j * cols + i
          const distance = Math.hypot(worldX(node) - x, worldY(node) - y)
          if (!blocked[node] && distance < bestDistance) [best, bestDistance] = [node, distance]
        }
      }
      if (best >= 0) return best
    }
    return home
  }

  /**
   * Where the search for a wire starts or ends: the first free grid node straight out of the pad's part.
   * @param ref - `<instance>:<pin>`
   * @returns the pad and its node, or null when the pad does not exist
   */
  const endOf = (ref: string): End | null => {
    const colon = ref.indexOf(':')
    const part = placed.get(ref.slice(0, colon))
    const pin = part ? part.layout.pins[ref.slice(colon + 1)] : undefined
    if (!part || !pin) return null
    const x = part.instance.x + pin.x
    const y = part.instance.y + pin.y
    if (pin.nx === 0 && pin.ny === 0) return { x, y, node: freeNear(x, y), dir: NONE }
    const dir = Math.abs(pin.nx) >= Math.abs(pin.ny) ? (pin.nx > 0 ? 0 : 2) : pin.ny > 0 ? 1 : 3
    for (let d = 0; d <= 40; d += ROUTE_STEP / 2) {
      const px = x + pin.nx * d
      const py = y + pin.ny * d
      if (part.obstacle && covers(part, px, py)) continue
      const node = nodeAt(px, py)
      if (!blocked[node]) return { x, y, node, dir }
    }
    return { x, y, node: freeNear(x, y), dir }
  }

  // Wires on one net may share a stretch; the checker's nets say which those are.
  const nets = buildNets(diagram, catalogue)
  const wires = diagram.wires
    .map((wire) => ({
      wire,
      from: endOf(wire.from),
      to: endOf(wire.to),
      net: nets.netOf.get(wire.from)?.id ?? wire.id,
    }))
    .filter((w): w is typeof w & { from: End; to: End } => w.from !== null && w.to !== null)
    .map((w, index) => ({ ...w, index, path: [] as number[] }))
  const span = (w: (typeof wires)[number]): number =>
    Math.abs(worldX(w.from.node) - worldX(w.to.node)) + Math.abs(worldY(w.from.node) - worldY(w.to.node))
  const order = [...wires].sort((a, b) => span(a) - span(b) || (a.wire.id < b.wire.id ? -1 : 1))

  // Which wires run through a node, across the page (0) and up and down it (1). A corner counts as both.
  const through: [number[][], number[][]] = [
    Array.from({ length: size }, () => []),
    Array.from({ length: size }, () => []),
  ]
  const mark = (path: number[], index: number, add: boolean): void => {
    for (let k = 0; k + 1 < path.length; k++) {
      const axis = Math.abs(path[k + 1] - path[k]) === 1 ? 0 : 1
      for (const node of [path[k], path[k + 1]]) {
        const list = through[axis][node]
        const at = list.indexOf(index)
        if (add && at < 0) list.push(index)
        else if (!add && at >= 0) list.splice(at, 1)
      }
    }
  }

  const price = new Float64Array(size * 5)
  const cameFrom = new Int32Array(size * 5)
  /**
   * The cheapest path between two nodes for one wire, given where the other wires run.
   * @param wire - the wire being routed
   * @param start - the first node
   * @param startDir - the direction it arrives at the first node in, or NONE
   * @param goal - the last node
   * @param goalDir - the direction it should reach the last node in, or NONE
   * @param crossing - the price of crossing another wire this round
   * @returns the nodes from first to last and the direction of the last step, or null when there is no way
   */
  const search = (
    wire: (typeof wires)[number],
    start: number,
    startDir: number,
    goal: number,
    goalDir: number,
    crossing: number,
  ): { path: number[]; dir: number } | null => {
    if (start === goal) return { path: [start], dir: startDir }
    price.fill(Infinity)
    const queue = new Queue()
    const goalI = goal % cols
    const goalJ = Math.floor(goal / cols)
    const guess = (node: number): number =>
      Math.abs((node % cols) - goalI) + Math.abs(Math.floor(node / cols) - goalJ)
    price[start * 5 + startDir] = 0
    cameFrom[start * 5 + startDir] = -1
    queue.push(guess(start), start * 5 + startDir)
    while (queue.size) {
      const state = queue.pop()
      const node = Math.floor(state / 5)
      const dir = state % 5
      const soFar = price[state]
      if (node === goal) {
        const path = [node]
        for (let s = cameFrom[state]; s >= 0; s = cameFrom[s]) path.push(Math.floor(s / 5))
        path.reverse()
        // The same node appears twice in a row where only the direction changed: keep one.
        return { path: path.filter((n, k) => k === 0 || n !== path[k - 1]), dir }
      }
      const i = node % cols
      const j = Math.floor(node / cols)
      for (let d = 0; d < 4; d++) {
        if (dir !== NONE && d === (dir + 2) % 4) continue
        const ni = i + DX[d]
        const nj = j + DY[d]
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue
        const next = nj * cols + ni
        if (blocked[next] && next !== goal) continue
        let cost = soFar + 1 + (dir !== NONE && d !== dir ? BEND : 0)
        const axis = d % 2
        for (const other of through[axis][next]) if (wires[other].net !== wire.net) cost += SHARED
        for (const other of through[1 - axis][next]) if (wires[other].net !== wire.net) cost += crossing
        if (next === goal && goalDir !== NONE && d !== goalDir) cost += BEND
        const nextState = next * 5 + d
        if (cost < price[nextState]) {
          price[nextState] = cost
          cameFrom[nextState] = state
          queue.push(cost + guess(next), nextState)
        }
      }
    }
    return null
  }

  const routeOne = (w: (typeof wires)[number], crossing: number): number[] => {
    const stops = [w.from.node, ...(w.wire.via ?? []).map(([x, y]) => freeNear(x, y)), w.to.node]
    const path = [stops[0]]
    let dir = w.from.dir
    for (let k = 1; k < stops.length; k++) {
      const last = k === stops.length - 1
      const goalDir = last && w.to.dir !== NONE ? (w.to.dir + 2) % 4 : NONE
      const leg = search(w, stops[k - 1], dir, stops[k], goalDir, crossing)
      if (!leg) return []
      path.push(...leg.path.slice(1))
      dir = leg.dir
    }
    return path
  }

  const crossings = (): number => {
    let count = 0
    for (let node = 0; node < size; node++) {
      for (const a of through[0][node]) {
        for (const b of through[1][node]) if (wires[a].net !== wires[b].net) count += 1
      }
    }
    return count
  }

  // Every round routes each wire again around the others, with crossings priced higher and the wires taken in
  // another order: which wire goes first decides who gets the inner lane. The round with the fewest crossings
  // (then the shortest wires) is kept.
  const steps = (): number => wires.reduce((sum, w) => sum + w.path.length, 0)
  const rounds = Math.max(1, options.rounds ?? 8)
  let best: { crossings: number; steps: number; paths: number[][] } | null = null
  for (let round = 0; round < rounds; round++) {
    for (const w of shuffled(order, round)) {
      mark(w.path, w.index, false)
      w.path = routeOne(w, CROSSING * (Math.min(round, 2) + 1))
      mark(w.path, w.index, true)
    }
    const now = { crossings: crossings(), steps: steps(), paths: wires.map((w) => w.path) }
    if (!best || now.crossings < best.crossings || (now.crossings === best.crossings && now.steps < best.steps)) {
      best = now
    }
    if (now.crossings === 0) break
  }
  if (best) {
    for (const w of wires) {
      mark(w.path, w.index, false)
      w.path = best.paths[w.index]
    }
    for (const w of wires) mark(w.path, w.index, true)
  }

  // A wire routed alone goes round the others as they lie, so two wires that each took the other's lane stay
  // crossed whatever the order. Every pair that still crosses is taken off together and laid again, one first
  // and then the other first; what leaves the fewest crossings on the sheet (then the shortest wires) stays.
  const crossingPairs = (): [number, number][] => {
    const pairs = new Map<string, [number, number]>()
    for (let node = 0; node < size; node++) {
      for (const a of through[0][node]) {
        for (const b of through[1][node]) {
          if (wires[a].net !== wires[b].net) pairs.set(a < b ? `${a},${b}` : `${b},${a}`, a < b ? [a, b] : [b, a])
        }
      }
    }
    return [...pairs.values()]
  }
  const lay = (w: (typeof wires)[number], path: number[]): void => {
    mark(w.path, w.index, false)
    w.path = path
    mark(w.path, w.index, true)
  }
  const better = (a: { crossings: number; steps: number }, b: { crossings: number; steps: number }): boolean =>
    a.crossings < b.crossings || (a.crossings === b.crossings && a.steps < b.steps)
  for (let pass = 0; (options.swaps ?? true) && pass < 4; pass++) {
    let improved = false
    for (const [ai, bi] of crossingPairs()) {
      const a = wires[ai]
      const b = wires[bi]
      let kept = { crossings: crossings(), steps: steps(), a: a.path, b: b.path }
      const before = kept
      for (const [first, second] of [
        [a, b],
        [b, a],
      ]) {
        lay(first, [])
        lay(second, [])
        lay(first, routeOne(first, CROSSING * 3))
        lay(second, routeOne(second, CROSSING * 3))
        const now = { crossings: crossings(), steps: steps(), a: a.path, b: b.path }
        // A wire without a way is no improvement, however few crossings that leaves.
        if (a.path.length && b.path.length && better(now, kept)) kept = now
      }
      lay(a, kept.a)
      lay(b, kept.b)
      if (kept !== before) improved = true
    }
    if (!improved) break
  }

  const out: Record<string, WireRoute> = {}
  for (const w of wires) {
    const raw: [number, number][] = [
      [w.from.x, w.from.y],
      ...w.path.map((node): [number, number] => [worldX(node), worldY(node)]),
      [w.to.x, w.to.y],
    ]
    // Corners only: a point on the straight line between its neighbours says nothing.
    const points = raw.filter((p, k) => {
      if (k === 0 || k === raw.length - 1) return true
      const [ax, ay] = raw[k - 1]
      const [bx, by] = raw[k + 1]
      if (p[0] === ax && p[1] === ay) return false
      return Math.abs((p[0] - ax) * (by - ay) - (p[1] - ay) * (bx - ax)) > 1e-6
    })
    const hops: [number, number][] = []
    for (const node of w.path) {
      const across = through[0][node].includes(w.index) && !through[1][node].includes(w.index)
      const over = through[1][node].some((other) => wires[other].net !== w.net && !through[0][node].includes(other))
      if (across && over) hops.push([worldX(node), worldY(node)])
    }
    out[w.wire.id] = { points, hops }
  }
  return out
}
