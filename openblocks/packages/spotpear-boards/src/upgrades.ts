/**
 * Upgrading saved projects version by version (docs/design-project-upgrades.md). A project carries an editor
 * format (`spotpear.format`) and, with a device, the board's blocks version (`device.blocksVersion`); each step
 * converts one version to the next with declarative rules applied to the saved JSON (`project.json`, or a
 * sprite's JSON), so a project of any age reaches the latest one step at a time. Pure: the input is not modified.
 */
import editorUpgrades from './editor-upgrades.json'

/** One rule of a step. Every rule acts only where the shape it converts from is present, except `mapField`. */
export type UpgradeRule =
  | { rule: 'renameOpcode'; from: string; to: string }
  | { rule: 'fieldToInput'; opcode: string; field: string; input: string; shadow: { opcode: string; field: string } }
  | { rule: 'inputToField'; opcode: string; input: string; field: string; map?: Record<string, string> }
  | {
      rule: 'renameField'
      opcode: string
      from: string
      to: string
      map?: Record<string, string>
      otherwise?: string
    }
  | { rule: 'mapField'; opcode: string; field: string; map: Record<string, string> }

/** One version to the next. */
export interface UpgradeStep {
  from: number
  to: number
  description: string
  rules: UpgradeRule[]
}

/** An `upgrades.json` (a board's steps, or the editor's). */
export interface UpgradeFile {
  upgradesVersion: 1
  steps: UpgradeStep[]
}

/** What the chains need to know of the board a project (or sprite) is for. */
export interface UpgradeBoard {
  deviceId?: string
  /** The board's current blocks version (the manifest's `blocksVersion`, 1 when absent). */
  blocksVersion?: number
  upgrades: UpgradeFile | null
}

/** One step that ran. */
export interface AppliedStep {
  scope: 'editor' | 'board'
  from: number
  to: number
  description: string
  /** How many blocks the step changed. */
  changes: number
}

/** The result of an upgrade. */
export interface UpgradeReport<T> {
  project: T
  from: { format: number; blocksVersion: number | null }
  to: { format: number; blocksVersion: number | null }
  applied: AppliedStep[]
  /** Saved by a newer editor or for a newer block set: left as it is (the editor warns). */
  newer: boolean
}

const RULE_FIELDS: Record<UpgradeRule['rule'], string[]> = {
  renameOpcode: ['from', 'to'],
  fieldToInput: ['opcode', 'field', 'input', 'shadow'],
  inputToField: ['opcode', 'input', 'field'],
  renameField: ['opcode', 'from', 'to'],
  mapField: ['opcode', 'field', 'map'],
}

/**
 * Checks an `upgrades.json`: known rules with their fields, steps of exactly one version each, without gaps,
 * ending at `latest`.
 * @param value - the parsed file
 * @param latest - the version the steps must reach (the manifest's `blocksVersion`, or the editor format)
 * @param label - names the file in errors
 * @returns the file, typed
 * @throws {Error} on the first problem
 */
export function assertUpgrades(value: unknown, latest: number, label: string): UpgradeFile {
  const raw = value as { upgradesVersion?: unknown; steps?: unknown } | null
  if (raw === null || typeof raw !== 'object' || raw.upgradesVersion !== 1 || !Array.isArray(raw.steps)) {
    throw new Error(`${label}: expected {"upgradesVersion": 1, "steps": [...]}`)
  }
  const file = raw as UpgradeFile
  file.steps.forEach((step, i) => {
    if (!Number.isInteger(step.from) || step.to !== step.from + 1) {
      throw new Error(`${label}: step ${i} must go up exactly one version (from ${step.from} to ${step.to})`)
    }
    if (i > 0 && step.from !== file.steps[i - 1].to) {
      throw new Error(`${label}: gap between steps: ${file.steps[i - 1].to} → ${step.from}`)
    }
    if (typeof step.description !== 'string' || !Array.isArray(step.rules)) {
      throw new Error(`${label}: step ${step.from} → ${step.to} needs a description and rules`)
    }
    for (const rule of step.rules) {
      const needed = (RULE_FIELDS as Record<string, string[] | undefined>)[rule.rule]
      if (!needed) throw new Error(`${label}: step ${step.from} → ${step.to}: unknown rule "${String(rule.rule)}"`)
      for (const key of needed) {
        if ((rule as Record<string, unknown>)[key] === undefined) {
          throw new Error(`${label}: step ${step.from} → ${step.to}: rule ${rule.rule} needs "${key}"`)
        }
      }
    }
  })
  const end = file.steps.length ? file.steps[file.steps.length - 1].to : latest
  if (end !== latest) throw new Error(`${label}: the steps end at ${end}, the blocksVersion is ${latest}`)
  return file
}

/** The editor's own steps (Scratch and OpenBlock blocks every project shares). */
const EDITOR_STEPS = (editorUpgrades as UpgradeFile).steps
/** The current editor format. */
export const EDITOR_FORMAT: number = EDITOR_STEPS.length ? EDITOR_STEPS[EDITOR_STEPS.length - 1].to : 0
assertUpgrades(editorUpgrades, EDITOR_FORMAT, 'editor-upgrades.json')

/** A block as `project.json` saves it (written by any editor: anything may be missing). */
interface SavedBlock {
  opcode: string
  parent?: string | null
  next?: string | null
  inputs?: Record<string, unknown[] | undefined>
  fields?: Record<string, unknown[] | undefined>
  shadow?: boolean
  topLevel?: boolean
}
/** A saved target (or a sprite file's JSON). */
interface SavedTarget {
  blocks?: Record<string, SavedBlock | unknown[] | undefined>
}

const blocksOf = (target: SavedTarget): [string, SavedBlock][] =>
  Object.entries(target.blocks ?? {}).filter((entry): entry is [string, SavedBlock] => !Array.isArray(entry[1]))

const freeId = (blocks: Record<string, unknown>, base: string): string => {
  let id = base
  for (let n = 2; id in blocks; n++) id = `${base}${n}`
  return id
}

/**
 * Applies rules to the blocks of saved targets (modified in place).
 * @param targets - `project.targets`, or `[sprite]`
 * @param rules - the rules, in order
 * @returns how many blocks were changed
 */
export function applyRules(targets: SavedTarget[], rules: UpgradeRule[]): number {
  let changes = 0
  for (const target of targets) {
    if (!target.blocks) continue
    const all = target.blocks as Record<string, SavedBlock | unknown[]>
    for (const rule of rules) {
      for (const [id, block] of blocksOf(target)) {
        switch (rule.rule) {
          case 'renameOpcode':
            if (block.opcode === rule.from) {
              block.opcode = rule.to
              changes++
            }
            break
          case 'fieldToInput': {
            const fields = block.fields
            const moved = block.opcode === rule.opcode ? fields?.[rule.field] : undefined
            if (!fields || !moved || block.inputs?.[rule.input]) break
            const shadowId = freeId(all, `${id}-${rule.input}`)
            all[shadowId] = {
              opcode: rule.shadow.opcode,
              next: null,
              parent: id,
              inputs: {},
              fields: { [rule.shadow.field]: [moved[0], null] },
              shadow: true,
              topLevel: false,
            }
            block.inputs = { ...block.inputs, [rule.input]: [1, shadowId] }
            delete fields[rule.field]
            changes++
            break
          }
          case 'inputToField': {
            const inputs = block.inputs
            const input = block.opcode === rule.opcode ? inputs?.[rule.input] : undefined
            if (!inputs || !input || block.fields?.[rule.field] || input[0] !== 1 || typeof input[1] !== 'string')
              break
            const shadow = all[input[1]] as SavedBlock | undefined
            const saved = shadow && !Array.isArray(shadow) ? Object.values(shadow.fields ?? {})[0] : undefined
            if (!saved) break
            const value = String(saved[0])
            block.fields = { ...block.fields, [rule.field]: [rule.map?.[value] ?? value, null] }
            delete inputs[rule.input]
            delete all[input[1]]
            changes++
            break
          }
          case 'renameField': {
            const fields = block.fields
            const field = block.opcode === rule.opcode ? fields?.[rule.from] : undefined
            if (!fields || !field || fields[rule.to]) break
            const value = String(field[0])
            const mapped = !rule.map ? value : value in rule.map ? rule.map[value] : (rule.otherwise ?? value)
            fields[rule.to] = [mapped, field[1] ?? null]
            delete fields[rule.from]
            changes++
            break
          }
          case 'mapField': {
            const field = block.opcode === rule.opcode ? block.fields?.[rule.field] : undefined
            const key = field ? String(field[0]) : ''
            const mapped = field && key in rule.map ? rule.map[key] : undefined
            if (field && mapped !== undefined && mapped !== field[0]) {
              field[0] = mapped
              changes++
            }
            break
          }
        }
      }
    }
  }
  return changes
}

/** The saved device descriptor. */
interface SavedDevice {
  deviceId?: string
  type?: string
  blocksVersion?: number
}
/** A saved `project.json`, as far as the upgrades read it. */
interface SavedProject {
  targets?: SavedTarget[]
  device?: SavedDevice | string | null
  meta?: { vm?: string }
  spotpear?: { format?: number }
}

const deviceOf = (project: SavedProject): SavedDevice | null => {
  if (!project.device || project.device === 'null') return null
  return typeof project.device === 'string' ? { deviceId: project.device } : project.device
}

/**
 * The versions a saved project is in (decision 3).
 * @param project - the saved `project.json`
 * @returns the editor format, the board blocks version (null without a device), and whether it was stamped
 */
export function projectVersions(project: SavedProject): {
  format: number
  blocksVersion: number | null
  stamped: boolean
} {
  const stampedFormat = project.spotpear?.format
  const stamped = typeof stampedFormat === 'number'
  const format = typeof stampedFormat === 'number' ? stampedFormat : 0
  const device = deviceOf(project)
  if (!device) return { format, blocksVersion: null, stamped }
  if (typeof device.blocksVersion === 'number') return { format, blocksVersion: device.blocksVersion, stamped }
  // Unstamped: the 2025 OpenBlock editor ran OpenBlock's VM 0.x and wrote no `spotpear` key.
  const openBlock2025 = !project.spotpear && (project.meta?.vm ?? '').startsWith('0.')
  return { format, blocksVersion: openBlock2025 ? 0 : 1, stamped }
}

const runSteps = (
  targets: SavedTarget[],
  steps: UpgradeStep[],
  from: number,
  scope: AppliedStep['scope'],
): AppliedStep[] =>
  steps
    .filter((step) => step.from >= from)
    .map((step) => ({
      scope,
      from: step.from,
      to: step.to,
      description: step.description,
      changes: applyRules(targets, step.rules),
    }))

const latestOf = (board?: UpgradeBoard | null): number => board?.blocksVersion ?? 1

/**
 * Upgrades a saved project to the latest editor format and board blocks version, and stamps it.
 * @param project - the saved `project.json` (not modified)
 * @param board - the board of the project's device (its steps and current version); omitted for a plain project
 * @returns the upgraded copy and what ran
 */
export function upgradeProject<T extends SavedProject>(project: T, board?: UpgradeBoard | null): UpgradeReport<T> {
  const copy = structuredClone(project)
  const from = projectVersions(copy)
  const fromBlocks = from.blocksVersion
  const hasDevice = fromBlocks !== null
  const latest = latestOf(board)
  const newer = from.format > EDITOR_FORMAT || (fromBlocks !== null && !!board && fromBlocks > latest)
  if (newer) return { project: copy, from: pick(from), to: pick(from), applied: [], newer }
  const targets = copy.targets ?? []
  const applied = runSteps(targets, EDITOR_STEPS, from.format, 'editor')
  if (fromBlocks !== null && board?.upgrades)
    applied.push(...runSteps(targets, board.upgrades.steps, fromBlocks, 'board'))
  const stampedCopy = hasDevice ? stampProject(copy, board) : copy
  return {
    project: stampedCopy,
    from: pick(from),
    to: { format: hasDevice ? EDITOR_FORMAT : from.format, blocksVersion: hasDevice ? latest : null },
    applied,
    newer,
  }
}

const pick = (v: { format: number; blocksVersion: number | null }) => ({
  format: v.format,
  blocksVersion: v.blocksVersion,
})

/**
 * Stamps a project being saved: a project with a device gets the editor format and the board's blocks version; a
 * plain Scratch project is left as Scratch writes it.
 * @param project - the `project.json` being saved (modified and returned)
 * @param board - the board of the project's device, whose blocks version is written
 * @returns the same object, stamped
 */
export function stampProject<T extends SavedProject>(project: T, board?: UpgradeBoard | null): T {
  const device = deviceOf(project)
  if (!device) return project
  project.spotpear = { ...(project.spotpear ?? {}), format: EDITOR_FORMAT }
  project.device = { ...device, blocksVersion: latestOf(board) }
  return project
}

/** A sprite file's JSON with its stamp. */
interface SavedSprite extends SavedTarget {
  spotpear?: { format?: number; deviceId?: string; blocksVersion?: number }
}

/**
 * Upgrades a sprite file's target (`sprite.json`). An unstamped sprite runs every step (the editor's from 0 and
 * the board's from its first); a stamped one from its stamp, and the board steps only when it was stamped for
 * the same device.
 * @param sprite - the sprite's JSON (not modified)
 * @param board - the board of the device loaded in the editor, if any
 * @returns the upgraded copy and what ran
 */
export function upgradeSprite<T extends SavedSprite>(sprite: T, board?: UpgradeBoard | null): UpgradeReport<T> {
  const copy = structuredClone(sprite)
  const stamp = copy.spotpear
  const format = typeof stamp?.format === 'number' ? stamp.format : 0
  const sameDevice = !stamp?.deviceId || !board?.deviceId || stamp.deviceId === board.deviceId
  const blocksVersion = board
    ? typeof stamp?.blocksVersion === 'number' && sameDevice
      ? stamp.blocksVersion
      : 0
    : null
  const newer = format > EDITOR_FORMAT || (blocksVersion !== null && blocksVersion > latestOf(board))
  const from = { format, blocksVersion }
  if (newer) return { project: copy, from, to: from, applied: [], newer }
  const applied = runSteps([copy], EDITOR_STEPS, format, 'editor')
  if (board?.upgrades && sameDevice)
    applied.push(...runSteps([copy], board.upgrades.steps, blocksVersion ?? 0, 'board'))
  return {
    project: copy,
    from,
    to: { format: EDITOR_FORMAT, blocksVersion: board ? latestOf(board) : null },
    applied,
    newer,
  }
}

/**
 * Stamps a sprite being exported with the editor format and, with a device, the board's blocks version.
 * @param sprite - the sprite's JSON (modified and returned)
 * @param deviceId - the device loaded in the editor, if any
 * @param board - the board of that device, whose blocks version is written
 * @returns the same object, stamped
 */
export function stampSprite<T extends SavedSprite>(
  sprite: T,
  deviceId?: string | null,
  board?: UpgradeBoard | null,
): T {
  sprite.spotpear = deviceId
    ? { format: EDITOR_FORMAT, deviceId, blocksVersion: latestOf(board) }
    : { format: EDITOR_FORMAT }
  return sprite
}
