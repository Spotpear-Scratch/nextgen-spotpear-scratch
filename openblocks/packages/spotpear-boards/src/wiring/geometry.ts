/**
 * Where a part's pins sit, computed from its outline and headers: a drawing needs no hand-placed coordinates.
 * Units are pin pitches (one unit = the distance between two pads); the renderer scales them. A body is a
 * rectangle, a circle or a polygon; every pad has the direction a wire leaves it in.
 */
import type { Direction, HeaderSide, PartDefinition, PartHeader } from './types'

export interface PinPlace {
  x: number
  y: number
  /** The edge of the body's box the pad faces, after rotation. */
  side: HeaderSide
  /** The direction a wire leaves the pad in: a unit vector pointing out of the body. */
  nx: number
  ny: number
  /** The distance to the next pad of the row, in pin pitches: how much room a label has. */
  room: number
  /** False for a pad whose name is not drawn. */
  labelled?: boolean
}

/** A body's shape with its measures, in the same coordinates as the pins. */
export type LaidOutline =
  | { shape: 'rect' }
  | { shape: 'circle'; cx: number; cy: number; r: number }
  | { shape: 'polygon'; points: [number, number][] }

export interface ControlPlace {
  x: number
  y: number
}

export interface PartLayout {
  /** The size of the box around the body. */
  width: number
  height: number
  outline: LaidOutline
  pins: Record<string, PinPlace>
  controls: Record<string, ControlPlace>
}

/** Room for a label on each side and the part's name between them. */
const MIN_WIDTH = 7
const MIN_HEIGHT = 4

const VECTORS: Record<Direction, [number, number]> = { right: [1, 0], down: [0, 1], left: [-1, 0], up: [0, -1] }
const SIDE_NORMALS: Record<HeaderSide, [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  top: [0, -1],
  bottom: [0, 1],
}

const round = (n: number): number => Math.round(n * 1000) / 1000

/**
 * The box edge a direction points at.
 * @param nx - the direction's x
 * @param ny - the direction's y
 * @returns the side the direction mostly faces
 */
const sideOf = (nx: number, ny: number): HeaderSide => {
  if (Math.abs(nx) >= Math.abs(ny)) return nx >= 0 ? 'right' : 'left'
  return ny >= 0 ? 'bottom' : 'top'
}

const place = (x: number, y: number, nx: number, ny: number, room: number, labelled?: boolean): PinPlace => ({
  x: round(x),
  y: round(y),
  side: sideOf(nx, ny),
  // Adding zero turns a negative zero into zero.
  nx: round(nx) + 0,
  ny: round(ny) + 0,
  room,
  ...(labelled === false ? { labelled } : {}),
})

/**
 * The pitches a rectangle needs along each of its sides, so its size can follow from its rows.
 * @param headers - the part's headers
 * @returns per side, the pitches its rows take
 */
function sideExtents(headers: PartHeader[]): Record<HeaderSide, number> {
  const used: Record<HeaderSide, number> = { left: 0, right: 0, top: 0, bottom: 0 }
  for (const header of headers) {
    if (!header.side) continue
    used[header.side] += (header.offset ?? 0) + (header.pins.length - 1) * (header.step ?? 1) + 1
  }
  return used
}

/**
 * Which way a polygon's corners run, as twice its signed area.
 * @param points - the corners in order
 * @returns a positive number when they run clockwise on the screen (y down), a negative one otherwise
 */
const doubledArea = (points: [number, number][]): number =>
  points.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % points.length]
    return sum + (x * nextY - nextX * y)
  }, 0)

/**
 * The body size and pin positions of a part, unrotated. Rows on one side of a rectangle follow each other in
 * file order; `offset` leaves that many pitches free before a row.
 * @param part - the part definition
 * @returns the box around the body, its outline, one place per pin and per control; the origin is the box's
 *   top left corner
 */
export function layoutPart(part: PartDefinition): PartLayout {
  const shape = part.outline?.shape ?? 'rect'
  let width: number
  let height: number
  let outline: LaidOutline
  let corners: [number, number][] = []
  if (shape === 'circle') {
    width = height = part.outline?.diameter ?? MIN_WIDTH
    outline = { shape, cx: width / 2, cy: width / 2, r: width / 2 }
  } else if (shape === 'polygon') {
    const raw = part.outline?.points ?? []
    const left = Math.min(...raw.map((p) => p[0]))
    const top = Math.min(...raw.map((p) => p[1]))
    corners = raw.map(([x, y]) => [round(x - left), round(y - top)])
    width = Math.max(...corners.map((p) => p[0]))
    height = Math.max(...corners.map((p) => p[1]))
    outline = { shape, points: corners }
  } else {
    const used = sideExtents(part.headers)
    width = part.outline?.width ?? Math.max(MIN_WIDTH, Math.max(used.top, used.bottom) + 1)
    height = part.outline?.height ?? Math.max(MIN_HEIGHT, Math.max(used.left, used.right) + 1)
    outline = { shape: 'rect' }
  }

  const pins: Record<string, PinPlace> = {}
  const next: Record<HeaderSide, number> = { left: 0, right: 0, top: 0, bottom: 0 }
  const clockwise = doubledArea(corners) >= 0
  for (const header of part.headers) {
    const step = header.step ?? 1
    const inset = header.inset ?? 0
    const count = header.pins.length
    if (header.side) {
      const side = header.side
      const [nx, ny] = SIDE_NORMALS[side]
      const start = next[side] + (header.offset ?? 0) + 1
      next[side] = start + (count - 1) * step
      header.pins.forEach((pin, i) => {
        const along = start + i * step
        if (side === 'left') pins[pin] = place(inset, along, nx, ny, step)
        else if (side === 'right') pins[pin] = place(width - inset, along, nx, ny, step)
        else if (side === 'top') pins[pin] = place(along, inset, nx, ny, step)
        else pins[pin] = place(along, height - inset, nx, ny, step)
      })
    } else if (header.edge !== undefined && corners.length) {
      const [ax, ay] = corners[header.edge % corners.length]
      const [bx, by] = corners[(header.edge + 1) % corners.length]
      const length = Math.hypot(bx - ax, by - ay) || 1
      const ux = (bx - ax) / length
      const uy = (by - ay) / length
      // Outwards is to the left of the way the corners run when they run clockwise on the screen.
      const nx = clockwise ? uy : -uy
      const ny = clockwise ? -ux : ux
      const start = header.offset === undefined ? (length - (count - 1) * step) / 2 : header.offset + 1
      header.pins.forEach((pin, i) => {
        const along = start + i * step
        pins[pin] = place(ax + ux * along - nx * inset, ay + uy * along - ny * inset, nx, ny, step)
      })
    } else if (header.arc) {
      const { from, to } = header.arc
      const radius = width / 2
      const span = (((to - from) % 360) + 360) % 360
      const each = count > 1 ? span / (count - 1) : 0
      const room = count > 1 ? round(2 * (radius - inset) * Math.sin((each * Math.PI) / 360)) : radius
      header.pins.forEach((pin, i) => {
        const angle = (from + i * each) * (Math.PI / 180)
        const nx = Math.sin(angle)
        const ny = -Math.cos(angle)
        pins[pin] = place(radius + nx * (radius - inset), radius + ny * (radius - inset), nx, ny, room)
      })
    } else if (header.at) {
      const [startX, startY] = header.at
      const [dx, dy] = VECTORS[header.direction ?? 'right']
      header.pins.forEach((pin, i) => {
        const x = startX + dx * i * step
        const y = startY + dy * i * step
        let [nx, ny] = header.exit && header.exit !== 'any' ? VECTORS[header.exit] : [0, 0]
        if (!header.exit) {
          // Away from the middle of the body, across the way the row runs.
          if (dx !== 0) ny = y >= height / 2 ? 1 : -1
          else nx = x >= width / 2 ? 1 : -1
        }
        pins[pin] = place(x, y, nx, ny, step)
      })
    }
  }
  for (const header of part.headers) {
    if (header.unlabelled) for (const pin of header.pins) pins[pin].labelled = false
  }
  const controls: Record<string, ControlPlace> = {}
  for (const control of Object.values(part.controls ?? {})) {
    controls[control.id] = { x: control.at[0], y: control.at[1] }
  }
  return { width, height, outline, pins, controls }
}

/**
 * A layout turned clockwise in quarter turns, the origin again at the top left corner of the turned box.
 * @param layout - the unrotated layout
 * @param rotation - degrees clockwise: 0, 90, 180 or 270
 * @returns the turned layout
 */
export function rotateLayout(layout: PartLayout, rotation: number): PartLayout {
  const turns = ((Math.round(rotation / 90) % 4) + 4) % 4
  let current = layout
  for (let i = 0; i < turns; i++) {
    const { height } = current
    const turn = (x: number, y: number): [number, number] => [round(height - y), round(x)]
    const pins: Record<string, PinPlace> = {}
    for (const [id, pin] of Object.entries(current.pins)) {
      const [x, y] = turn(pin.x, pin.y)
      pins[id] = place(x, y, -pin.ny, pin.nx, pin.room, pin.labelled)
    }
    const controls: Record<string, ControlPlace> = {}
    for (const [id, control] of Object.entries(current.controls)) {
      const [x, y] = turn(control.x, control.y)
      controls[id] = { x, y }
    }
    let outline = current.outline
    if (outline.shape === 'circle') {
      const [cx, cy] = turn(outline.cx, outline.cy)
      outline = { shape: 'circle', cx, cy, r: outline.r }
    } else if (outline.shape === 'polygon') {
      outline = { shape: 'polygon', points: outline.points.map(([x, y]) => turn(x, y)) }
    }
    current = { width: current.height, height: current.width, outline, pins, controls }
  }
  return current
}

/**
 * A layout mirrored left to right, as a part turned over would look. Flipping comes before turning.
 * @param layout - the unrotated layout
 * @returns the mirrored layout
 */
export function flipLayout(layout: PartLayout): PartLayout {
  const { width } = layout
  const pins: Record<string, PinPlace> = {}
  for (const [id, pin] of Object.entries(layout.pins)) {
    pins[id] = place(width - pin.x, pin.y, -pin.nx, pin.ny, pin.room, pin.labelled)
  }
  const controls: Record<string, ControlPlace> = {}
  for (const [id, control] of Object.entries(layout.controls)) {
    controls[id] = { x: round(width - control.x), y: control.y }
  }
  let outline = layout.outline
  if (outline.shape === 'polygon') {
    outline = { shape: 'polygon', points: outline.points.map(([x, y]) => [round(width - x), y]) }
  }
  return { ...layout, outline, pins, controls }
}

/**
 * Whether a point is inside a part's body.
 * @param layout - the part's layout
 * @param x - the point, in the layout's coordinates
 * @param y - the point, in the layout's coordinates
 * @param margin - how far outside the outline still counts as inside, in pin pitches
 * @returns true when the body covers the point
 */
export function insideOutline(layout: PartLayout, x: number, y: number, margin = 0): boolean {
  const { outline } = layout
  if (outline.shape === 'circle') return Math.hypot(x - outline.cx, y - outline.cy) <= outline.r + margin
  if (x < -margin || y < -margin || x > layout.width + margin || y > layout.height + margin) return false
  if (outline.shape === 'rect') return true
  const { points } = outline
  let inside = false
  let nearest = Infinity
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i]
    const [xj, yj] = points[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
    const lengthSquared = (xj - xi) ** 2 + (yj - yi) ** 2 || 1
    const t = Math.max(0, Math.min(1, ((x - xi) * (xj - xi) + (y - yi) * (yj - yi)) / lengthSquared))
    nearest = Math.min(nearest, Math.hypot(x - (xi + t * (xj - xi)), y - (yi + t * (yj - yi))))
  }
  return inside || nearest <= margin
}
