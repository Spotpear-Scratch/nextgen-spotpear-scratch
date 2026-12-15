/**
 * What the Code tab reads from a diagram (docs/design-wiring.md decisions 35 and 36). A pin dropdown lists the
 * placed parts by name; the block then stores a part reference (`@servo-1:SIG`) instead of a pin, and the pin
 * plan and the generator look up the board pin the part is wired to at that moment. The I2C, UART and SPI buses
 * the wires imply become engines without an enable block, and a pin given a function is kept out of the menus of
 * blocks that would use it for something else.
 */
import { resolveMenuItems } from '../device-info'
import { computePinPlan, engineLabel, type PinPlan, type PlanBlock, type PlanBlockMeta } from '../pin-plan'
import type { BoardManifest, BoardMenu, BoardMenuItem } from '../types'
import { resolveBindings } from './bindings'
import { partFromSource } from './library'
import type { Catalogue, Diagram, PartDefinition, RuleSet } from './types'

/** A signal pin of a placed part, as a pin dropdown offers it. */
export interface CodePartPin {
  /** What a block stores: `@<instance>:<pin>`. */
  ref: string
  instance: string
  pin: string
  /** The part's name on the diagram; with the pin's label when the part has several signal pins. */
  name: string
  role: string
  /** The block pack the part asks for: its pin is offered in that pack's menus, else in the board's. */
  pack: string | null
  /** The menu value of the board pin the wire reaches; null while the part is not wired to one. */
  boardPin: string | null
  /** The capabilities of that board pin. */
  capabilities: string[]
}

/** A bus the wires imply, with the menu values of its board pins. */
export interface CodeBus {
  protocol: 'i2c' | 'uart' | 'spi'
  /** Role -> pin menu value (`sda`, `scl`; `tx`, `rx`; `clk`, `mosi`, `miso`). */
  pins: Record<string, string>
  /** The names of the parts on the bus. */
  names: string[]
}

export interface CodeWiring {
  pins: CodePartPin[]
  buses: CodeBus[]
  /** Pin menu value -> the capability the pin is kept for: a function chosen for it, or the wire on it. */
  reserved: Record<string, string>
  /** The block packs the placed parts ask for. */
  packs: string[]
}

const REFERENCE = /^@([A-Za-z0-9_-]+):(.+)$/
/** A pin kept for one of these is not offered to a block that takes any pin. */
const BUS_CAPABILITIES: readonly string[] = ['i2c', 'uart', 'spi']
/** The pins of a part that belong to a bus: an engine reaches them, not a pin dropdown. A chip select is a pin. */
const BUS_ROLE = /^(?:i2c|uart)\.|^spi\.(?:sck|mosi|miso)$/

/**
 * The value a block stores for a part's pin.
 * @param instance - the placed part's id
 * @param pin - the pin's id
 * @returns `@<instance>:<pin>`
 */
export const partReference = (instance: string, pin: string): string => `@${instance}:${pin}`

/**
 * Reads a menu value as a part reference.
 * @param value - a pin menu's value
 * @returns the instance and pin, or null when the value is a plain pin
 */
export function parsePartReference(value: string | null): { instance: string; pin: string } | null {
  const match = value === null ? null : REFERENCE.exec(value)
  return match ? { instance: match[1], pin: match[2] } : null
}

/**
 * The part definitions a saved diagram is read against: the bundled ones and those the project carries.
 * A definition that no longer validates is left out; the checker then reports its instances as unknown.
 * @param diagram - the diagram, for its `definitions`
 * @param bundled - the bundled parts
 * @returns the definitions by part id, the bundled ones first
 */
export function diagramCatalogue(diagram: Diagram, bundled: Catalogue): Catalogue {
  const out: Record<string, PartDefinition | undefined> = { ...bundled }
  for (const [id, source] of Object.entries(diagram.definitions ?? {})) {
    if (Object.hasOwn(bundled, id)) continue
    try {
      out[id] = partFromSource(source, `the project's part "${id}"`)
    } catch {
      // Left out.
    }
  }
  return out
}

/**
 * Reads a diagram for the Code tab.
 * @param diagram - the placed parts and wires, or null without a diagram
 * @param catalogue - the part definitions by id
 * @param rules - the rule set, for the capability each signal needs
 * @returns the part pins to offer, the implied buses, the pins that are spoken for and the packs
 */
export function codeWiring(diagram: Diagram | null, catalogue: Catalogue, rules: RuleSet): CodeWiring {
  const out: CodeWiring = { pins: [], buses: [], reserved: {}, packs: [] }
  if (!diagram) return out
  const bindings = resolveBindings(diagram, catalogue)
  const board = diagram.parts.find((p) => p.id === bindings.board)
  const boardPart = board && catalogue[board.part]
  const valueOf = (pinId: string): string | null => {
    const id = boardPart?.pins[pinId]?.firmwareId
    return id === undefined ? null : String(id)
  }
  for (const [pinId, capability] of Object.entries(board?.functions ?? {})) {
    const value = valueOf(pinId)
    if (value !== null) out.reserved[value] = capability
  }
  // How many pins of a part a dropdown offers: with more than one, each is named with its label.
  const signals = (instance: string): number =>
    bindings.pins.filter((b) => b.instance === instance && b.role !== null && !BUS_ROLE.test(b.role)).length
  for (const binding of bindings.pins) {
    const placed = diagram.parts.find((p) => p.id === binding.instance)
    const part = placed && catalogue[placed.part]
    if (!placed || !part || binding.role === null) continue
    const value = binding.boardPin && valueOf(binding.boardPin.pin)
    const needs = Object.hasOwn(rules.signals, binding.role) ? rules.signals[binding.role].needs : undefined
    // The wire says what the pin is for, unless a function was chosen for it.
    if (value && needs && !Object.hasOwn(out.reserved, value)) out.reserved[value] = needs
    if (BUS_ROLE.test(binding.role)) continue
    out.pins.push({
      ref: partReference(binding.instance, binding.pin),
      instance: binding.instance,
      pin: binding.pin,
      name: signals(binding.instance) > 1 ? `${placed.name} ${part.pins[binding.pin].label}` : placed.name,
      role: binding.role,
      pack: part.pack ?? null,
      boardPin: value ?? null,
      capabilities: binding.boardPin ? (boardPart?.pins[binding.boardPin.pin]?.caps ?? []) : [],
    })
  }
  for (const bus of bindings.buses) {
    const pins: Record<string, string> = {}
    for (const [role, pinId] of Object.entries(bus.pins)) {
      const value = valueOf(pinId)
      if (value !== null) pins[role] = value
    }
    if (Object.keys(pins).length !== Object.keys(bus.pins).length) continue
    const names = bus.parts.map((id) => diagram.parts.find((p) => p.id === id)?.name ?? id)
    out.buses.push({ protocol: bus.protocol, pins, names })
  }
  out.packs = bindings.packs
  return out
}

/**
 * The items of a pin menu with the diagram taken into account: the placed parts by name (in a pack's menu the
 * parts that ask for that pack, in the board's the parts that ask for none), then the board's pins without those
 * that are spoken for by something this menu's blocks do not do.
 * @param code - the diagram as the Code tab reads it
 * @param manifest - the board's manifest
 * @param menu - the menu as declared (`source: pins` or `pins:<capability>`)
 * @param pack - the pack the menu belongs to, or null for a menu of the board
 * @returns text/value pairs, never empty
 */
/**
 * The pin a new block starts on. A placed part the menu offers comes first, so a servo block dragged out of
 * the palette names the servo on the diagram; else the pin the block declares, unless the diagram has that pin
 * spoken for, in which case the first pin that is free for this menu.
 * @param items - the menu's items with the diagram taken into account (`wiringMenuItems`)
 * @param declared - the default the block declares
 * @returns the value the block's dropdown starts with
 */
export function wiringMenuDefault(items: readonly BoardMenuItem[], declared: string | undefined): string | undefined {
  const first = items.at(0)
  if (!first || first.value === '') return declared
  if (parsePartReference(first.value)) return first.value
  return declared !== undefined && items.some((item) => item.value === declared) ? declared : first.value
}

export function wiringMenuItems(
  code: CodeWiring,
  manifest: BoardManifest,
  menu: BoardMenu,
  pack: string | null,
): BoardMenuItem[] {
  const capability = menu.source?.split(':')[1] ?? ''
  const fits = (value: string): boolean => {
    if (!Object.hasOwn(code.reserved, value)) return true
    const kept = code.reserved[value]
    return capability === '' ? !BUS_CAPABILITIES.includes(kept) : kept === capability
  }
  const boardItems = resolveMenuItems(manifest, menu).filter((item) => item.value === '' || fits(item.value))
  // Only the menus of ordinary blocks name parts; an enable block sets up the board's own pins.
  const partItems = menu.acceptReporters
    ? code.pins
        .filter((p) => p.pack === pack && (capability === '' || p.capabilities.includes(capability)))
        .map((p) => ({ text: p.name, value: p.ref }))
    : []
  const all = partItems.concat(boardItems.filter((item) => item.value !== '' || partItems.length === 0))
  return all.length ? all : [{ text: 'none', value: '' }]
}

/** An engine the plan has because of the wiring. */
export interface WiredEngine {
  protocol: string
  n: number
  /** The names of the parts on the bus. */
  names: string[]
  /**
   * The enable block that stands for it in the plan and the generator (its opcode and argument texts); null when
   * the workspace or the board already provides the engine on these pins.
   */
  block: PlanBlock | null
}

export interface WiredPinPlan extends PinPlan {
  wired: WiredEngine[]
}

/**
 * The pin plan of a workspace on a wired board: part references become the pins the parts are wired to, and
 * every bus the wires imply is an engine as if its enable block were there.
 * @param blocks - the workspace's blocks (those with metadata)
 * @param meta - `planMeta` of the board and its packs, merged
 * @param manifest - the board manifest
 * @param code - the diagram as the Code tab reads it
 * @returns the plan, with the engines that come from the wiring
 */
export function computeWiredPinPlan(
  blocks: readonly PlanBlock[],
  meta: Readonly<Record<string, PlanBlockMeta>>,
  manifest: BoardManifest,
  code: CodeWiring,
): WiredPinPlan {
  const extra: Record<string, string[]> = {}
  const problem = (id: string, text: string): void => {
    ;(extra[id] ??= []).push(text)
  }
  const byRef = new Map(code.pins.map((p) => [p.ref, p]))
  const mapped = blocks.map((block) => {
    const pinArgs = Object.hasOwn(meta, block.type) ? Object.keys(meta[block.type].pins) : []
    const fields = { ...block.fields }
    for (const arg of pinArgs) {
      const reference = parsePartReference(fields[arg])
      if (!reference) continue
      const pin = byRef.get(fields[arg] ?? '')
      if (!pin) {
        problem(block.id, `the part "${reference.instance}" is not on the wiring diagram: choose from the menu`)
      } else if (pin.boardPin === null) {
        problem(block.id, `${pin.name} is not wired to a pin of the board: connect it on the Wiring tab`)
      }
      // An unresolved reference claims no pin.
      fields[arg] = pin?.boardPin ?? ''
    }
    return { ...block, fields }
  })

  // The enable block of each protocol, and the engines the workspace enables itself.
  const enableOf = (protocol: string): [string, PlanBlockMeta] | undefined =>
    Object.entries(meta).find(([, m]) => m.provides?.protocol === protocol)
  const argOf = (m: PlanBlockMeta, role: string): string | undefined =>
    Object.keys(m.pins).find((arg) => arg.toLowerCase() === role)
  const enabled = (protocol: string): PlanBlock[] =>
    mapped.filter((b) => Object.hasOwn(meta, b.type) && meta[b.type].provides?.protocol === protocol)
  const samePins = (block: PlanBlock, bus: CodeBus): boolean =>
    Object.entries(bus.pins).every(([role, value]) => {
      const arg = argOf(meta[block.type], role)
      return arg !== undefined && block.fields[arg] === value
    })
  const pins = manifest.pins ?? []
  const pinOfGpio = (gpio: number | undefined): string | null => {
    const index = pins.findIndex((p) => p.gpio === gpio)
    return index < 0 ? null : String(pins[index].id ?? index)
  }
  const defaultBus = (manifest.buses?.i2c ?? []).find((b) => !b.internal)

  const wired: WiredEngine[] = []
  const pending: CodeBus[] = []
  const taken = (protocol: string): Set<number> =>
    new Set([
      ...enabled(protocol).map((b) => Number(b.fields[meta[b.type].provides?.number ?? ''])),
      ...wired.filter((w) => w.protocol === protocol).map((w) => w.n),
    ])
  for (const bus of code.buses) {
    const entry = enableOf(bus.protocol)
    if (!entry) continue
    const existing = enabled(bus.protocol).find((b) => samePins(b, bus))
    if (existing) {
      const n = Number(existing.fields[entry[1].provides?.number ?? ''])
      wired.push({ protocol: bus.protocol, n, names: bus.names, block: null })
      continue
    }
    const implicit = (manifest.engines?.[bus.protocol]?.implicit ?? []).at(0)
    const onDefault =
      bus.protocol === 'i2c' &&
      implicit !== undefined &&
      bus.pins.sda === pinOfGpio(defaultBus?.sda) &&
      bus.pins.scl === pinOfGpio(defaultBus?.scl)
    if (onDefault && !taken(bus.protocol).has(implicit)) {
      wired.push({ protocol: bus.protocol, n: implicit, names: bus.names, block: null })
      continue
    }
    pending.push(bus)
  }
  for (const bus of pending) {
    const entry = enableOf(bus.protocol)
    if (!entry) continue
    const [type, m] = entry
    const count = manifest.engines?.[bus.protocol]?.count ?? 0
    const used = taken(bus.protocol)
    let n = 1
    while (n <= count && used.has(n)) n++
    const id = `wiring:${bus.protocol}:${bus.names.join('+')}`
    if (n > count || !m.provides) {
      problem(id, `this board has no free ${engineLabel(bus.protocol, 'n')} for ${bus.names.join(', ')}`)
      continue
    }
    const fields: Record<string, string | null> = { [m.provides.number]: String(n) }
    for (const [role, value] of Object.entries(bus.pins)) {
      const arg = argOf(m, role)
      if (arg !== undefined) fields[arg] = value
    }
    // A pin the bus does not have (SPI without a line back) is the menu's "none".
    for (const arg of Object.keys(m.pins)) fields[arg] ??= 'None'
    wired.push({ protocol: bus.protocol, n, names: bus.names, block: { id, type, fields } })
  }

  const implied = wired.flatMap((w) => (w.block ? [w.block] : []))
  const plan = computePinPlan(mapped.concat(implied), meta, manifest)
  for (const [id, list] of Object.entries(extra)) {
    plan.issues[id] = (Object.hasOwn(plan.issues, id) ? plan.issues[id] : []).concat(list)
  }
  return { ...plan, wired }
}
