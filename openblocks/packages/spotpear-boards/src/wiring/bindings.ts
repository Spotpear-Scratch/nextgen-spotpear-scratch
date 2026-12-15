/**
 * What a diagram means for the program: which board pin each module pin lands on, which buses the wires imply and
 * which block packs the placed parts ask for. The Code tab's pin plan and the generator read this instead of pin
 * dropdowns and enable blocks when a project has a diagram.
 */
import { buildNets, membersOf, netAt, type NetPin, type Nets } from './nets'
import type { Catalogue, DerivedBus, Diagram, Net, PinBinding, RuleSet, WiringBindings } from './types'

/** What a pin drives a part with that only lights or not (a bare LED): the role of an LED module's signal pin. */
const SWITCHED_ROLE = 'digital.in'

/**
 * The pins a pin's line reaches when the resistors in the line are counted as part of the line.
 * @param nets - the diagram's nets
 * @param from - the pin the line starts at
 * @returns the pins on its net and on the far side of every resistor on the way, those of its own part left out
 */
function alongLine(nets: Nets, from: NetPin): NetPin[] {
  const seen = new Set<Net>()
  const out: NetPin[] = []
  const walk = (net: Net): void => {
    if (seen.has(net)) return
    seen.add(net)
    for (const m of membersOf(nets, net)) {
      if (m.instance === from.instance) continue
      out.push(m)
      if (m.part.element !== 'resistor') continue
      for (const id of Object.keys(m.part.pins)) if (id !== m.pin.id) walk(netAt(nets, `${m.instance.id}:${id}`))
    }
  }
  walk(netAt(nets, from.ref))
  return out
}

/**
 * Resolves a diagram against the programmable board (the first placed part of kind `board`).
 * @param diagram - the placed parts and wires
 * @param catalogue - the part definitions by id
 * @returns the board, one binding per pin of a part that carries a signal, the buses and the packs
 */
export function resolveBindings(diagram: Diagram, catalogue: Catalogue): WiringBindings {
  const nets = buildNets(diagram, catalogue)
  const board = diagram.parts.find((p) => catalogue[p.part]?.kind === 'board') ?? null
  const pins: PinBinding[] = []
  const landed = new Map<string, NetPin>()

  for (const p of nets.pins.values()) {
    if (p.part.kind === 'board' || p.pin.role === undefined) continue
    const onBoard = membersOf(nets, netAt(nets, p.ref)).filter(
      (m) => board !== null && m.instance.id === board.id && m.pin.caps !== undefined,
    )
    // A signal that reaches two processor pins has no single pin to program: leave it unbound.
    const target = onBoard.length === 1 ? onBoard[0] : null
    if (target) landed.set(p.ref, target)
    pins.push({
      instance: p.instance.id,
      pin: p.pin.id,
      role: p.pin.role,
      boardPin: target && {
        instance: target.instance.id,
        pin: target.pin.id,
        label: target.pin.label,
        gpio: target.pin.gpio ?? null,
        firmwareId: target.pin.firmwareId ?? null,
      },
    })
  }

  // A bare LED has no signal pin: the board pin at either end of its line switches it, through the resistor
  // that belongs in that line. It is bound under its plus pin whichever end that is, so a block that names the
  // LED still names it when it is turned round.
  for (const instance of diagram.parts) {
    const plus = nets.pins.get(`${instance.id}:${catalogue[instance.part]?.polarity?.plus ?? ''}`)
    const polarity = plus?.part.polarity
    if (!plus || !polarity?.seriesResistor || plus.pin.role !== undefined) continue
    const minus = nets.pins.get(`${instance.id}:${polarity.minus}`)
    const onBoard = [plus, minus].flatMap((end) =>
      end ? alongLine(nets, end).filter((m) => m.instance.id === board?.id && m.pin.caps !== undefined) : [],
    )
    const target = onBoard.length === 1 ? onBoard[0] : null
    pins.push({
      instance: instance.id,
      pin: plus.pin.id,
      role: SWITCHED_ROLE,
      boardPin: target && {
        instance: target.instance.id,
        pin: target.pin.id,
        label: target.pin.label,
        gpio: target.pin.gpio ?? null,
        firmwareId: target.pin.firmwareId ?? null,
      },
    })
  }

  const buses = new Map<string, DerivedBus>()
  // `roles` are the pins that make two parts one bus; a pin beyond them (MISO) is added to the bus when a part
  // has it.
  const join = (
    protocol: DerivedBus['protocol'],
    busPins: Record<string, string>,
    instance: string,
    roles: string[] = Object.keys(busPins),
  ): void => {
    const id = `${protocol}|${roles.map((role) => `${role}=${busPins[role]}`).join('|')}`
    const bus = buses.get(id)
    if (bus) {
      bus.parts.push(instance)
      Object.assign(bus.pins, busPins)
    } else buses.set(id, { protocol, pins: busPins, parts: [instance] })
  }
  for (const instance of diagram.parts) {
    const part = catalogue[instance.part]
    if (part?.kind !== 'module') continue
    const at = (role: string): string | undefined => {
      const pin = Object.values(part.pins).find((p) => p.role === role)
      return pin && landed.get(`${instance.id}:${pin.id}`)?.pin.id
    }
    const sda = at('i2c.sda')
    const scl = at('i2c.scl')
    if (sda && scl) join('i2c', { sda, scl }, instance.id)
    // The module's TX lands on the board pin that receives, and the other way round.
    const rx = at('uart.tx')
    const tx = at('uart.rx')
    if (rx && tx) join('uart', { tx, rx }, instance.id)
    // Every part of an SPI bus shares the clock and the line the board sends on; a display has no line back.
    const clk = at('spi.sck')
    const mosi = at('spi.mosi')
    const miso = at('spi.miso')
    if (clk && mosi) join('spi', miso ? { clk, mosi, miso } : { clk, mosi }, instance.id, ['clk', 'mosi'])
  }

  const packs: string[] = []
  for (const instance of diagram.parts) {
    const pack = catalogue[instance.part]?.pack
    if (pack && !packs.includes(pack)) packs.push(pack)
  }
  return { board: board?.id ?? null, pins, buses: [...buses.values()], packs }
}

/**
 * A signal role as a few capital letters for a pad's label: `i2c.sda` is "SDA" on both ends of the wire, while
 * a part's `uart.rx` is "TX" at the board, and a part's `digital.in` is "OUT" there.
 * @param role - a signal role (a key of the rule set's `signals`)
 * @param end - whose pad is labelled: the part that has the role, or the board pin wired to it
 * @param rules - the rule set, for the roles a role joins
 * @returns the short name
 */
export function signalName(role: string, end: 'part' | 'board', rules: RuleSet): string {
  const [family, last = family] = role.split('.')
  if (family === 'pwm') return 'PWM'
  if (family === 'onewire') return '1-WIRE'
  if (family === 'analog') return end === 'board' ? 'ADC' : 'ANALOG'
  if (end === 'part') return last.toUpperCase()
  const partner = Object.hasOwn(rules.signals, role) ? rules.signals[role].joins?.[0] : undefined
  if (partner) return (partner.split('.')[1] ?? partner).toUpperCase()
  if (family === 'digital') return last === 'in' ? 'OUT' : 'IN'
  return last.toUpperCase()
}

/**
 * What each pad is used for, as the wiring implies it: a part's pin by its role, a board pin by the role of the
 * part pin it is wired to, else by the function chosen for it.
 * @param diagram - the placed parts and wires
 * @param catalogue - the part definitions by id
 * @param rules - the rule set
 * @returns pin reference -> short function name, for the pads that have one
 */
export function pinFunctions(diagram: Diagram, catalogue: Catalogue, rules: RuleSet): Record<string, string> {
  const nets = buildNets(diagram, catalogue)
  const out: Record<string, string> = {}
  for (const p of nets.pins.values()) {
    if (p.pin.role !== undefined) {
      out[p.ref] = signalName(p.pin.role, 'part', rules)
    } else if (p.pin.caps !== undefined) {
      const role = membersOf(nets, netAt(nets, p.ref)).find((m) => m.pin.role !== undefined)?.pin.role
      const kept = p.instance.functions?.[p.pin.id]
      if (role !== undefined) out[p.ref] = signalName(role, 'board', rules)
      else if (kept !== undefined) out[p.ref] = kept.toUpperCase()
    }
  }
  return out
}
