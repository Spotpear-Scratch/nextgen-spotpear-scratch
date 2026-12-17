/**
 * The parts and rule sets bundled with this package: every `parts/<id>/part.yaml`, a `part.yaml` next to a
 * board's manifest (the board as a wiring part) and every `rules/<id>.yaml`, resolved at build time the way the
 * board folders are (bundled-files.ts).
 */
import { loadBundledBoards } from '../bundled'
import { folderOf } from '../bundled-files'
import type { BoardManifest } from '../types'
import { mergeRuleSets } from './check'
import { assertCatalogueIndex, type CatalogueIndex } from './library'
import { assertPart, assertRules, parseYaml } from './parse'
import type { Catalogue, PartDefinition, RuleSet } from './types'

const partFiles = import.meta.glob<string>('../../parts/*/part.yaml', {
  eager: true,
  query: '?raw',
  import: 'default',
})
const boardPartFiles = import.meta.glob<string>('../../boards/*/part.yaml', {
  eager: true,
  query: '?raw',
  import: 'default',
})
const artFiles = import.meta.glob<string>(['../../parts/*/*.svg', '../../boards/*/art*.svg'], {
  eager: true,
  query: '?raw',
  import: 'default',
})
const indexFiles = import.meta.glob<string>('../../parts/index.yaml', {
  eager: true,
  query: '?raw',
  import: 'default',
})
const ruleFiles = import.meta.glob<string>('../../rules/*.yaml', { eager: true, query: '?raw', import: 'default' })

/** The rule set every diagram is checked with. */
export const DEFAULT_RULES = 'electrical'

/** The tag of a pin the board has something of its own on (the manifest's `usedByBoard`); a rule set's `tags`. */
export const BOARD_USE_TAG = 'board-use'

/**
 * A board's wiring part with the facts its manifest already states: a pin named like a manifest pin takes its
 * GPIO number, firmware id, capabilities and note (else what the board does with the pin) from there, so they
 * are written once. A pin the board uses itself is tagged `board-use`.
 * @param part - the board's `part.yaml`
 * @param manifest - the board's manifest
 * @returns the part with those pins completed (values the part states itself win)
 */
export function withManifestPins(part: PartDefinition, manifest: BoardManifest): PartDefinition {
  const pins = { ...part.pins }
  ;(manifest.pins ?? []).forEach((m, index) => {
    if (!Object.hasOwn(pins, m.name)) return
    const pin = pins[m.name]
    pins[m.name] = {
      ...pin,
      gpio: pin.gpio ?? m.gpio,
      firmwareId: pin.firmwareId ?? m.id ?? index,
      caps: pin.caps ?? m.capabilities ?? [],
      note: pin.note ?? m.note ?? m.function,
      ...(m.usedByBoard && { tags: [...new Set([...(pin.tags ?? []), BOARD_USE_TAG])] }),
    }
    for (const key of ['gpio', 'note'] as const) if (pins[m.name][key] === undefined) delete pins[m.name][key]
  })
  return { ...part, pins }
}

let parts: Catalogue | null = null
/** Each board's `part.yaml` as written, before its manifest's pins are laid in. */
let boardParts: Record<string, PartDefinition> = {}
let rules: Record<string, RuleSet> | null = null

/**
 * The bundled parts by id: modules and passive parts from `parts/`, and each board that has a `part.yaml`.
 * Validated once on first use.
 * @returns the catalogue
 * @throws {Error} when a file is invalid or its id is not its folder's name
 */
export function loadBundledParts(): Catalogue {
  if (parts) return parts
  const out: Record<string, PartDefinition> = {}
  const read = (path: string, text: string, root: string): PartDefinition => {
    const what = `${root}/${folderOf(path)}/part.yaml`
    const part = assertPart(parseYaml(text, what), what)
    if (part.id !== folderOf(path)) throw new Error(`${what}: "id" must equal the folder name (got "${part.id}")`)
    if (Object.hasOwn(out, part.id)) throw new Error(`${what}: a part "${part.id}" already exists`)
    const artOf = (file: string): string => {
      const artPath = path.replace(/part\.yaml$/, file)
      if (!Object.hasOwn(artFiles, artPath)) throw new Error(`${what}: "art" names ${file}, which is not there`)
      return artFiles[artPath]
    }
    if (part.art) part.artSvg = artOf(part.art)
    for (const variant of Object.values(part.variants ?? {})) if (variant.art) variant.artSvg = artOf(variant.art)
    return part
  }
  for (const [path, text] of Object.entries(partFiles)) {
    const part = read(path, text, 'parts')
    if (part.kind === 'board')
      throw new Error(`parts/${part.id}/part.yaml: a board's part.yaml lives in its board folder`)
    out[part.id] = part
  }
  const boards = loadBundledBoards()
  const written: Record<string, PartDefinition> = {}
  for (const [path, text] of Object.entries(boardPartFiles)) {
    const part = read(path, text, 'boards')
    if (part.kind !== 'board') throw new Error(`boards/${part.id}/part.yaml: "kind" must be "board"`)
    const board = boards.find((b) => b.id === part.id)
    if (!board) throw new Error(`boards/${part.id}/part.yaml: the folder has no manifest.json`)
    for (const variantId of Object.keys(part.variants ?? {})) {
      if (!(board.manifest.variants ?? []).some((variant) => variant.id === variantId)) {
        throw new Error(`boards/${part.id}/part.yaml: "variants" names "${variantId}", which the manifest has not`)
      }
    }
    written[part.id] = part
    out[part.id] = withManifestPins(part, board.manifest)
  }
  parts = out
  boardParts = written
  return out
}

/**
 * A part as one of its versions is: that version's picture and body shape, and the facts its `pins` state laid
 * over the part's pins (a board's versions state no pins: those are the manifest's, see `bundledPartsFor`).
 * @param part - the part as written
 * @param variantId - the id of the version in force (for a board, the manifest's variant)
 * @returns the part; the part itself when the version is none of its own
 */
export function withPartVariant(part: PartDefinition, variantId: string | null | undefined): PartDefinition {
  const variant =
    variantId && part.variants && Object.hasOwn(part.variants, variantId) ? part.variants[variantId] : null
  if (!variant) return part
  const out = { ...part }
  if (variant.outline) out.outline = variant.outline
  if (variant.art !== undefined) {
    out.art = variant.art
    out.artSvg = variant.artSvg
  }
  if (variant.pins) {
    out.pins = { ...part.pins }
    for (const [pinId, facts] of Object.entries(variant.pins)) out.pins[pinId] = { ...part.pins[pinId], ...facts }
  }
  return out
}

/**
 * The bundled parts with one board's part completed from another manifest of that board: a variant's
 * (`withVariant`), whose pins say what that version does with them, drawn as that version looks.
 * @param manifest - the board's manifest in force
 * @param variantId - the id of the variant that manifest is of, when the board has variants
 * @returns the catalogue; the bundled one when the board has no wiring part
 */
export function bundledPartsFor(manifest: BoardManifest, variantId?: string | null): Catalogue {
  const bundled = loadBundledParts()
  if (!Object.hasOwn(boardParts, manifest.id)) return bundled
  const part = withPartVariant(boardParts[manifest.id], variantId)
  return { ...bundled, [manifest.id]: withManifestPins(part, manifest) }
}

let index: CatalogueIndex | null = null

/**
 * The bundled parts as a catalogue: its name and its groups (`parts/index.yaml`), with every bundled part that
 * is not a board listed.
 * @returns the catalogue's name, groups and parts
 * @throws {Error} when the file is invalid or a group names a part that is not bundled
 */
export function loadBundledIndex(): CatalogueIndex {
  if (index) return index
  const text = Object.values(indexFiles).at(0)
  if (text === undefined) throw new Error('parts/index.yaml is missing')
  const read = assertCatalogueIndex(parseYaml(text, 'parts/index.yaml'), 'parts/index.yaml')
  const bundled = loadBundledParts()
  for (const group of read.groups) {
    for (const id of group.parts) {
      if (bundled[id] === undefined || bundled[id].kind === 'board') {
        throw new Error(`parts/index.yaml: group "${group.id}" names "${id}", which is not a bundled part`)
      }
    }
  }
  read.parts = Object.values(bundled)
    .filter((part): part is PartDefinition => part !== undefined && part.kind !== 'board')
    .map((part) => ({ id: part.id, path: `${part.id}/part.yaml` }))
  index = read
  return read
}

/**
 * The bundled rule sets by id, validated once on first use.
 * @returns one rule set per `rules/<id>.yaml`
 * @throws {Error} when a file is invalid or its id is not its file name
 */
export function loadBundledRuleSets(): Record<string, RuleSet> {
  if (rules) return rules
  const out: Record<string, RuleSet> = {}
  for (const [path, text] of Object.entries(ruleFiles)) {
    const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.yaml$/, '')
    const set = assertRules(parseYaml(text, `rules/${name}.yaml`), `rules/${name}.yaml`)
    if (set.id !== name) throw new Error(`rules/${name}.yaml: "id" must equal the file name (got "${set.id}")`)
    out[name] = set
  }
  rules = out
  return out
}

/**
 * The rule set for a diagram: the default set, then the profiles its parts ask for, in that order.
 * @param profiles - further rule-set ids (a part's `profiles`); unknown ids are ignored
 * @returns the merged rule set
 */
export function bundledRules(profiles: readonly string[] = []): RuleSet {
  const sets = loadBundledRuleSets()
  const ids = [DEFAULT_RULES, ...profiles.filter((id) => id !== DEFAULT_RULES)]
  return mergeRuleSets(ids.filter((id) => Object.hasOwn(sets, id)).map((id) => sets[id]))
}
