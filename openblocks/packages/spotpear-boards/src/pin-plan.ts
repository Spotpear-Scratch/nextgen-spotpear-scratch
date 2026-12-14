/**
 * The pin plan (docs/design-engines-and-packs.md decision 5): which header pins and engines the blocks of a
 * workspace claim, and what conflicts. Pure: the GUI walks its Blockly workspace into `PlanBlock`s, the VM's
 * catalogues give the per-opcode `PlanBlockMeta`, and the result is a list of problems per block id that the
 * badge machinery renders (✗ with the reason) and the upload gate refuses.
 *
 * Rules: an enable block creates an engine `<protocol> #n` and claims its pins; the same engine enabled twice is
 * a conflict on both blocks; a pin claimed by two different engines, or by an engine and a Pins block, is a
 * conflict (Pins blocks may share a pin among themselves); a block that refers to an engine that no enable block
 * creates is a conflict unless the manifest lists the instance as implicit or built in; a block that needs a
 * sound output is a conflict when the workspace has none and the board has none built in.
 */
import type { BoardBlocks, BoardEngine, BoardManifest, BoardPin } from './types'

export interface PlanBlockMeta {
  /** Argument name -> the capability the pin needs (`''` for any pin): arguments whose menu lists pins. */
  pins: Record<string, string>
  /** Argument name -> protocol: arguments whose menu lists the engines of a protocol (`audio` for outputs). */
  engines: Record<string, string>
  /** An enable block: the protocol it creates and the argument holding the number. */
  provides: { protocol: string; number: string } | null
  /** The kind of engine the block needs in the workspace (`audio`, `sampled-audio`). */
  needs: string | null
}

/** A block instance of the workspace, with the text of the arguments the plan reads (null: a reporter feeds it). */
export interface PlanBlock {
  id: string
  type: string
  fields: Record<string, string | null>
}

export interface PlanEngine {
  protocol: string
  n: number
  blockId: string | null
  /** `implicit` (manifest), `builtin` (manifest), `block` (an enable block). */
  source: 'implicit' | 'builtin' | 'block'
}

export interface PlanClaim {
  pin: string
  blockId: string
  /** `I2C #1 SDA`, `set digital pin`. */
  owner: string
  /** Engine claims are exclusive; plain pin blocks share. */
  exclusive: boolean
}

export interface PinPlan {
  /** Block id -> problems (empty for every block without one). */
  issues: Record<string, string[]>
  engines: PlanEngine[]
  claims: PlanClaim[]
}

/**
 * The label of an engine instance as the palette shows it: `I2C #1`, `buzzer #2`.
 * @param protocol - `i2c`, `uart`, `spi`, `pwm` (shown upper-case) or another kind (shown as written)
 * @param n - the instance number, or a placeholder such as `?` or `n`
 * @returns for instance `I2C #1` or `buzzer #2`
 */
export const engineLabel = (protocol: string, n: number | string): string =>
  `${['i2c', 'uart', 'spi', 'pwm'].includes(protocol) ? protocol.toUpperCase() : protocol} #${n}`
const label = engineLabel

/**
 * The plan metadata of every block of a catalogue, keyed by the VM opcode (`<deviceId>_<category>_<opcode>`).
 * @param blocks - a board's or a pack's (resolved) catalogue
 * @param deviceId - the board's device id
 * @returns metadata for blocks that touch pins or engines only
 */
export function planMeta(blocks: BoardBlocks, deviceId: string): Record<string, PlanBlockMeta> {
  const meta: Record<string, PlanBlockMeta> = {}
  for (const category of blocks.categories) {
    for (const block of category.blocks) {
      if (block === '---') continue
      const entry: PlanBlockMeta = { pins: {}, engines: {}, provides: null, needs: block.engine?.needs ?? null }
      for (const [name, arg] of Object.entries(block.arguments ?? {})) {
        const source = arg.menu === undefined ? undefined : category.menus?.[arg.menu]?.source
        if (source === undefined) continue
        const colon = source.indexOf(':')
        const kind = colon < 0 ? source : source.slice(0, colon)
        const qualifier = colon < 0 ? '' : source.slice(colon + 1)
        if (kind === 'pins') entry.pins[name] = qualifier
        else if (kind === 'engines') entry.engines[name] = qualifier.replace(/:enabled$/, '')
      }
      if (block.engine?.provides && block.engine.number) {
        entry.provides = { protocol: block.engine.provides, number: block.engine.number }
      }
      if (Object.keys(entry.pins).length || Object.keys(entry.engines).length || entry.provides || entry.needs) {
        meta[`${deviceId}_${category.id}_${block.opcode}`] = entry
      }
    }
  }
  return meta
}

const pinName = (manifest: BoardManifest, value: string): string => {
  const pins = manifest.pins ?? []
  const found = pins.find((pin: BoardPin, index: number) => String(pin.id ?? index) === value)
  return found ? found.name : `pin ${value}`
}

const engineList = (manifest: BoardManifest): Record<string, BoardEngine> => manifest.engines ?? {}

/**
 * Computes the plan of a workspace.
 * @param blocks - the workspace's blocks (those with metadata; others are ignored)
 * @param meta - `planMeta` of the board and its packs, merged
 * @param manifest - the board manifest (pins, engines)
 * @returns issues per block, the engines in existence and the pin claims
 */
export function computePinPlan(
  blocks: readonly PlanBlock[],
  meta: Readonly<Record<string, PlanBlockMeta>>,
  manifest: BoardManifest,
): PinPlan {
  const issues: Record<string, string[]> = {}
  const problem = (blockId: string, text: string): void => {
    ;(issues[blockId] ??= []).push(text)
  }
  const engines: PlanEngine[] = []
  const claims: PlanClaim[] = []
  const boardEngines = engineList(manifest)
  // A pin value the board does not have (a 2025 project's P0, docs/design-project-upgrades.md decision 9): the
  // block is marked and the value claims nothing.
  const boardPins = manifest.pins ?? []
  const pinIds = new Set(boardPins.map((pin: BoardPin, index: number) => String(pin.id ?? index)))
  const choices = boardPins.length
    ? `choose one of ${boardPins.map((pin: BoardPin) => pin.name).join(', ')}`
    : 'this board has no pins'
  const pinExists = (blockId: string, value: string): boolean => {
    if (pinIds.has(value)) return true
    problem(blockId, `pin ${value} does not exist on this board: ${choices}`)
    return false
  }
  for (const [protocol, engine] of Object.entries(boardEngines)) {
    if (engine.builtin) {
      for (let n = 1; n <= engine.count; n++) engines.push({ protocol, n, blockId: null, source: 'builtin' })
    } else {
      for (const n of engine.implicit ?? []) engines.push({ protocol, n, blockId: null, source: 'implicit' })
    }
  }

  // Pass 1: enable blocks create engines and claim their pins.
  const provided = new Map<string, PlanBlock[]>()
  const metaOf = (block: PlanBlock): PlanBlockMeta | undefined => meta[block.type]
  const engineOf = (protocol: string): BoardEngine | undefined => boardEngines[protocol]
  for (const block of blocks) {
    const m = metaOf(block)
    if (!m?.provides) continue
    const number = block.fields[m.provides.number]
    if (number === null || number === '') {
      problem(block.id, `${label(m.provides.protocol, '?')}: the engine number must be chosen from the menu`)
      continue
    }
    const key = `${m.provides.protocol}:${number}`
    const list = provided.get(key) ?? []
    list.push(block)
    provided.set(key, list)
  }
  for (const [key, list] of provided) {
    const [protocol, number] = key.split(':')
    const n = Number(number)
    const existing = engines.findIndex((e) => e.protocol === protocol && e.n === n)
    if (existing >= 0 && engines[existing].source === 'builtin') {
      for (const block of list) problem(block.id, `${label(protocol, n)} is built into the board`)
      continue
    }
    if (existing >= 0) engines.splice(existing, 1)
    engines.push({ protocol, n, blockId: list[0].id, source: 'block' })
    if (list.length > 1) {
      for (const block of list) problem(block.id, `${label(protocol, n)} is enabled ${list.length} times`)
    }
    const count = engineOf(protocol)?.count
    if (count !== undefined && n > count) {
      for (const block of list) problem(block.id, `this board only has ${label(protocol, `1..${count}`)}`)
    }
    for (const block of list) {
      const m = metaOf(block)
      if (!m) continue
      for (const [arg] of Object.entries(m.pins)) {
        const value = block.fields[arg]
        if (value === null || value === '' || value === 'None' || !pinExists(block.id, value)) continue
        claims.push({ pin: value, blockId: block.id, owner: `${label(protocol, n)} ${arg}`, exclusive: true })
      }
    }
  }

  // Implicit engines claim the board's default pins as soon as any block refers to them.
  const referenced = new Set<string>()
  for (const block of blocks) {
    const m = metaOf(block)
    if (!m) continue
    for (const [arg, protocol] of Object.entries(m.engines)) {
      const value = block.fields[arg]
      if (value === null || value === '') continue
      referenced.add(protocol === 'audio' ? value : `${protocol}:${value}`)
    }
  }
  for (const engine of engines) {
    if (engine.source !== 'implicit' || !referenced.has(`${engine.protocol}:${engine.n}`)) continue
    if (engine.protocol === 'i2c') {
      const bus = (manifest.buses?.i2c ?? []).find((b) => !b.internal)
      const pins = manifest.pins ?? []
      for (const [role, gpio] of [
        ['SDA', bus?.sda],
        ['SCL', bus?.scl],
      ] as const) {
        const pin = pins.find((p) => p.gpio === gpio)
        if (pin === undefined) continue
        claims.push({
          pin: String(pin.id ?? pins.indexOf(pin)),
          blockId: '',
          owner: `${label('i2c', engine.n)} ${role} (the board default)`,
          exclusive: true,
        })
      }
    }
  }

  // Pass 2: every other block's pins and engine references.
  for (const block of blocks) {
    const m = metaOf(block)
    if (!m) continue
    if (!m.provides) {
      for (const [arg] of Object.entries(m.pins)) {
        const value = block.fields[arg]
        if (value === null || value === '' || value === 'None' || !pinExists(block.id, value)) continue
        claims.push({ pin: value, blockId: block.id, owner: 'a Pins block', exclusive: false })
      }
    }
    for (const [arg, protocol] of Object.entries(m.engines)) {
      if (m.provides?.number === arg) continue
      const value = block.fields[arg]
      if (value === null) continue
      if (value === '') {
        // An empty value: the board has no such engine, or none is enabled yet (the `:enabled` menus offer a
        // placeholder until an enable block exists).
        const boardHas =
          protocol === 'audio'
            ? Object.values(boardEngines).some((e) => e.audio === true)
            : (engineOf(protocol)?.count ?? 0) > 0
        problem(
          block.id,
          protocol === 'audio'
            ? boardHas
              ? 'no sound output is enabled: add a buzzer or sound engine block'
              : 'no sound output on this board'
            : boardHas
              ? `no ${label(protocol, '?')} is enabled: add an "enable ${label(protocol, 'n')}" block`
              : `no ${label(protocol, '?')} on this board`,
        )
        continue
      }
      const [kind, number] = protocol === 'audio' ? value.split(':') : [protocol, value]
      const n = Number(number)
      if (!engines.some((e) => e.protocol === kind && e.n === n)) {
        problem(block.id, `${label(kind, n)} is not enabled: add an "enable ${label(kind, n)}" block`)
      }
    }
    if (m.needs === 'audio') {
      const hasOutput = engines.some((e) => engineOf(e.protocol)?.audio === true)
      if (!hasOutput) problem(block.id, 'no sound output: add a buzzer block or a sound engine')
    } else if (m.needs === 'sampled-audio') {
      const hasSampled = engines.some((e) => engineOf(e.protocol)?.sampled === true)
      if (!hasSampled) problem(block.id, 'no output for sounds: add a PDM output block (a buzzer plays notes only)')
    }
  }

  // Conflicts: an exclusive claim against any other owner of the same pin.
  const byPin = new Map<string, PlanClaim[]>()
  for (const claim of claims) {
    const list = byPin.get(claim.pin) ?? []
    list.push(claim)
    byPin.set(claim.pin, list)
  }
  for (const [pin, list] of byPin) {
    const exclusive = list.filter((c) => c.exclusive)
    if (!exclusive.length) continue
    const owners = new Set(list.map((c) => c.owner))
    if (owners.size < 2) continue
    const name = pinName(manifest, pin)
    for (const claim of list) {
      const others = list.filter((c) => c.owner !== claim.owner).map((c) => c.owner)
      if (!others.length || !claim.blockId) continue
      if (!claim.exclusive && !exclusive.some((c) => c.owner !== claim.owner)) continue
      problem(claim.blockId, `${name} is also used by ${[...new Set(others)].join(' and ')}`)
    }
  }
  for (const block of blocks) issues[block.id] ??= []
  return { issues, engines, claims }
}

/**
 * The problems of a plan as one text per block, for tooltips.
 * @param plan - the result of `computePinPlan`
 * @param blockId - the Blockly id of the block whose problems are wanted
 * @returns the problems joined by newlines, or null without any
 */
export function planIssueText(plan: PinPlan, blockId: string): string | null {
  const list = Object.hasOwn(plan.issues, blockId) ? plan.issues[blockId] : []
  return list.length ? list.join('\n') : null
}
