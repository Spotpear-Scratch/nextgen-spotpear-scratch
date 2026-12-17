/**
 * Electrical nets of a diagram: pins joined by wires, by a plug (a board in a socket, pin for pin) and pins a part
 * joins inside itself (several GND pads, a breadboard rail), are one node. Checks run on nets, so a short through an intermediate part is still a short.
 */
import { resolvePart } from './params'
import { joinPlug, type PlugProblem } from './plugs'
import type { Catalogue, Diagram, DiagramPart, Net, PartDefinition, PartPin } from './types'

/** A pin of a placed part with everything the checks read. */
export interface NetPin {
  ref: string
  instance: DiagramPart
  /** The part with this instance's parameters filled in. */
  part: PartDefinition
  pin: PartPin
  /** Index of the pin's internal group in its part, or -1. */
  group: number
}

export interface Nets {
  /** Every pin of every placed part the catalogue knows, by reference. */
  pins: Map<string, NetPin>
  /** Nets with at least two pins, and single pins too, in a stable order. */
  nets: Net[]
  /** Pin reference -> its net. */
  netOf: Map<string, Net>
  /** Instances whose part the catalogue does not have. */
  missingParts: DiagramPart[]
  /** Wires with an end that names no known pin. */
  danglingWires: string[]
  /** Plugs that cannot be made: a part or header is not there, or the two headers do not have as many pins. */
  badPlugs: PlugProblem[]
}

/**
 * Splits `<instance>:<pin>`.
 * @param ref - a pin reference
 * @returns the two halves
 */
export function splitRef(ref: string): { instance: string; pin: string } {
  const colon = ref.indexOf(':')
  return { instance: ref.slice(0, colon), pin: ref.slice(colon + 1) }
}

/**
 * A pin of the diagram by reference.
 * @param nets - the diagram's nets
 * @param ref - `<instance>:<pin>`, a reference the nets were built with
 * @returns that pin with its part and instance
 * @throws {Error} when the nets have no such pin
 */
export function pinAt(nets: Nets, ref: string): NetPin {
  const pin = nets.pins.get(ref)
  if (!pin) throw new Error(`pinAt: no pin "${ref}" in the diagram's nets`)
  return pin
}

/**
 * The net a pin belongs to.
 * @param nets - the diagram's nets
 * @param ref - `<instance>:<pin>`, a reference the nets were built with
 * @returns every pin joined to it, itself included
 * @throws {Error} when the nets have no such pin
 */
export function netAt(nets: Nets, ref: string): Net {
  const net = nets.netOf.get(ref)
  if (!net) throw new Error(`netAt: no pin "${ref}" in the diagram's nets`)
  return net
}

/**
 * The pins of a net with their parts.
 * @param nets - the diagram's nets
 * @param net - one of their nets
 * @returns one entry per pin
 */
export const membersOf = (nets: Nets, net: Net): NetPin[] => net.pins.map((ref) => pinAt(nets, ref))

/**
 * Builds the nets of a diagram.
 * @param diagram - the placed parts and wires
 * @param catalogue - the part definitions by id
 * @returns the pins, the nets and what could not be resolved
 */
export function buildNets(diagram: Diagram, catalogue: Catalogue): Nets {
  const pins = new Map<string, NetPin>()
  const missingParts: DiagramPart[] = []
  const parent = new Map<string, string>()
  const find = (ref: string): string => {
    let root = ref
    while ((parent.get(root) ?? root) !== root) root = parent.get(root) ?? root
    let node = ref
    while ((parent.get(node) ?? root) !== root) {
      const next = parent.get(node) ?? root
      parent.set(node, root)
      node = next
    }
    return root
  }
  const union = (a: string, b: string): void => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb)
  }

  for (const instance of diagram.parts) {
    const definition = catalogue[instance.part]
    if (!definition) {
      missingParts.push(instance)
      continue
    }
    const part = resolvePart(definition, instance.config)
    for (const pin of Object.values(part.pins)) {
      const ref = `${instance.id}:${pin.id}`
      const group = (part.internal ?? []).findIndex((g) => g.includes(pin.id))
      pins.set(ref, { ref, instance, part, pin, group })
      parent.set(ref, ref)
    }
    for (const group of part.internal ?? []) {
      for (const pinId of group.slice(1)) union(`${instance.id}:${group[0]}`, `${instance.id}:${pinId}`)
    }
  }
  const danglingWires: string[] = []
  for (const wire of diagram.wires) {
    if (pins.has(wire.from) && pins.has(wire.to)) union(wire.from, wire.to)
    else danglingWires.push(wire.id)
  }
  const badPlugs: PlugProblem[] = []
  for (const plug of diagram.plugs ?? []) {
    const join = joinPlug(plug, diagram.parts, catalogue)
    if ('reason' in join) badPlugs.push(join)
    else for (const [a, b] of join.pairs) if (pins.has(a) && pins.has(b)) union(a, b)
  }

  const members = new Map<string, string[]>()
  for (const ref of pins.keys()) {
    const root = find(ref)
    const list = members.get(root)
    if (list) list.push(ref)
    else members.set(root, [ref])
  }
  const nets: Net[] = []
  const netOf = new Map<string, Net>()
  for (const refs of members.values()) {
    refs.sort()
    const net: Net = { id: refs[0], pins: refs }
    nets.push(net)
    for (const ref of refs) netOf.set(ref, net)
  }
  nets.sort((a, b) => (a.id < b.id ? -1 : 1))
  return { pins, nets, netOf, missingParts, danglingWires, badPlugs }
}
