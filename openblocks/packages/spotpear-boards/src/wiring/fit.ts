/**
 * Exchanging the board of a diagram (docs/design-board-switch.md decisions 4 and 5): every wire on a pad of the
 * old board moves to a pad of the new one that can carry what the parts on its net ask for; a wire that finds no
 * such pad is removed and the part's pin is remembered as unattached. A plug stays when the new board has the
 * same header with as many pins (its pads are then taken by the plug), and is removed otherwise.
 */
import { buildNets, netAt, pinAt, splitRef, type NetPin } from './nets'
import { joinPlug } from './plugs'
import type {
  Catalogue,
  Diagram,
  DiagramPart,
  DiagramUnattached,
  Level,
  PartDefinition,
  PartPin,
  RuleSet,
} from './types'

/** The diagram's instance id of the programmable board. */
export const BOARD_INSTANCE = 'board'

/** What `fitBoardWires` did. */
export interface BoardFit {
  /** The diagram with the new board; the same object when the board was already the chosen one. */
  diagram: Diagram
  /** Old pad -> new pad, for every pad of the old board whose wires moved. */
  pads: Map<string, string>
  /** The old board's pads that had a wire. */
  wired: Set<string>
  /** The parts' pins whose wire could not move (also added to the diagram's `unattached`). */
  unattached: DiagramUnattached[]
}

/** What a pad of the old board was used for, read from its net. */
interface Demand {
  pad: string
  kind: 'ground' | 'supply' | 'signal'
  volts?: number
  /** Capabilities the parts on the net ask of a signal pad. */
  needs: string[]
  /** The bus lines on the net (`SDA`, `TX`): a pad printed for that line is preferred. */
  lines: string[]
}

/**
 * The line a signal role names, for roles of a bus.
 * @param role - a module pin's role (`i2c.sda`)
 * @returns the line as a board prints it (`SDA`), or null for a role of no bus (`pwm.in`)
 */
const lineOf = (role: string): string | null => {
  const [bus, line] = role.split('.')
  return ['i2c', 'uart', 'spi'].includes(bus) && line ? line.toUpperCase() : null
}

const levelOfTag = (rules: RuleSet, tag: string): Level | undefined =>
  Object.hasOwn(rules.tags, tag) ? rules.tags[tag].level : undefined

/**
 * What the parts joined to a pad of the old board ask of the pad that replaces it.
 * @param pad - the old pad's id
 * @param pin - the old pad
 * @param net - the other pins of its net
 * @param rules - the rule set in force
 * @returns a ground, a supply of the pad's voltage, or a signal with the capabilities it needs
 */
const demandOf = (pad: string, pin: PartPin, net: NetPin[], rules: RuleSet): Demand => {
  if (pin.type === 'ground') return { pad, kind: 'ground', needs: [], lines: [] }
  if (pin.type === 'power-out') return { pad, kind: 'supply', volts: pin.volts, needs: [], lines: [] }
  const needs = new Set<string>()
  const lines = new Set<string>()
  for (const other of net) {
    const role = other.pin.role
    const line = role ? lineOf(role) : null
    if (line) lines.add(line)
    const need = role && Object.hasOwn(rules.signals, role) ? rules.signals[role].needs : undefined
    if (need) needs.add(need)
    else if (other.pin.type === 'analog') needs.add('adc')
  }
  if (!needs.size) needs.add('digital')
  return { pad, kind: 'signal', needs: [...needs].sort(), lines: [...lines] }
}

/**
 * The pads of the new board a demand may take, the best first: the pad of the same name, then the others in the
 * part's order; for a signal, a pad without a warning tag before one with.
 * @param demand - what is asked
 * @param board - the new board's part
 * @param taken - signal pads already given to another moved wire
 * @param rules - the rule set in force
 * @returns the pad ids
 */
const candidatesFor = (demand: Demand, board: PartDefinition, taken: Set<string>, rules: RuleSet): string[] => {
  const ids = Object.keys(board.pins)
  const ordered = ids.includes(demand.pad) ? [demand.pad, ...ids.filter((id) => id !== demand.pad)] : ids
  const fits = (id: string): boolean => {
    const pin = board.pins[id]
    if (demand.kind === 'ground') return pin.type === 'ground'
    if (demand.kind === 'supply') return pin.type === 'power-out' && pin.volts === demand.volts
    if (pin.type !== 'io' || taken.has(id)) return false
    const caps = pin.caps ?? []
    if (!demand.needs.every((need) => caps.includes(need) || (need === 'digital' && caps.length === 0))) return false
    return !(pin.tags ?? []).some((tag) => {
      const level = levelOfTag(rules, tag)
      return tag === 'board-use' || level === 'refuse' || level === 'error'
    })
  }
  const tagged = (id: string): boolean => (board.pins[id].tags ?? []).length > 0
  // A board whose bus lines sit on fixed pads prints them (`I2C SDA`): such a pad goes first for that line.
  const printedFor = (id: string): boolean => {
    const words = `${board.pins[id].note ?? ''} ${board.pins[id].label}`.toUpperCase().split(/[^A-Z0-9]+/)
    return demand.lines.some((line) => words.includes(line))
  }
  const matching = ordered.filter(fits)
  if (demand.kind !== 'signal') return matching
  const untagged = matching.filter((id) => !tagged(id))
  const rest = matching.filter(tagged)
  return [...untagged.filter(printedFor), ...rest.filter(printedFor), ...untagged, ...rest].filter(
    (id, i, all) => all.indexOf(id) === i,
  )
}

/** Scarce capabilities first, so a bus takes its pads before a plain signal takes one of them. */
const SCARCITY = ['i2c', 'spi', 'uart', 'adc', 'pwm', 'touch', 'digital']
const rank = (demand: Demand): number =>
  demand.kind === 'signal'
    ? Math.min(...demand.needs.map((n) => (SCARCITY.includes(n) ? SCARCITY.indexOf(n) : 0)))
    : -1

/**
 * Makes the diagram's board the one chosen in the editor: placed when missing, exchanged when another board is
 * there, its wires moved to pads that fit (decision 4) or removed with the part's pin remembered (decision 5).
 * @param diagram - the placed parts and wires, with the old board
 * @param catalogue - part definitions by id, the old and the new board's included
 * @param rules - the rule set in force
 * @param boardPartId - the chosen board's part id
 * @returns the new diagram, where each pad went and what was left unattached
 */
export function fitBoardWires(diagram: Diagram, catalogue: Catalogue, rules: RuleSet, boardPartId: string): BoardFit {
  const board = catalogue[boardPartId]
  const none: BoardFit = { diagram, pads: new Map(), wired: new Set(), unattached: [] }
  if (!board) return none
  const current = diagram.parts.find((p) => p.id === BOARD_INSTANCE)
  if (current?.part === boardPartId) return none
  if (!current) {
    const placed: DiagramPart = { id: BOARD_INSTANCE, part: boardPartId, name: board.name, x: 4, y: 3 }
    return { ...none, diagram: { ...diagram, parts: [placed, ...diagram.parts] } }
  }

  const oldBoard = catalogue[current.part]
  const onBoard = (ref: string): string | null => {
    const { instance, pin } = splitRef(ref)
    return instance === BOARD_INSTANCE ? pin : null
  }
  const wired = new Set<string>()
  for (const wire of diagram.wires) {
    for (const end of [wire.from, wire.to]) {
      const pad = onBoard(end)
      if (pad !== null) wired.add(pad)
    }
  }

  // A plug of the board stays when the new board has a header that fits; the pads it joins are not free.
  const swapped = diagram.parts.map((p) => (p === current ? { ...current, part: boardPartId } : p))
  const onBoardPlug = (plug: { part: string; into: { part: string } }): boolean =>
    plug.part === BOARD_INSTANCE || plug.into.part === BOARD_INSTANCE
  const plugs = (diagram.plugs ?? []).filter(
    (plug) => !onBoardPlug(plug) || !('reason' in joinPlug(plug, swapped, catalogue)),
  )
  const plugged = new Set<string>()
  for (const plug of plugs) {
    const join = joinPlug(plug, swapped, catalogue)
    if ('reason' in join) continue
    for (const end of join.pairs.flat()) {
      const pad = onBoard(end)
      if (pad !== null) plugged.add(pad)
    }
  }

  // Each wired pad's demand, read from the old diagram's nets.
  const pads = new Map<string, string>()
  if (oldBoard) {
    const nets = buildNets(diagram, catalogue)
    const demands: Demand[] = []
    for (const pad of wired) {
      if (!Object.hasOwn(oldBoard.pins, pad) || !nets.pins.has(`${BOARD_INSTANCE}:${pad}`)) continue
      const pin = oldBoard.pins[pad]
      const net = netAt(nets, `${BOARD_INSTANCE}:${pad}`)
        .pins.map((ref) => pinAt(nets, ref))
        .filter((p) => p.instance.id !== BOARD_INSTANCE)
      demands.push(demandOf(pad, pin, net, rules))
    }
    demands.sort((a, b) => rank(a) - rank(b) || (a.pad < b.pad ? -1 : 1))
    const taken = new Set<string>(plugged)
    for (const demand of demands) {
      const choices = candidatesFor(demand, board, taken, rules)
      if (!choices.length) continue
      const choice = choices[0]
      pads.set(demand.pad, choice)
      if (demand.kind === 'signal') taken.add(choice)
    }
  }

  const oldName = oldBoard ? oldBoard.name : current.name
  const unattached: DiagramUnattached[] = []
  const wires = diagram.wires.flatMap((wire) => {
    const from = onBoard(wire.from)
    const to = onBoard(wire.to)
    if (from === null && to === null) return [wire]
    const moved = { ...wire }
    delete moved.via // the route was drawn for the old board's pads
    if (from !== null) {
      const pad = pads.get(from)
      if (pad === undefined) {
        if (to === null) unattached.push({ pin: wire.to, was: from, board: oldName })
        return []
      }
      moved.from = `${BOARD_INSTANCE}:${pad}`
    }
    if (to !== null) {
      const pad = pads.get(to)
      if (pad === undefined) {
        if (from === null) unattached.push({ pin: wire.from, was: to, board: oldName })
        return []
      }
      moved.to = `${BOARD_INSTANCE}:${pad}`
    }
    return [moved]
  })

  const renamed = oldBoard && current.name !== oldBoard.name
  // What the pins were kept for belongs to the board that leaves.
  const { functions, ...kept } = current // eslint-disable-line @typescript-eslint/no-unused-vars -- left out on purpose
  const exchanged: DiagramPart = { ...kept, part: boardPartId, name: renamed ? current.name : board.name }
  delete exchanged.version
  if (board.version) exchanged.version = board.version
  // A pin wired again, or whose part was removed, is no longer worth a warning.
  const instances = new Set(diagram.parts.map((p) => p.id))
  const rewired = new Set(wires.flatMap((w) => [w.from, w.to]))
  const remembered = [...(diagram.unattached ?? []), ...unattached].filter(
    (entry, i, all) =>
      all.findIndex((other) => other.pin === entry.pin) === i &&
      instances.has(splitRef(entry.pin).instance) &&
      !rewired.has(entry.pin),
  )
  const next: Diagram = {
    ...diagram,
    parts: diagram.parts.map((p) => (p === current ? exchanged : p)),
    wires,
  }
  if (plugs.length) next.plugs = plugs
  else delete next.plugs
  if (remembered.length) next.unattached = remembered
  else delete next.unattached
  return { diagram: next, pads, wired, unattached }
}
