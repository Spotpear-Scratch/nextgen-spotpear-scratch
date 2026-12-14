/**
 * Where a part's pins sit, computed from its headers: a drawing needs no artwork and no hand-placed coordinates.
 * Units are pin pitches (one unit = the distance between two pads); the renderer scales them.
 */
import type { HeaderSide, PartDefinition } from './types'

export interface PinPlace {
  x: number
  y: number
  /** The edge of the body the pad sits on, after rotation. */
  side: HeaderSide
}

export interface PartLayout {
  width: number
  height: number
  pins: Record<string, PinPlace>
}

/** Room for a label on each side and the part's name between them. */
const MIN_WIDTH = 7
const MIN_HEIGHT = 4

const SIDES_CLOCKWISE: HeaderSide[] = ['top', 'right', 'bottom', 'left']

/**
 * The body size and pin positions of a part, unrotated. Headers on one side follow each other in file order;
 * a header's `offset` leaves that many pads free before it.
 * @param part - the part definition
 * @returns the body size and one place per pin, the origin at the body's top left corner
 */
export function layoutPart(part: PartDefinition): PartLayout {
  const used: Record<HeaderSide, number> = { left: 0, right: 0, top: 0, bottom: 0 }
  const slots: { pin: string; side: HeaderSide; index: number }[] = []
  for (const header of part.headers) {
    used[header.side] += header.offset ?? 0
    for (const pin of header.pins) {
      slots.push({ pin, side: header.side, index: used[header.side] })
      used[header.side] += 1
    }
  }
  const width = Math.max(MIN_WIDTH, Math.max(used.top, used.bottom) + 1)
  const height = Math.max(MIN_HEIGHT, Math.max(used.left, used.right) + 1)
  const pins: Record<string, PinPlace> = {}
  for (const { pin, side, index } of slots) {
    if (side === 'left') pins[pin] = { x: 0, y: index + 1, side }
    else if (side === 'right') pins[pin] = { x: width, y: index + 1, side }
    else if (side === 'top') pins[pin] = { x: index + 1, y: 0, side }
    else pins[pin] = { x: index + 1, y: height, side }
  }
  return { width, height, pins }
}

/**
 * A layout turned clockwise in quarter turns, the origin again at the top left corner of the turned body.
 * @param layout - the unrotated layout
 * @param rotation - degrees clockwise: 0, 90, 180 or 270
 * @returns the turned layout
 */
export function rotateLayout(layout: PartLayout, rotation: number): PartLayout {
  const turns = ((Math.round(rotation / 90) % 4) + 4) % 4
  let current = layout
  for (let i = 0; i < turns; i++) {
    const pins: Record<string, PinPlace> = {}
    for (const [id, place] of Object.entries(current.pins)) {
      pins[id] = {
        x: current.height - place.y,
        y: place.x,
        side: SIDES_CLOCKWISE[(SIDES_CLOCKWISE.indexOf(place.side) + 1) % 4],
      }
    }
    current = { width: current.height, height: current.width, pins }
  }
  return current
}
