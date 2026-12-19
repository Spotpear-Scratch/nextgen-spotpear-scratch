/**
 * The electrical checker (docs/design-wiring.md). Parts state facts (pin types, voltages, signal roles); a rule
 * set holds a type-against-type matrix, the signal partners, the levels of the named checks and the pin tags;
 * this module derives the findings. Checks run on whole nets, so a wire is judged by everything it would join.
 *
 * `checkConnection` answers "may this wire be drawn" (a `refuse` finding says no, with the reason for the toast),
 * `checkDiagram` lists every finding of a diagram, including the ones that only block an upload (`error`).
 *
 * A fact the parts do not state (no `tolerates`, no `current`) yields no finding: unknown is neither a pass nor a
 * failure, and a diagram without findings is not a promise that the circuit is safe.
 */
import { buildNets, membersOf, netAt, pinAt, type NetPin, type Nets } from './nets'
import { paramValue } from './params'
import type {
  Catalogue,
  CheckName,
  Diagram,
  DiagramUnattached,
  Level,
  MatrixRule,
  Net,
  PinType,
  RuleSet,
  SignalRule,
  Verdict,
} from './types'
import { RULES_VERSION } from './types'

const SEVERITY: Record<Level, number> = { refuse: 0, error: 1, warning: 2, info: 3 }

/** The levels of the named checks when a rule set says nothing. */
const CHECK_LEVELS: Record<CheckName, Level> = {
  voltage: 'refuse',
  undervoltage: 'warning',
  'rail-current': 'warning',
  'unpowered-part': 'error',
  'must-connect': 'error',
  'i2c-address-clash': 'error',
  'i2c-pullup': 'info',
  'reserved-pin': 'warning',
  capability: 'refuse',
  'signal-clash': 'refuse',
  'reversed-polarity': 'warning',
  'series-resistor': 'warning',
  'pullup-voltage': 'warning',
}

/** Protections no rule set can lower or switch off: a downloaded catalogue must not be able to allow a short. */
const PROTECTED_CHECKS: readonly CheckName[] = ['voltage']
const PROTECTED_MATRIX: MatrixRule[] = [
  {
    a: 'power-out',
    b: 'ground',
    level: 'refuse',
    code: 'SHORT-CIRCUIT',
    message: '{a} is a power supply and {b} is ground. Joining them is a short circuit.',
  },
  {
    a: 'power-out',
    b: 'power-out',
    level: 'refuse',
    code: 'SUPPLY-CLASH',
    message: '{a} and {b} are both power supplies. Joining two supplies can damage them.',
  },
]
const PROTECTED_CODES: ReadonlySet<string> = new Set([...PROTECTED_MATRIX.map((rule) => rule.code), 'OVER-VOLTAGE'])

const pairKey = (a: PinType, b: PinType): string => (a < b ? `${a}|${b}` : `${b}|${a}`)

/**
 * Several rule sets as one: a later set replaces a matrix cell, a signal, a check level or a tag of an earlier
 * one. The built-in protections are applied on top by the checker, whatever the sets say.
 * @param sets - rule sets, the most general first
 * @returns the merged rule set
 */
export function mergeRuleSets(sets: readonly RuleSet[]): RuleSet {
  const cells = new Map<string, MatrixRule>()
  const merged: RuleSet = {
    rules: RULES_VERSION,
    id: sets.map((s) => s.id).join('+'),
    matrix: [],
    signals: {},
    checks: {},
    tags: {},
  }
  for (const set of sets) {
    for (const rule of set.matrix) cells.set(pairKey(rule.a, rule.b), rule)
    Object.assign(merged.signals, set.signals)
    Object.assign(merged.checks, set.checks)
    Object.assign(merged.tags, set.tags)
  }
  merged.matrix = [...cells.values()]
  return merged
}

interface Context {
  nets: Nets
  rules: RuleSet
  matrix: Map<string, MatrixRule>
}

const makeContext = (nets: Nets, rules: RuleSet): Context => {
  const matrix = new Map<string, MatrixRule>()
  for (const rule of [...rules.matrix, ...PROTECTED_MATRIX]) matrix.set(pairKey(rule.a, rule.b), rule)
  return { nets, rules, matrix }
}

/**
 * The level a named check runs at, or null when the rule set switches it off.
 * @param rules - the rule set
 * @param check - the check's name
 * @returns the level, or null
 */
const levelOf = (rules: RuleSet, check: CheckName): Level | null => {
  if (PROTECTED_CHECKS.includes(check)) return CHECK_LEVELS[check]
  const set = rules.checks[check]
  if (set === 'off') return null
  return set ?? CHECK_LEVELS[check]
}

/**
 * A pin as a message names it: the instance's name and the printed label (`Servo 1 GND`).
 * @param p - a pin of the diagram
 * @returns what to call it in a message
 */
const nameOf = (p: NetPin): string => `${p.instance.name} ${p.pin.label}`

/**
 * The checker's own sentences (a rule set brings those of its matrix and tags). `{a}` and `{b}` are pins as
 * `nameOf` names them; a translation is looked up by the sentence (`Verdict.template`).
 */
const SENTENCES = {
  notConnectable: '{a} must stay unconnected. {a.note}',
  clashSame: '{a} and {b} are both {a.role}: only one may be on a wire. {hint}',
  clashDifferent: '{a} is {a.role} and {b} is {b.role}: they cannot share a wire. {hint}',
  overVoltage: '{a} puts {a.volts} V on this wire, but {b} only tolerates {b.limit} V.',
  underVoltage: '{b} needs at least {b.min} V, but {a} supplies {a.volts} V. It may not work.',
  noCapability: '{b} cannot do {cap}, which {a} needs. Pick a pin that can.',
  inputOnly: '{b} is an input-only pin and cannot drive {a}.',
  pinKept: '{b} is kept for {kept}, but {a} needs {cap}. Change what the pin is for, or pick another pin.',
  unpowered: '{a.part} has no power: {a} is not connected to a supply.',
  noGround: '{a} is not connected to ground. Every part needs a ground wire back to the board.',
  mustConnect: '{a} is not connected.',
  addressClash:
    '{a.part} and {b.part} both use address {address} on this I2C bus. Change one address or use another bus.',
  noPullup:
    'No part on this I2C bus says it has pull-up resistors. If the parts are not found, add 4.7 kΩ pull-ups on SDA and SCL.',
  pullupVoltage:
    '{a.part} pulls this wire up to {volts} V, but {b} only tolerates {b.limit} V. Feed {a.part} from a supply of {b.limit} V or less.',
  reversed: '{part} is the wrong way round: {plus} is on ground and {minus} is on {source}. Turn it round.',
  noSeriesResistor:
    '{part} is wired straight from {source} to ground. Without a resistor in its line it takes too much current: put a resistor (220 Ω to 1 kΩ) between them.',
  railCurrent:
    'The parts on {a} can draw {load} mA, but it supplies about {limit} mA. Give them their own power supply.',
  missingPart: '{part} uses a part ({id}) that is not in the catalogue. Replace it or remove it.',
  danglingWire: 'A wire ends on a pin that no longer exists. Remove the wire or connect it again.',
  plugMismatch: '{a.part} does not fit into {b.part}: the connector and the socket do not match.',
  notWired: '{part} is not wired yet.',
  unattached: '{a} lost its wire when the board was changed: it was on {was} of the {board}. Wire it again.',
  unknownPin: 'A wire needs a pin at both ends.',
  samePin: 'A wire needs two different pins.',
  alreadyJoined: '{a} and {b} are already connected.',
} as const

/**
 * Puts values into a sentence: `{a.volts}` becomes `values['a.volts']`; a placeholder without a value stays.
 * @param template - the sentence with placeholders
 * @param values - placeholder -> text
 * @returns the sentence
 */
export const fillTemplate = (template: string, values: Record<string, string>): string =>
  template.replace(/\{([a-zA-Z.]+)\}/g, (whole, key: string) => values[key] ?? whole).trim()
const fill = fillTemplate

/**
 * Every sentence a finding can be made from under a rule set, and every hint it can carry: what a translation
 * has to cover.
 * @param rules - the rule set in force
 * @returns the sentences, without duplicates
 */
export function findingSentences(rules: RuleSet): string[] {
  const out = new Set<string>(Object.values(SENTENCES))
  for (const rule of [...rules.matrix, ...PROTECTED_MATRIX]) out.add(rule.message)
  for (const tag of Object.values(rules.tags)) out.add(tag.message)
  for (const signal of Object.values(rules.signals)) if (signal.hint) out.add(signal.hint)
  return [...out]
}

const pinValues = (prefix: string, p: NetPin): Record<string, string> => {
  const values: Record<string, string> = { [prefix]: nameOf(p), [`${prefix}.part`]: p.instance.name }
  if (p.pin.volts !== undefined) values[`${prefix}.volts`] = String(p.pin.volts)
  if (p.pin.role !== undefined) values[`${prefix}.role`] = p.pin.role
  if (p.pin.note !== undefined) values[`${prefix}.note`] = p.pin.note
  return values
}

const verdict = (
  code: string,
  level: Level,
  template: string,
  pins: NetPin[],
  values: Record<string, string>,
): Verdict => ({
  code,
  level,
  message: fill(template, values),
  template,
  pins: pins.map((p) => p.ref),
  parts: [...new Set(pins.map((p) => p.instance.id))],
  values,
})

/**
 * Two pins a part joins inside itself are one node by design: nothing to check between them.
 * @param a - one pin
 * @param b - another pin
 * @returns whether they are the same node
 */
const joinedInside = (a: NetPin, b: NetPin): boolean =>
  a.instance.id === b.instance.id && a.group >= 0 && a.group === b.group

const signalOf = (rules: RuleSet, role: string): SignalRule => rules.signals[role] ?? {}

/**
 * Whether two signal roles may share a net: the same role when it is shared, or roles that list each other.
 * @param rules - the rule set
 * @param a - one role
 * @param b - another role
 * @returns whether a net may carry both
 */
const rolesAgree = (rules: RuleSet, a: string, b: string): boolean => {
  if (a === b) return signalOf(rules, a).shared !== false
  return (signalOf(rules, a).joins ?? []).includes(b) || (signalOf(rules, b).joins ?? []).includes(a)
}

const DRIVING: readonly PinType[] = ['power-out', 'out', 'io']

/**
 * The findings of one net that hold as soon as its pins are joined: type conflicts, signal conflicts, voltages,
 * capabilities and tagged pins.
 * @param net - one net of the diagram
 * @param ctx - the diagram's nets and the rules
 * @returns the findings, unsorted
 */
function checkNet(net: Net, ctx: Context): Verdict[] {
  const { rules } = ctx
  const members = membersOf(ctx.nets, net)
  if (members.length < 2) return []
  const out: Verdict[] = []

  // Pads a part joins inside itself are one node: one of them stands for the group in the pair checks.
  const nodes = members.filter((m, i) => !members.slice(0, i).some((earlier) => joinedInside(earlier, m)))
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const p = nodes[i]
      const q = nodes[j]
      if (p.pin.type === 'nc' || q.pin.type === 'nc') {
        const nc = p.pin.type === 'nc' ? p : q
        const other = nc === p ? q : p
        out.push(
          verdict('NOT-CONNECTABLE', 'refuse', SENTENCES.notConnectable, [nc, other], {
            ...pinValues('b', other),
            ...pinValues('a', nc),
            'a.note': nc.pin.note ?? '',
          }),
        )
        continue
      }
      const signalLevel = levelOf(rules, 'signal-clash')
      if (signalLevel && p.pin.role && q.pin.role && !rolesAgree(rules, p.pin.role, q.pin.role)) {
        const hint = signalOf(rules, p.pin.role).hint ?? signalOf(rules, q.pin.role).hint ?? ''
        const template = p.pin.role === q.pin.role ? SENTENCES.clashSame : SENTENCES.clashDifferent
        out.push(
          verdict('SIGNAL-CLASH', signalLevel, template, [p, q], {
            ...pinValues('a', p),
            ...pinValues('b', q),
            hint,
          }),
        )
        continue
      }
      const rule = ctx.matrix.get(pairKey(p.pin.type, q.pin.type))
      if (rule) {
        const [a, b] = p.pin.type === rule.a ? [p, q] : [q, p]
        out.push(verdict(rule.code, rule.level, rule.message, [a, b], { ...pinValues('a', a), ...pinValues('b', b) }))
      }
    }
  }

  const drivers = members.filter((m) => m.pin.volts !== undefined && DRIVING.includes(m.pin.type))
  for (const m of members) {
    const limit = m.pin.tolerates ?? m.pin.needs?.[1]
    if (limit === undefined) continue
    const worst = drivers
      .filter((d) => d !== m && !joinedInside(d, m))
      .sort((a, b) => (b.pin.volts ?? 0) - (a.pin.volts ?? 0))
      .at(0)
    if (worst && (worst.pin.volts ?? 0) > limit) {
      out.push(
        verdict('OVER-VOLTAGE', CHECK_LEVELS.voltage, SENTENCES.overVoltage, [worst, m], {
          ...pinValues('a', worst),
          ...pinValues('b', m),
          'b.limit': String(limit),
        }),
      )
    }
  }
  const underLevel = levelOf(rules, 'undervoltage')
  const supplies = members.filter((m) => m.pin.type === 'power-out' && m.pin.volts !== undefined)
  if (underLevel && supplies.length) {
    const best = supplies.sort((a, b) => (b.pin.volts ?? 0) - (a.pin.volts ?? 0))[0]
    for (const m of members) {
      if (m.pin.type !== 'power-in' || !m.pin.needs || (best.pin.volts ?? 0) >= m.pin.needs[0]) continue
      out.push(
        verdict('UNDER-VOLTAGE', underLevel, SENTENCES.underVoltage, [best, m], {
          ...pinValues('a', best),
          ...pinValues('b', m),
          'b.min': String(m.pin.needs[0]),
        }),
      )
    }
  }

  const capabilityLevel = levelOf(rules, 'capability')
  if (capabilityLevel) {
    const boardPins = members.filter((m) => m.part.kind === 'board' && m.pin.caps !== undefined)
    for (const m of members) {
      if (!m.pin.role || m.part.kind === 'board') continue
      const cap = signalOf(rules, m.pin.role).needs
      for (const b of boardPins) {
        if (cap && !(b.pin.caps ?? []).includes(cap)) {
          out.push(
            verdict('NO-CAPABILITY', capabilityLevel, SENTENCES.noCapability, [m, b], {
              ...pinValues('a', m),
              ...pinValues('b', b),
              cap,
            }),
          )
        } else if (m.pin.type === 'in' && (b.pin.type === 'in' || b.pin.type === 'analog')) {
          out.push(
            verdict('INPUT-ONLY-PIN', capabilityLevel, SENTENCES.inputOnly, [m, b], {
              ...pinValues('a', m),
              ...pinValues('b', b),
            }),
          )
        }
      }
    }
  }

  const reservedLevel = levelOf(rules, 'reserved-pin')
  if (reservedLevel) {
    for (const b of members) {
      const kept = b.part.kind === 'board' ? b.instance.functions?.[b.pin.id] : undefined
      if (kept === undefined) continue
      for (const m of members) {
        const cap = m.pin.role && m.part.kind !== 'board' ? signalOf(rules, m.pin.role).needs : undefined
        if (cap === undefined || cap === kept) continue
        out.push(
          verdict('PIN-KEPT', reservedLevel, SENTENCES.pinKept, [m, b], {
            ...pinValues('a', m),
            ...pinValues('b', b),
            cap,
            kept,
          }),
        )
      }
    }
  }

  for (const m of members) {
    if (!m.pin.tags || !members.some((other) => other.instance.id !== m.instance.id)) continue
    for (const tag of m.pin.tags) {
      if (!Object.hasOwn(rules.tags, tag)) continue
      const rule = rules.tags[tag]
      out.push(verdict(rule.code, rule.level, rule.message, [m], pinValues('a', m)))
    }
  }
  return out
}

const key = (v: Verdict): string => `${v.code}|${[...v.pins].sort().join(',')}`

const sorted = (verdicts: Verdict[], first: readonly string[] = []): Verdict[] => {
  const seen = new Set<string>()
  const unique = verdicts.filter((v) => {
    const k = key(v)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  // Among findings of one level a protection comes first: a short is the reason to give, not what follows from it.
  const fundamental = (v: Verdict): number => (PROTECTED_CODES.has(v.code) ? 0 : 1)
  const touches = (v: Verdict): number => (v.pins.some((ref) => first.includes(ref)) ? 0 : 1)
  return unique.sort(
    (a, b) => SEVERITY[a.level] - SEVERITY[b.level] || fundamental(a) - fundamental(b) || touches(a) - touches(b),
  )
}

/**
 * Whether a net reaches beyond the part a pin belongs to.
 * @param net - the net the pin is on
 * @param pin - a pin on that net
 * @param nets - the diagram's nets
 * @returns whether another part has a pin on the net
 */
const leavesPart = (net: Net, pin: NetPin, nets: Nets): boolean =>
  net.pins.some((ref) => pinAt(nets, ref).instance.id !== pin.instance.id)

const hex = (n: number): string => `0x${n.toString(16).toUpperCase().padStart(2, '0')}`

/**
 * The findings that concern a diagram as a whole: parts without power or ground, pins that must be wired,
 * I2C address clashes, a rail asked for more current than it supplies, parts the catalogue no longer has.
 * @param diagram - the parts placed and their wires
 * @param ctx - its nets and the rules
 * @returns the findings, unsorted
 */
function checkWhole(diagram: Diagram, ctx: Context): Verdict[] {
  const { nets, rules } = ctx
  const out: Verdict[] = []
  const netOf = (p: NetPin): Net => netAt(nets, p.ref)

  for (const instance of nets.missingParts) {
    const values = { part: instance.name, id: instance.part }
    out.push({
      code: 'MISSING-PART',
      level: 'error',
      message: fill(SENTENCES.missingPart, values),
      template: SENTENCES.missingPart,
      pins: [],
      parts: [instance.id],
      values,
    })
  }
  for (const wire of diagram.wires) {
    if (!nets.danglingWires.includes(wire.id)) continue
    out.push({
      code: 'DANGLING-WIRE',
      level: 'error',
      message: SENTENCES.danglingWire,
      template: SENTENCES.danglingWire,
      pins: [wire.from, wire.to],
      parts: [],
      values: { wire: wire.id },
    })
  }

  for (const { plug } of nets.badPlugs) {
    const partName = (id: string): string => diagram.parts.find((p) => p.id === id)?.name ?? id
    const values = { 'a.part': partName(plug.part), 'b.part': partName(plug.into.part) }
    out.push({
      code: 'PLUG-MISMATCH',
      level: 'error',
      message: fill(SENTENCES.plugMismatch, values),
      template: SENTENCES.plugMismatch,
      pins: [],
      parts: [plug.part, plug.into.part].filter((id) => diagram.parts.some((p) => p.id === id)),
      values,
    })
  }

  // A pin left without its wire by a change of board (docs/design-board-switch.md decision 5) is said once, as
  // such, at the level of the finding it stands for.
  const lost = new Map<string, DiagramUnattached>()
  for (const entry of diagram.unattached ?? []) {
    const p = nets.pins.get(entry.pin)
    if (p && !leavesPart(netOf(p), p, nets)) lost.set(entry.pin, entry)
  }
  const replaced = new Map<string, Level>()
  const pinFinding = (found: Verdict, p: NetPin): void => {
    if (lost.has(p.ref)) replaced.set(p.ref, found.level)
    else out.push(found)
  }

  const powerLevel = levelOf(rules, 'unpowered-part')
  const mustLevel = levelOf(rules, 'must-connect')
  for (const instance of diagram.parts) {
    const pins = [...nets.pins.values()].filter((p) => p.instance.id === instance.id)
    if (!pins.length || pins[0].part.kind !== 'module') continue
    if (!pins.some((p) => leavesPart(netOf(p), p, nets))) {
      out.push({
        code: 'NOT-WIRED',
        level: 'warning',
        message: fill(SENTENCES.notWired, { part: instance.name }),
        template: SENTENCES.notWired,
        pins: [],
        parts: [instance.id],
        values: { part: instance.name },
      })
      continue
    }
    for (const p of pins) {
      const members = membersOf(nets, netOf(p))
      if (p.pin.type === 'power-in') {
        if (powerLevel && !members.some((m) => m.pin.type === 'power-out')) {
          pinFinding(verdict('UNPOWERED-PART', powerLevel, SENTENCES.unpowered, [p], pinValues('a', p)), p)
        }
      } else if (p.pin.type === 'ground') {
        const grounded = members.some((m) => m.instance.id !== instance.id && m.pin.type === 'ground')
        if (powerLevel && !grounded) {
          pinFinding(verdict('NO-GROUND', powerLevel, SENTENCES.noGround, [p], pinValues('a', p)), p)
        }
      } else if (mustLevel && (p.pin.mustConnect ?? p.pin.role !== undefined) && !leavesPart(netOf(p), p, nets)) {
        pinFinding(verdict('MUST-CONNECT', mustLevel, SENTENCES.mustConnect, [p], pinValues('a', p)), p)
      }
    }
  }
  for (const [ref, entry] of lost) {
    const p = pinAt(nets, ref)
    const values = { ...pinValues('a', p), was: entry.was, board: entry.board }
    out.push(verdict('UNATTACHED', replaced.get(ref) ?? 'warning', SENTENCES.unattached, [p], values))
  }

  const buses = new Map<string, NetPin[]>()
  for (const p of nets.pins.values()) {
    if (p.pin.role !== 'i2c.sda' || p.part.kind === 'board' || !leavesPart(netOf(p), p, nets)) continue
    const bus = buses.get(netOf(p).id)
    if (bus) bus.push(p)
    else buses.set(netOf(p).id, [p])
  }
  const clashLevel = levelOf(rules, 'i2c-address-clash')
  const pullupLevel = levelOf(rules, 'i2c-pullup')
  for (const [netId, sdaPins] of buses) {
    const addresses = (p: NetPin): number[] => {
      if (!p.part.i2c) return []
      const chosen = p.instance.config?.address
      return [typeof chosen === 'number' ? chosen : p.part.i2c.addresses[0], ...(p.part.i2c.fixed ?? [])]
    }
    for (let i = 0; clashLevel && i < sdaPins.length; i++) {
      for (let j = i + 1; j < sdaPins.length; j++) {
        const shared = addresses(sdaPins[i]).find((a) => addresses(sdaPins[j]).includes(a))
        if (shared === undefined) continue
        out.push(
          verdict('I2C-ADDRESS-CLASH', clashLevel, SENTENCES.addressClash, [sdaPins[i], sdaPins[j]], {
            ...pinValues('a', sdaPins[i]),
            ...pinValues('b', sdaPins[j]),
            address: hex(shared),
          }),
        )
      }
    }
    const members = membersOf(nets, netAt(nets, netId))
    // Pull-ups are on a module that says so, or a resistor from the line to a supply.
    const pulledUp = members.some(
      (m) =>
        (m.part.onboard ?? []).includes('i2c-pullups') ||
        (m.part.element === 'resistor' &&
          Object.keys(m.part.pins).some(
            (other) =>
              other !== m.pin.id &&
              membersOf(nets, netAt(nets, `${m.instance.id}:${other}`)).some((far) => far.pin.type === 'power-out'),
          )),
    )
    if (pullupLevel && !pulledUp) {
      out.push(verdict('I2C-PULLUP', pullupLevel, SENTENCES.noPullup, sdaPins, {}))
    }
  }

  // A pulled-up line rests at the voltage its pull-up is fed from: a resistor to a supply, or a module that
  // carries the resistor and is powered from that supply. A module whose outputs follow its supply
  // (`supply-level`: an analog output taken across the supply, a chip's output at its supply) raises them the
  // same way, unless the output states its own level.
  const pullLevel = levelOf(rules, 'pullup-voltage')
  const supplyAt = (ref: string): NetPin | undefined =>
    membersOf(nets, netAt(nets, ref))
      .filter((m) => m.pin.type === 'power-out' && m.pin.volts !== undefined)
      .sort((a, b) => (b.pin.volts ?? 0) - (a.pin.volts ?? 0))
      .at(0)
  const farEnds = (p: NetPin): string[] =>
    Object.keys(p.part.pins)
      .filter((id) => id !== p.pin.id)
      .map((id) => `${p.instance.id}:${id}`)
  const pullsUp = (p: NetPin): NetPin | undefined => {
    if (p.part.element === 'resistor')
      return farEnds(p)
        .map(supplyAt)
        .find((supply) => supply !== undefined)
    const onboard = p.part.onboard ?? []
    const pulled =
      (onboard.includes('pullup') && p.pin.type === 'open-drain') ||
      (onboard.includes('i2c-pullups') && (p.pin.role === 'i2c.sda' || p.pin.role === 'i2c.scl')) ||
      (onboard.includes('supply-level') && p.pin.type === 'out' && p.pin.volts === undefined)
    if (!pulled) return undefined
    return farEnds(p)
      .filter((ref) => nets.pins.get(ref)?.pin.type === 'power-in')
      .map(supplyAt)
      .find((supply) => supply !== undefined)
  }
  const POWER_TYPES: readonly PinType[] = ['power-in', 'power-out', 'ground']
  for (const p of nets.pins.values()) {
    const supply = pullLevel ? pullsUp(p) : undefined
    if (!pullLevel || !supply) continue
    const members = membersOf(nets, netOf(p))
    // A second resistor from the line to ground makes a divider: the line rests lower than the supply.
    const divided = members.some(
      (m) =>
        m !== p &&
        m.part.element === 'resistor' &&
        farEnds(m).some((ref) => membersOf(nets, netAt(nets, ref)).some((far) => far.pin.type === 'ground')),
    )
    if (divided) continue
    for (const m of members) {
      const limit = m.pin.tolerates
      if (m.instance === p.instance || POWER_TYPES.includes(m.pin.type) || limit === undefined) continue
      if ((supply.pin.volts ?? 0) <= limit) continue
      out.push(
        verdict('PULLUP-VOLTAGE', pullLevel, SENTENCES.pullupVoltage, [p, m], {
          ...pinValues('a', p),
          ...pinValues('b', m),
          volts: String(supply.pin.volts),
          'b.limit': String(limit),
        }),
      )
    }
  }

  // Parts that only work one way round, and parts that need a resistor in their line.
  const reversedLevel = levelOf(rules, 'reversed-polarity')
  const seriesLevel = levelOf(rules, 'series-resistor')
  for (const instance of diagram.parts) {
    const plusRef = `${instance.id}:`
    const sample = [...nets.pins.values()].find((p) => p.instance === instance)
    const polarity = sample?.part.polarity
    if (!sample || !polarity) continue
    const when = polarity.when ? sample.part.params?.[polarity.when] : undefined
    if (when && paramValue(when, instance.config) !== true) continue
    const plus = pinAt(nets, plusRef + polarity.plus)
    const minus = pinAt(nets, plusRef + polarity.minus)
    const others = (p: NetPin): NetPin[] => membersOf(nets, netOf(p)).filter((m) => m.instance !== instance)
    // What a pin reaches when a resistor in its line is counted as part of the line.
    const beyond = (p: NetPin): NetPin[] =>
      others(p).flatMap((m) =>
        m.part.element === 'resistor'
          ? [
              m,
              ...Object.keys(m.part.pins)
                .filter((id) => id !== m.pin.id)
                .flatMap((id) => membersOf(nets, netAt(nets, `${m.instance.id}:${id}`)))
                .filter((far) => far.instance !== instance && far.instance !== m.instance),
            ]
          : [m],
      )
    const isDrive = (m: NetPin): boolean => ['power-out', 'out', 'io'].includes(m.pin.type)
    const drive = (p: NetPin): NetPin | undefined => others(p).find(isDrive)
    const ground = (p: NetPin): NetPin | undefined => others(p).find((m) => m.pin.type === 'ground')
    const wrongSupply = beyond(minus).find(isDrive)
    const wrongGround = beyond(plus).find((m) => m.pin.type === 'ground')
    if (reversedLevel && wrongSupply && wrongGround) {
      out.push(
        verdict('REVERSED-POLARITY', reversedLevel, SENTENCES.reversed, [plus, minus], {
          part: instance.name,
          plus: nameOf(plus),
          minus: nameOf(minus),
          source: nameOf(wrongSupply),
        }),
      )
    }
    const source = drive(plus)
    if (seriesLevel && polarity.seriesResistor && source && ground(minus)) {
      out.push(
        verdict('NO-SERIES-RESISTOR', seriesLevel, SENTENCES.noSeriesResistor, [plus, minus], {
          part: instance.name,
          source: nameOf(source),
        }),
      )
    }
  }

  const currentLevel = levelOf(rules, 'rail-current')
  if (currentLevel) {
    for (const net of nets.nets) {
      const members = membersOf(nets, net)
      const supply = members
        .filter((m) => m.pin.type === 'power-out' && m.pin.current !== undefined)
        .sort((a, b) => (b.pin.current ?? 0) - (a.pin.current ?? 0))
        .at(0)
      if (!supply) continue
      const loads = members.filter((m) => m.pin.type === 'power-in' && m.pin.current !== undefined)
      const load = loads.reduce((sum, m) => sum + (m.pin.current ?? 0), 0)
      if (load > (supply.pin.current ?? 0)) {
        out.push(
          verdict('RAIL-CURRENT', currentLevel, SENTENCES.railCurrent, [supply, ...loads], {
            ...pinValues('a', supply),
            load: String(load),
            limit: String(supply.pin.current),
          }),
        )
      }
    }
  }
  return out
}

/**
 * Every finding of a diagram, the most severe first.
 * @param diagram - the placed parts and wires
 * @param catalogue - the part definitions by id
 * @param rules - the rule set in force (see `mergeRuleSets`)
 * @returns the findings; `refuse` and `error` findings block an upload
 */
export function checkDiagram(diagram: Diagram, catalogue: Catalogue, rules: RuleSet): Verdict[] {
  const ctx = makeContext(buildNets(diagram, catalogue), rules)
  const out = ctx.nets.nets.flatMap((net) => checkNet(net, ctx))
  out.push(...checkWhole(diagram, ctx))
  return sorted(out)
}

export interface ConnectionCheck {
  /** False when a finding refuses the wire. */
  allowed: boolean
  /** What the wire would newly cause, the most severe first; the first one is the toast. */
  verdicts: Verdict[]
}

/**
 * Whether a wire may be drawn between two pins, judged by the whole net it would create.
 * @param diagram - the diagram as it is
 * @param catalogue - the part definitions by id
 * @param rules - the rule set in force
 * @param wire - the two pin references of the proposed wire
 * @param wire.from - the pin the wire starts on
 * @param wire.to - the pin the wire ends on
 * @returns whether it is allowed and the findings the wire would add
 */
export function checkConnection(
  diagram: Diagram,
  catalogue: Catalogue,
  rules: RuleSet,
  wire: { from: string; to: string },
): ConnectionCheck {
  const before = makeContext(buildNets(diagram, catalogue), rules)
  const from = before.nets.pins.get(wire.from)
  const to = before.nets.pins.get(wire.to)
  const refuse = (code: string, template: string, values: Record<string, string> = {}): ConnectionCheck => ({
    allowed: false,
    verdicts: [
      {
        code,
        level: 'refuse',
        message: fill(template, values),
        template,
        pins: [wire.from, wire.to],
        parts: [],
        values,
      },
    ],
  })
  if (!from || !to) return refuse('UNKNOWN-PIN', SENTENCES.unknownPin)
  if (wire.from === wire.to) return refuse('SAME-PIN', SENTENCES.samePin)
  const netFrom = netAt(before.nets, wire.from)
  const netTo = netAt(before.nets, wire.to)
  if (netFrom === netTo) {
    return refuse('ALREADY-JOINED', SENTENCES.alreadyJoined, { a: nameOf(from), b: nameOf(to) })
  }

  const known = new Set([...checkNet(netFrom, before), ...checkNet(netTo, before)].map(key))
  const next: Diagram = { ...diagram, wires: [...diagram.wires, { id: '__proposed__', ...wire }] }
  const after = makeContext(buildNets(next, catalogue), rules)
  const joined = netAt(after.nets, wire.from)
  const verdicts = sorted(
    checkNet(joined, after).filter((v) => !known.has(key(v))),
    [wire.from, wire.to],
  )
  return { allowed: !verdicts.some((v) => v.level === 'refuse'), verdicts }
}

export type TargetState = 'ok' | 'warning' | 'refuse'

/**
 * What every other pin would answer to a wire from one pin, for highlighting while the wire is dragged.
 * @param diagram - the diagram as it is
 * @param catalogue - the part definitions by id
 * @param rules - the rule set in force
 * @param from - the pin the wire starts on
 * @returns pin reference -> `ok`, `warning` (allowed with a remark) or `refuse`
 */
export function connectionTargets(
  diagram: Diagram,
  catalogue: Catalogue,
  rules: RuleSet,
  from: string,
): Record<string, TargetState> {
  const targets: Record<string, TargetState> = {}
  const nets = buildNets(diagram, catalogue)
  for (const ref of nets.pins.keys()) {
    if (ref === from) continue
    const result = checkConnection(diagram, catalogue, rules, { from, to: ref })
    if (!result.allowed) targets[ref] = 'refuse'
    else targets[ref] = result.verdicts.some((v) => v.level === 'warning' || v.level === 'error') ? 'warning' : 'ok'
  }
  return targets
}
