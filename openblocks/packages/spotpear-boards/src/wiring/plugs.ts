/**
 * Parts plugged into another part's socket (docs/design-kits.md decision 6): the micro:bit's edge connector in
 * the Pybit's socket. A plug joins the two headers pin for pin by position, the first pin of one to the first of
 * the other, as if each pair were a wire; a socket contact the socket's part leaves unconnected (`nc`) joins
 * nothing. The plugged part is drawn in the socket, so where it is follows from where the socket is.
 */
import { flipLayout, layoutPart, rotateLayout, type PartLayout } from './geometry'
import type { Catalogue, Diagram, DiagramPart, DiagramPlug, PartDefinition, PartHeader } from './types'

/** A plug the diagram's parts can make: the pin references it joins, in pairs. */
export interface PlugJoin {
  plug: DiagramPlug
  pairs: [string, string][]
}

/** What a plug cannot do: a part or header is not there, or the two headers have different numbers of pins. */
export interface PlugProblem {
  plug: DiagramPlug
  reason: 'missing' | 'count'
}

/**
 * A part's layout as it is placed (`placedLayout` of route.ts, which imports the nets and so this module).
 * @param part - the part definition
 * @param instance - its turn and flip
 * @returns the layout in the instance's own coordinates
 */
const placedLayout = (part: PartDefinition, instance: Pick<DiagramPart, 'rotation' | 'flip'>): PartLayout => {
  const flat = layoutPart(part)
  return rotateLayout(instance.flip ? flipLayout(flat) : flat, instance.rotation ?? 0)
}

const headerOf = (part: PartDefinition | undefined, id: string): PartHeader | undefined =>
  part?.headers.find((header) => header.id === id)

/**
 * The pins a plug joins.
 * @param plug - one of the diagram's plugs
 * @param parts - the diagram's placed parts
 * @param catalogue - the part definitions by id
 * @returns the pairs of pin references, or why the plug cannot be made
 */
export function joinPlug(
  plug: DiagramPlug,
  parts: readonly DiagramPart[],
  catalogue: Catalogue,
): PlugJoin | PlugProblem {
  const plugged = parts.find((p) => p.id === plug.part)
  const host = parts.find((p) => p.id === plug.into.part)
  const pluggedPart = plugged && catalogue[plugged.part]
  const hostPart = host && catalogue[host.part]
  const edge = headerOf(pluggedPart, plug.header)
  const socket = headerOf(hostPart, plug.into.header)
  if (!pluggedPart || !hostPart || !edge || !socket) return { plug, reason: 'missing' }
  if (edge.pins.length !== socket.pins.length) return { plug, reason: 'count' }
  const pairs: [string, string][] = []
  edge.pins.forEach((pinId, i) => {
    const socketPin = socket.pins[i]
    if (pluggedPart.pins[pinId].type === 'nc' || hostPart.pins[socketPin].type === 'nc') return
    pairs.push([`${plug.part}:${pinId}`, `${plug.into.part}:${socketPin}`])
  })
  return { plug, pairs }
}

/**
 * The part a plugged part sits in, following the sockets to the part that is plugged into nothing: the one to
 * move when the plugged part is dragged.
 * @param diagram - the placed parts and their plugs
 * @param id - an instance id
 * @returns the instance at the end of the chain; `id` itself when it is plugged into nothing
 */
export function plugHost(diagram: Diagram, id: string): string {
  let at = id
  for (let steps = 0; steps <= (diagram.plugs ?? []).length; steps++) {
    const plug = (diagram.plugs ?? []).find((p) => p.part === at)
    if (!plug) return at
    at = plug.into.part
  }
  return at
}

const ROTATIONS = [0, 90, 180, 270]
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6

/**
 * Puts every plugged part in its socket: it takes the turn (and the flip) that makes its header run the same way
 * as the socket, the socket part's own first, and is moved so that the first pins of the two headers meet. The
 * position, turn and flip saved for a plugged part are replaced by these; a part is moved by moving its socket.
 * A plug that cannot be made leaves its part where it is.
 * @param diagram - the placed parts and their plugs
 * @param catalogue - the part definitions by id
 * @returns the diagram with the plugged parts placed; the same object when none had to move
 */
export function placePlugged(diagram: Diagram, catalogue: Catalogue): Diagram {
  const plugs = diagram.plugs ?? []
  if (!plugs.length) return diagram
  const parts = [...diagram.parts]
  const done = new Set<string>()
  const place = (plug: DiagramPlug, depth: number): void => {
    if (done.has(plug.part) || depth > plugs.length) return
    done.add(plug.part)
    // The socket's part first, when it sits in a socket itself.
    const outer = plugs.find((p) => p.part === plug.into.part)
    if (outer) place(outer, depth + 1)
    const index = parts.findIndex((p) => p.id === plug.part)
    const host = parts.find((p) => p.id === plug.into.part)
    const pluggedPart = index >= 0 ? catalogue[parts[index].part] : undefined
    const hostPart = host && catalogue[host.part]
    const edge = headerOf(pluggedPart, plug.header)
    const socket = headerOf(hostPart, plug.into.header)
    if (!host || !hostPart || !pluggedPart || !edge || !socket || !edge.pins.length || !socket.pins.length) return
    const hostLayout = placedLayout(hostPart, host)
    const socketFirst = hostLayout.pins[socket.pins[0]]
    const socketLast = hostLayout.pins[socket.pins[socket.pins.length - 1]]
    const runs = (layout: PartLayout): boolean => {
      const first = layout.pins[edge.pins[0]]
      const last = layout.pins[edge.pins[edge.pins.length - 1]]
      const [ax, ay] = [last.x - first.x, last.y - first.y]
      const [bx, by] = [socketLast.x - socketFirst.x, socketLast.y - socketFirst.y]
      // The same way: parallel (no cross product) and not opposed.
      return near(ax * by - ay * bx, 0) && ax * bx + ay * by >= 0
    }
    const flip = Boolean(host.flip)
    const choices = [flip, !flip].flatMap((f) =>
      [host.rotation ?? 0, ...ROTATIONS].map((rotation) => ({ rotation, flip: f })),
    )
    const chosen = choices.find((c) => runs(placedLayout(pluggedPart, { ...parts[index], ...c }))) ?? {
      rotation: host.rotation ?? 0,
      flip,
    }
    const layout = placedLayout(pluggedPart, { ...parts[index], ...chosen })
    const first = layout.pins[edge.pins[0]]
    const next: DiagramPart = {
      ...parts[index],
      x: Math.round((host.x + socketFirst.x - first.x) * 1000) / 1000,
      y: Math.round((host.y + socketFirst.y - first.y) * 1000) / 1000,
    }
    if (chosen.rotation) next.rotation = chosen.rotation
    else delete next.rotation
    if (chosen.flip) next.flip = true
    else delete next.flip
    const before = parts[index]
    const same =
      before.x === next.x &&
      before.y === next.y &&
      (before.rotation ?? 0) === (next.rotation ?? 0) &&
      Boolean(before.flip) === Boolean(next.flip)
    if (!same) parts[index] = next
  }
  for (const plug of plugs) place(plug, 0)
  return parts.some((p, i) => p !== diagram.parts[i]) ? { ...diagram, parts } : diagram
}
