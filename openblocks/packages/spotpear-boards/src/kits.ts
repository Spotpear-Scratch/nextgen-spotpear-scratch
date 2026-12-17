/**
 * Kits (docs/design-kits.md): a board with parts already joined to it and the block packs that drive them,
 * chosen as one tile in the device library. A kit is `kits/<id>/kit.yaml` with an `icon.svg` beside it, the
 * restricted YAML of the wiring files (`parseYaml`). `validateKit` checks the file on its own; what it names
 * (the board and its versions, the parts and their headers, the packs) is checked against a catalogue by
 * `kitReferenceProblems`. `kitUses` works out what the kit uses of its board, for `compareVariants`.
 */
import type { KitPinUse, KitUses } from './compare-variants'
import type { BlockPack, BoardBlock, BoardBlocks, BoardManifest, ValidationError, ValidationResult } from './types'
import { BoardValidationError, Checker, KEBAB_ID } from './validation'
import { BOARD_INSTANCE } from './wiring/fit'
import { placePlugged } from './wiring/plugs'
import type { Catalogue, Diagram, DiagramPart } from './wiring/types'

/** The only kit file version understood by this package. */
export const KIT_VERSION = 1

/** The board of a kit and the versions of it the kit works with. */
export interface KitBoard {
  /** The board's id (`bbc-microbit`). */
  id: string
  /** The ids of the manifest's variants the kit works with, in the order they are offered. */
  variants?: string[]
  /** The one of `variants` the kit recommends. */
  recommended?: string
}

/** How a part of a kit is joined to the board: its header in the board's, pin for pin by position. */
export interface KitPlug {
  /** The part's header (`socket`). */
  header: string
  /** The board's header it takes (`edge`). */
  into: string
}

export interface KitPart {
  /** The instance id in the diagram the kit lays out (`pybit`). */
  id: string
  /** The part's id in the catalogue (`siyeenove-pybit`). */
  part: string
  /** The instance's name. */
  name: string
  /** The ids of the part's versions the kit works with. */
  variants?: string[]
  /** The one of `variants` the kit recommends. */
  recommended?: string
  /** Plugged into the board rather than wired. */
  plug?: KitPlug
}

/** A kit's texts in one language; what is not given stays English. */
export interface KitTexts {
  name?: string
  description?: string
  /** By version id, the kit's note on that version. */
  notes?: Record<string, string>
}

/** `kit.yaml`. */
export interface KitDefinition {
  kit: typeof KIT_VERSION
  /** kebab-case, the folder's name. */
  id: string
  name: string
  description?: string
  vendor?: string
  /** The icon beside the file (`icon.svg`). */
  icon?: string
  learnMoreUrl?: string
  board: KitBoard
  parts?: KitPart[]
  /** The ids of the block packs the kit loads. */
  packs?: string[]
  /** A hand-written note per version of the board, by the manifest's variant id. */
  notes?: Record<string, string>
  /** The kit's texts in other languages, by lower-case locale (`de`, `zh-cn`). */
  i18n?: Record<string, KitTexts>
}

/** One bundled kit: the folder's files, loaded at build time. */
export interface BundledKit {
  id: string
  kit: KitDefinition
  /** The icon file's text (`icon.svg`), or null. */
  icon: string | null
}

const KIT_KEYS = [
  'kit',
  'id',
  'name',
  'description',
  'vendor',
  'icon',
  'learnMoreUrl',
  'board',
  'parts',
  'packs',
  'notes',
  'i18n',
]
const BOARD_KEYS = ['id', 'variants', 'recommended']
const PART_KEYS = ['id', 'part', 'name', 'variants', 'recommended', 'plug']
const PLUG_KEYS = ['header', 'into']
const TEXT_KEYS = ['name', 'description', 'notes']
const INSTANCE_ID = /^[A-Za-z0-9_-]+$/
const HEADER_ID = /^[A-Za-z0-9_+\-.]+$/
const LOCALE = /^[a-z]{2,3}(?:-[a-z0-9]+)*$/
const ICON_FILE = /^[a-z0-9-]+\.svg$/
const WEB_URL = /^https?:\/\/\S+$/

/**
 * Reads a list of version ids and the one recommended among them.
 * @param c - collects the problems
 * @param path - where the owner is
 * @param raw - the owner (`board` or a part)
 * @returns the ids and the recommended one, where they are given
 */
function versionChoice(
  c: Checker,
  path: string,
  raw: Record<string, unknown>,
): Pick<KitBoard, 'variants' | 'recommended'> {
  const out: Pick<KitBoard, 'variants' | 'recommended'> = {}
  const variants = c.stringArray(`${path}.variants`, raw.variants, false, true)
  variants?.forEach((id, i) => {
    if (!KEBAB_ID.test(id)) c.fail(`${path}.variants[${i}]`, 'expected a version id')
    if (variants.indexOf(id) !== i) c.fail(`${path}.variants[${i}]`, `"${id}" is listed twice`)
  })
  if (variants) out.variants = variants
  const recommended = c.string(`${path}.recommended`, raw.recommended, false)
  if (recommended !== null) {
    if (!variants) c.fail(`${path}.recommended`, 'list the versions in "variants" first')
    else if (!variants.includes(recommended)) c.fail(`${path}.recommended`, `"${recommended}" is not in variants`)
    out.recommended = recommended
  }
  return out
}

/**
 * Reads texts by version id.
 * @param c - collects the problems
 * @param path - where they are
 * @param raw - the parsed value
 * @returns the texts, or null when there are none
 */
function notesOf(c: Checker, path: string, raw: unknown): Record<string, string> | null {
  const block = c.object(path, raw, false)
  if (!block) return null
  const out: Record<string, string> = {}
  for (const [id, text] of Object.entries(block)) {
    if (!KEBAB_ID.test(id)) c.fail(`${path}.${id}`, 'expected a version id')
    const note = c.string(`${path}.${id}`, text)
    if (note !== null) out[id] = note
  }
  return out
}

/**
 * Checks a parsed `kit.yaml`. Every problem is reported with its path.
 * @param input - the parsed document
 * @returns the kit or the list of errors
 */
export function validateKit(input: unknown): ValidationResult<KitDefinition> {
  const c = new Checker('kit')
  const none = null as unknown as KitDefinition
  const k = c.object('kit', input)
  if (!k) return c.result(none)
  c.onlyKeys('kit', k, KIT_KEYS)
  const version = c.number('kit.kit', k.kit, true, { integer: true })
  if (version !== null && version !== KIT_VERSION) c.fail('kit.kit', `unsupported version (expected ${KIT_VERSION})`)
  const kit: KitDefinition = {
    kit: KIT_VERSION,
    id: c.string('kit.id', k.id, true, KEBAB_ID, 'expected a kebab-case id') ?? '',
    name: c.string('kit.name', k.name) ?? '',
    board: { id: '' },
  }
  for (const key of ['description', 'vendor'] as const) {
    const text = c.string(`kit.${key}`, k[key], false)
    if (text !== null) kit[key] = text
  }
  const icon = c.string('kit.icon', k.icon, false, ICON_FILE, 'expected an SVG file name such as "icon.svg"')
  if (icon !== null) kit.icon = icon
  const learnMoreUrl = c.string('kit.learnMoreUrl', k.learnMoreUrl, false, WEB_URL, 'expected a web address')
  if (learnMoreUrl !== null) kit.learnMoreUrl = learnMoreUrl

  const board = c.object('kit.board', k.board)
  if (board) {
    c.onlyKeys('kit.board', board, BOARD_KEYS)
    kit.board = {
      id: c.string('kit.board.id', board.id, true, KEBAB_ID, 'expected a board id') ?? '',
      ...versionChoice(c, 'kit.board', board),
    }
  }

  const ids = new Set<string>()
  const parts = c.array('kit.parts', k.parts, false)
  parts?.forEach((raw, i) => {
    const at = `kit.parts[${i}]`
    const p = c.object(at, raw)
    if (!p) return
    c.onlyKeys(at, p, PART_KEYS)
    const id = c.string(`${at}.id`, p.id, true, INSTANCE_ID, 'expected an instance id (letters, digits, _ -)')
    if (id !== null) {
      if (id === BOARD_INSTANCE) c.fail(`${at}.id`, `"${BOARD_INSTANCE}" is the board's instance id`)
      else if (ids.has(id)) c.fail(`${at}.id`, `"${id}" is used twice`)
      ids.add(id)
    }
    const part: KitPart = {
      id: id ?? '',
      part: c.string(`${at}.part`, p.part, true, KEBAB_ID, 'expected a part id') ?? '',
      name: c.string(`${at}.name`, p.name) ?? '',
      ...versionChoice(c, at, p),
    }
    const plug = c.object(`${at}.plug`, p.plug, false)
    if (plug) {
      c.onlyKeys(`${at}.plug`, plug, PLUG_KEYS)
      const header = c.string(`${at}.plug.header`, plug.header, true, HEADER_ID, 'expected a header id')
      const into = c.string(`${at}.plug.into`, plug.into, true, HEADER_ID, "expected a header id of the board's")
      if (header !== null && into !== null) part.plug = { header, into }
    }
    ;(kit.parts ??= []).push(part)
  })

  const packs = c.stringArray('kit.packs', k.packs, false)
  packs?.forEach((id, i) => {
    if (!KEBAB_ID.test(id)) c.fail(`kit.packs[${i}]`, 'expected a pack id')
    if (packs.indexOf(id) !== i) c.fail(`kit.packs[${i}]`, `"${id}" is listed twice`)
  })
  if (packs) kit.packs = packs

  const versions = kit.board.variants
  const checkNotes = (path: string, notes: Record<string, string>): void => {
    for (const id of Object.keys(notes)) {
      if (versions && !versions.includes(id)) c.fail(`${path}.${id}`, `"${id}" is not in board.variants`)
    }
  }
  const notes = notesOf(c, 'kit.notes', k.notes)
  if (notes) {
    checkNotes('kit.notes', notes)
    kit.notes = notes
  }

  const i18n = c.object('kit.i18n', k.i18n, false)
  for (const [locale, raw] of Object.entries(i18n ?? {})) {
    const at = `kit.i18n.${locale}`
    if (!LOCALE.test(locale)) c.fail(at, 'expected a lower-case locale such as "de" or "zh-cn"')
    const t = c.object(at, raw)
    if (!t) continue
    c.onlyKeys(at, t, TEXT_KEYS)
    const texts: KitTexts = {}
    for (const key of ['name', 'description'] as const) {
      const text = c.string(`${at}.${key}`, t[key], false)
      if (text !== null) texts[key] = text
    }
    const translated = notesOf(c, `${at}.notes`, t.notes)
    if (translated) {
      for (const id of Object.keys(translated)) {
        if (!notes || !Object.hasOwn(notes, id)) c.fail(`${at}.notes.${id}`, 'the kit has no note for this version')
      }
      texts.notes = translated
    }
    ;(kit.i18n ??= {})[locale] = texts
  }
  return c.result(kit)
}

/**
 * `validateKit` that throws.
 * @param input - the parsed document
 * @param what - the file's name, for the error message
 * @returns the validated kit
 * @throws {BoardValidationError} listing every problem
 */
export function assertKit(input: unknown, what = 'kit'): KitDefinition {
  const result = validateKit(input)
  if (!result.ok) throw new BoardValidationError(`invalid ${what}`, result.errors)
  return result.value
}

/** What a kit's references are checked against. */
export interface KitCatalogue {
  /** The kit's board's manifest, or null when the board is unknown. */
  manifest: BoardManifest | null
  /** The parts, the board's own part included. */
  parts: Catalogue
  /** The ids of the packs that can be loaded. */
  packs: readonly string[]
}

/**
 * What a valid kit names that the catalogue does not have: the board, its versions, the parts, their versions
 * and headers, the packs.
 * @param kit - a validated kit
 * @param catalogue - the board's manifest, the parts and the pack ids
 * @returns the problems, with their paths; empty when everything is there
 */
export function kitReferenceProblems(kit: KitDefinition, catalogue: KitCatalogue): ValidationError[] {
  const problems: ValidationError[] = []
  const fail = (path: string, message: string): void => void problems.push({ path, message })
  const { manifest, parts } = catalogue
  if (manifest?.id !== kit.board.id) fail('kit.board.id', `no board "${kit.board.id}"`)
  else {
    const versions = (manifest.variants ?? []).map((variant) => variant.id)
    kit.board.variants?.forEach((id, i) => {
      if (!versions.includes(id)) fail(`kit.board.variants[${i}]`, `the board has no version "${id}"`)
    })
  }
  const boardPart = parts[kit.board.id]
  kit.parts?.forEach((entry, i) => {
    const part = parts[entry.part]
    if (!part) {
      fail(`kit.parts[${i}].part`, `no part "${entry.part}"`)
      return
    }
    entry.variants?.forEach((id, j) => {
      if (!part.variants || !Object.hasOwn(part.variants, id)) {
        fail(`kit.parts[${i}].variants[${j}]`, `the part has no version "${id}"`)
      }
    })
    if (!entry.plug) return
    if (!part.headers.some((header) => header.id === entry.plug?.header)) {
      fail(`kit.parts[${i}].plug.header`, `the part has no header "${entry.plug.header}"`)
    }
    if (!boardPart?.headers.some((header) => header.id === entry.plug?.into)) {
      fail(`kit.parts[${i}].plug.into`, `the board has no header "${entry.plug.into}"`)
    }
  })
  kit.packs?.forEach((id, i) => {
    if (!catalogue.packs.includes(id)) fail(`kit.packs[${i}]`, `no pack "${id}"`)
  })
  return problems
}

/** What `kitUses` reads of a pack: its blocks and its driver's text. */
export interface KitPackSource {
  pack: Pick<BlockPack, 'id'>
  blocks: BoardBlocks
  driver: string | null
}

/**
 * The Python texts of a block catalogue: templates, helpers, imports and hat code.
 * @param blocks - a block catalogue
 * @returns every non-empty Python text of its blocks, hats and menu items
 */
function pythonTexts(blocks: BoardBlocks): string[] {
  const out: string[] = []
  const all: BoardBlock[] = [
    ...blocks.categories.flatMap((category) => category.blocks.filter((block) => block !== '---')),
    ...(blocks.hats ?? []),
  ]
  for (const { python } of all) {
    out.push(
      python.code ?? '',
      ...(python.imports ?? []),
      ...Object.values(python.definitions ?? {}),
      python.instance?.code ?? '',
      python.hat?.condition ?? '',
      python.hat?.preamble ?? '',
      ...(python.hat?.imports ?? []),
    )
  }
  for (const category of blocks.categories) {
    for (const menu of Object.values(category.menus ?? {})) {
      for (const item of menu.items ?? []) if (item.python !== undefined) out.push(item.python)
    }
  }
  return out.filter((text) => text !== '')
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Whether Python text uses a module or one function of it. A simple scan of the text: a module is used where its
 * name stands on its own (`microphone.sound_level()`, `import microphone`); a function where it is called as an
 * attribute of the module or bare, as `from module import *` lets it be (`set_volume(5)`).
 * @param name - `module` or `module.function`
 * @param text - Python text
 * @returns true when the text uses it
 */
function uses(name: string, text: string): boolean {
  const dot = name.indexOf('.')
  if (dot < 0) return new RegExp(`(?<![\\w.])${escape(name)}\\b`).test(text)
  const module = escape(name.slice(0, dot))
  const func = escape(name.slice(dot + 1))
  return new RegExp(`(?<![\\w.])${module}\\.${func}\\b|(?<![\\w.])${func}\\s*\\(`).test(text)
}

/**
 * What a kit uses of its board, for `compareVariants`: the board pins its plugged parts' socket pins reach, with
 * the part's note on the pin as what the pin is for (pins without a note are not the kit's to speak of), and
 * the names of the board's versions' `without` that the kit's packs use.
 * @param kit - a validated kit
 * @param parts - the parts, the board's own part included (for the header a part is plugged into)
 * @param packs - the kit's packs (others are ignored)
 * @param manifest - the board's manifest as written
 * @returns the pins and calls; the kit's notes in English
 */
export function kitUses(
  kit: KitDefinition,
  parts: Catalogue,
  packs: readonly KitPackSource[],
  manifest: BoardManifest,
): KitUses {
  const pins: KitPinUse[] = []
  const boardPart = parts[kit.board.id]
  for (const entry of kit.parts ?? []) {
    const part = parts[entry.part]
    const plug = entry.plug
    if (!part || !plug) continue
    const socket = part.headers.find((header) => header.id === plug.header)
    const into = boardPart?.headers.find((header) => header.id === plug.into)
    if (!socket || !into) continue
    socket.pins.forEach((pinId, i) => {
      const what = part.pins[pinId].note
      const pin = into.pins.at(i)
      if (what !== undefined && pin !== undefined && !pins.some((use) => use.pin === pin)) pins.push({ pin, what })
    })
  }
  const texts = packs
    .filter((source) => (kit.packs ?? []).includes(source.pack.id))
    .flatMap((source) => [...pythonTexts(source.blocks), ...(source.driver === null ? [] : [source.driver])])
  const lacked = [...new Set((manifest.variants ?? []).flatMap((variant) => variant.without ?? []))]
  const calls = lacked.filter((name) => texts.some((text) => uses(name, text)))
  return { pins, calls, ...(kit.notes && { notes: kit.notes }) }
}

/**
 * The texts of a kit in one language: the language's own, else its base language's (`zh` for `zh-tw`).
 * @param kit - a kit
 * @param locale - the app's language
 * @returns the kit with its name, description and notes in that language where it has them
 */
export function localizeKit(kit: KitDefinition, locale: string): KitDefinition {
  const i18n = kit.i18n ?? {}
  const wanted = locale.toLowerCase()
  const language = wanted.split('-')[0]
  const texts = Object.hasOwn(i18n, wanted) ? i18n[wanted] : Object.hasOwn(i18n, language) ? i18n[language] : null
  if (!texts) return kit
  const out: KitDefinition = { ...kit, name: texts.name ?? kit.name }
  if (texts.description !== undefined) out.description = texts.description
  if (kit.notes && texts.notes) out.notes = { ...kit.notes, ...texts.notes }
  return out
}

/**
 * The wiring diagram with the kit laid out on it (docs/design-kits.md decision 5): the board, each of the kit's
 * parts that is not there yet, and the plugs that join them, the plugged parts placed in their sockets. The kit
 * is a starting point, so what the diagram already has stays: a part already placed under the kit's instance id
 * is kept as it is, and so is a plug already made.
 * @param kit - the kit to lay out
 * @param parts - the part definitions by id (the board's and the kit's parts among them)
 * @param diagram - the project's diagram, or null for none
 * @returns the diagram; null when the catalogue has not the kit's board
 */
export function kitDiagram(kit: KitDefinition, parts: Catalogue, diagram: Diagram | null = null): Diagram | null {
  const boardPart = parts[kit.board.id]
  if (!boardPart) return null
  const out: Diagram = diagram
    ? { ...diagram, parts: [...diagram.parts], wires: [...diagram.wires] }
    : { version: 1, parts: [], wires: [] }
  let board = out.parts.find((p) => p.id === BOARD_INSTANCE)
  if (!board) {
    board = { id: BOARD_INSTANCE, part: kit.board.id, name: boardPart.name, x: 4, y: 3 }
    out.parts.unshift(board)
  }
  const plugs = [...(out.plugs ?? [])]
  for (const entry of kit.parts ?? []) {
    const part = parts[entry.part]
    if (!part) continue
    if (!out.parts.some((p) => p.id === entry.id)) {
      // A part the board plugs into takes the board's place (the board then moves into its socket); any other goes
      // to the right of what is placed.
      const right = Math.max(...out.parts.map((p) => p.x + 30))
      const instance: DiagramPart = entry.plug
        ? { id: entry.id, part: entry.part, name: entry.name, x: board.x, y: board.y }
        : { id: entry.id, part: entry.part, name: entry.name, x: right, y: board.y }
      if (part.version) instance.version = part.version
      out.parts.push(instance)
    }
    const plug = entry.plug
    if (plug && !plugs.some((p) => p.part === BOARD_INSTANCE && p.into.part === entry.id)) {
      plugs.push({ part: BOARD_INSTANCE, header: plug.into, into: { part: entry.id, header: plug.header } })
    }
  }
  if (plugs.length) out.plugs = plugs
  return placePlugged(out, parts)
}
