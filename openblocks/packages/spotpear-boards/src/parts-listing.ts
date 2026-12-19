/**
 * The parts listing (`parts/listing.json`, docs/design-parts-catalogue.md): every part found in the driver and
 * extension ecosystems, with what it takes to use it on our boards. `tools/parts-survey/survey.py` writes it;
 * `validatePartsListing` checks it the way `schema/parts-listing.schema.json` describes it, and
 * `loadPartsListing` loads it on demand, as a chunk of its own, so the editor does not carry it until the parts
 * library opens.
 */
import type { ValidationResult } from './types'
import { BoardValidationError, Checker, KEBAB_ID } from './validation'

/** The listing format's version (`"listing": 1`). */
export const PARTS_LISTING_VERSION = 1
/** The parts library's categories. */
export const LISTING_CATEGORIES = [
  'basics',
  'power',
  'sensors',
  'motors',
  'sound',
  'lights',
  'displays',
  'input',
  'communication',
  'prototyping',
  'kits',
  'expansion',
  'other',
] as const
export const LISTING_KINDS = ['chip', 'module', 'kit', 'expansion', 'part'] as const
export const LISTING_BUSES = ['gpio', 'pwm', 'adc', 'i2c', 'spi', 'uart', 'onewire', 'i2s'] as const
/**
 * Best first: a bundled part; the editor's own pin blocks (no part to wire yet); a MicroPython driver; a MakeCode
 * extension that imports; nothing yet.
 */
export const LISTING_STATUSES = ['ready', 'pins', 'driver', 'makecode', 'unsupported'] as const
/** The statuses an entry that needs no driver (`pinLevel`) can have. */
const PIN_LEVEL_STATUSES: readonly ListingStatus[] = ['ready', 'pins']
export const LISTING_SUPPORT = ['yes', 'maybe', 'no', 'unknown'] as const
/** The targets of `boards`: the micro:bit V2, and the SpotPear ESP32-C3 and S3 boards together. */
export const LISTING_TARGETS = ['bbc-microbit', 'esp32'] as const
export const LISTING_SOURCE_KINDS = ['spotpear', 'adafruit', 'micropython-lib', 'makecode'] as const
/** The routes that work today: add the bundled part, or import the MakeCode extension. */
export const LISTING_ROUTE_KINDS = ['part', 'makecode'] as const
/** The source kind each route takes. */
const ROUTE_SOURCE: Record<ListingRouteKind, ListingSourceKind> = { part: 'spotpear', makecode: 'makecode' }
/** What an Adafruit library needs beyond the buses MicroPython also has (`portable`: nothing more). */
export const ADAFRUIT_TIERS = [
  'portable',
  'displayio',
  'ble',
  'audio',
  'chip-specific',
  'network',
  'pulse',
  'linux',
] as const
export const IMPORT_OUTCOMES = ['valid', 'no blocks', 'invalid', 'not imported', 'crash', 'missing'] as const
/** How many of an imported extension's blocks work on a target. */
export const IMPORT_SHARES = ['all', 'some', 'none'] as const
/** Whether an extension's C++ built for a target's firmware in the C++ coverage snapshot. */
export const CPP_STATUSES = [
  'linked',
  'compile-error',
  'link-error',
  'no-functions',
  'no-sources',
  'unknown',
] as const

/**
 * Where a description came from: `ours` (the survey's overrides) or one field of one file of a source.
 */
export const DESCRIPTION_FIELDS = [
  'ours',
  'part.yaml',
  'manifest.description',
  'pyproject.description',
  'docstring',
  'pxt.description',
  'readme',
] as const

export type DescriptionField = (typeof DESCRIPTION_FIELDS)[number]
export type ListingCategory = (typeof LISTING_CATEGORIES)[number]
export type ListingKind = (typeof LISTING_KINDS)[number]
export type ListingBus = (typeof LISTING_BUSES)[number]
export type ListingStatus = (typeof LISTING_STATUSES)[number]
export type ListingSupport = (typeof LISTING_SUPPORT)[number]
export type ListingTarget = (typeof LISTING_TARGETS)[number]
export type ListingSourceKind = (typeof LISTING_SOURCE_KINDS)[number]
export type ListingRouteKind = (typeof LISTING_ROUTE_KINDS)[number]
export type AdafruitTier = (typeof ADAFRUIT_TIERS)[number]
export type ImportOutcome = (typeof IMPORT_OUTCOMES)[number]
export type ImportShare = (typeof IMPORT_SHARES)[number]
export type CppStatus = (typeof CPP_STATUSES)[number]

/** What a source kind is and which version of it was read. */
export interface ListingSourceInfo {
  name: string
  version?: string
  url?: string
}

interface SourceBase {
  licence?: string
  url?: string
}

export interface SpotpearSource extends SourceBase {
  kind: 'spotpear'
  part: string
}

export interface AdafruitSource extends SourceBase {
  kind: 'adafruit'
  module: string
  version?: string
  tier: AdafruitTier
  needs: string[]
  lines: number
}

export interface MicropythonLibSource extends SourceBase {
  kind: 'micropython-lib'
  module: string
  lines: number
  needs?: string[]
}

export interface MakeCodeSource extends SourceBase {
  kind: 'makecode'
  repo: string
  approved: boolean
  tags?: string[]
  commit?: string
  import: { outcome: ImportOutcome; blocks: number } & Record<ListingTarget, ImportShare>
  cpp?: Record<ListingTarget, CppStatus>
}

export type ListingSource = SpotpearSource | AdafruitSource | MicropythonLibSource | MakeCodeSource

/** Where an entry's description came from (added 2026-12-19). */
export interface DescriptionFrom {
  /** The index in the entry's `sources`; absent for our own words. */
  source?: number
  field: DescriptionField
  /** The raw file at the source's pinned tag or commit; absent for our own words. */
  url?: string
  /** Text appended from other files of the same source. */
  also?: { field: DescriptionField; url: string }[]
}

/**
 * A route that works today (added 2026-12-19): add the bundled part (`part`, a `spotpear` source) or import the
 * MakeCode extension (`makecode`, a `makecode` source whose import is valid), on the targets where it works.
 */
export interface ListingRoute {
  kind: ListingRouteKind
  /** The index in the entry's `sources`. */
  source: number
  targets: ListingTarget[]
}

/** One chip or product. */
export interface ListingEntry {
  id: string
  name: string
  /** Our own words: written in the survey's overrides or generated from category, kind and keywords. */
  title: string
  /** Extracted from a source (see `descriptionFrom`), or ours. */
  description: string
  descriptionFrom?: DescriptionFrom
  category: ListingCategory
  kind: ListingKind
  chips: string[]
  bus: ListingBus[]
  i2cAddresses: string[]
  keywords: string[]
  status: ListingStatus
  /** Only for `ready`: the bundled part's id. */
  part?: string
  /**
   * Added 2026-12-19, only for `ready` and `pins` (always for `pins`): the part needs no driver and no pack, the
   * board's own blocks drive it (the pin blocks, or the UART blocks for a serial module). Written only when true.
   */
  pinLevel?: true
  boards: Record<ListingTarget, ListingSupport>
  reason?: string
  /** At least one, except for an unsupported or pins entry no source covers (then `reason` says why). */
  sources: ListingSource[]
  /** The routes that work today, whatever the status (added 2026-12-19; the survey writes it for every entry). */
  routes?: ListingRoute[]
}

export interface PartsListing {
  listing: typeof PARTS_LISTING_VERSION
  /** YYYY-MM-DD, a date only. */
  generated: string
  sources: Partial<Record<ListingSourceKind, ListingSourceInfo>>
  entries: ListingEntry[]
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const I2C_ADDRESS = /^0x[0-9A-F]{2}$/
const REPO = /^[^/\s]+\/[^/\s]+$/
const COMMIT = /^[0-9a-f]{7,40}$/
const HTTPS = /^https:\/\//
const ENTRY_KEYS = [
  'id',
  'name',
  'title',
  'description',
  'descriptionFrom',
  'category',
  'kind',
  'chips',
  'bus',
  'i2cAddresses',
  'keywords',
  'status',
  'part',
  'pinLevel',
  'boards',
  'reason',
  'sources',
  'routes',
] as const
const SOURCE_KEYS: Record<ListingSourceKind, readonly string[]> = {
  spotpear: ['kind', 'part', 'licence', 'url'],
  adafruit: ['kind', 'module', 'licence', 'url', 'version', 'tier', 'needs', 'lines'],
  'micropython-lib': ['kind', 'module', 'licence', 'url', 'lines', 'needs'],
  makecode: ['kind', 'repo', 'licence', 'url', 'approved', 'tags', 'commit', 'import', 'cpp'],
}

function checkSource(c: Checker, path: string, raw: unknown, declared: Set<string>): ListingSource | null {
  const s = c.object(path, raw)
  if (!s) return null
  const kind = c.oneOf(`${path}.kind`, s.kind, LISTING_SOURCE_KINDS)
  if (kind === null) return null
  if (!declared.has(kind)) c.fail(`${path}.kind`, `source kind "${kind}" is not declared in listing.sources`)
  c.onlyKeys(path, s, SOURCE_KEYS[kind])
  c.string(`${path}.licence`, s.licence)
  c.string(`${path}.url`, s.url, true, HTTPS, 'expected an https address')
  switch (kind) {
    case 'spotpear':
      c.string(`${path}.part`, s.part, true, KEBAB_ID, 'expected a part id')
      break
    case 'adafruit':
      c.string(`${path}.module`, s.module)
      c.string(`${path}.version`, s.version, false)
      c.oneOf(`${path}.tier`, s.tier, ADAFRUIT_TIERS)
      c.stringArray(`${path}.needs`, s.needs)
      c.number(`${path}.lines`, s.lines, true, { integer: true, min: 0 })
      break
    case 'micropython-lib':
      c.string(`${path}.module`, s.module)
      c.number(`${path}.lines`, s.lines, true, { integer: true, min: 0 })
      c.stringArray(`${path}.needs`, s.needs, false)
      break
    case 'makecode': {
      c.string(`${path}.repo`, s.repo, true, REPO, 'expected owner/repository')
      c.boolean(`${path}.approved`, s.approved)
      c.stringArray(`${path}.tags`, s.tags, false)
      c.string(`${path}.commit`, s.commit, false, COMMIT, 'expected a git commit')
      const imp = c.object(`${path}.import`, s.import)
      if (imp) {
        c.onlyKeys(`${path}.import`, imp, ['outcome', 'blocks', ...LISTING_TARGETS])
        c.oneOf(`${path}.import.outcome`, imp.outcome, IMPORT_OUTCOMES)
        c.number(`${path}.import.blocks`, imp.blocks, true, { integer: true, min: 0 })
        for (const t of LISTING_TARGETS) c.oneOf(`${path}.import.${t}`, imp[t], IMPORT_SHARES)
      }
      const cpp = c.object(`${path}.cpp`, s.cpp, false)
      if (cpp) {
        c.onlyKeys(`${path}.cpp`, cpp, LISTING_TARGETS)
        for (const t of LISTING_TARGETS) c.oneOf(`${path}.cpp.${t}`, cpp[t], CPP_STATUSES)
      }
      break
    }
  }
  return s as unknown as ListingSource
}

function checkRoute(
  c: Checker,
  path: string,
  raw: unknown,
  sources: unknown[],
  boards: Record<string, unknown> | null,
): void {
  const r = c.object(path, raw)
  if (!r) return
  c.onlyKeys(path, r, ['kind', 'source', 'targets'])
  const kind = c.oneOf(`${path}.kind`, r.kind, LISTING_ROUTE_KINDS)
  const index = c.number(`${path}.source`, r.source, true, { integer: true, min: 0 })
  const targets = c.array(`${path}.targets`, r.targets, true, true)
  targets?.forEach((t, j) => {
    const target = c.oneOf(`${path}.targets[${j}]`, t, LISTING_TARGETS)
    if (target !== null && boards?.[target] === 'no') {
      c.fail(`${path}.targets[${j}]`, `the entry's answer for ${target} is "no"`)
    }
  })
  if (targets && new Set(targets).size !== targets.length) c.fail(`${path}.targets`, 'a target is named twice')
  if (kind === null || index === null) return
  const source = sources[index] as Record<string, unknown> | undefined
  if (!source) {
    c.fail(`${path}.source`, 'there is no source with this index')
  } else if (source.kind !== ROUTE_SOURCE[kind]) {
    c.fail(`${path}.source`, `a ${kind} route takes a ${ROUTE_SOURCE[kind]} source, not ${String(source.kind)}`)
  } else if (kind === 'makecode' && (source.import as Record<string, unknown> | undefined)?.outcome !== 'valid') {
    c.fail(`${path}.source`, 'a makecode route takes an extension whose import is valid')
  }
}

function checkDescriptionFrom(c: Checker, path: string, raw: unknown, sourceCount: number): void {
  const o = c.object(path, raw)
  if (!o) return
  c.onlyKeys(path, o, ['source', 'field', 'url', 'also'])
  const field = c.oneOf(`${path}.field`, o.field, DESCRIPTION_FIELDS)
  if (field === 'ours') {
    if (o.source !== undefined || o.url !== undefined) c.fail(path, 'our own words name no source and no address')
    return
  }
  const source = c.number(`${path}.source`, o.source, true, { integer: true, min: 0 })
  if (source !== null && source >= sourceCount) c.fail(`${path}.source`, 'there is no source with this index')
  c.string(`${path}.url`, o.url, true, HTTPS, 'expected an https address')
  c.array(`${path}.also`, o.also, false)?.forEach((item, i) => {
    const a = c.object(`${path}.also[${i}]`, item)
    if (!a) return
    c.onlyKeys(`${path}.also[${i}]`, a, ['field', 'url'])
    c.oneOf(`${path}.also[${i}].field`, a.field, DESCRIPTION_FIELDS)
    c.string(`${path}.also[${i}].url`, a.url, true, HTTPS, 'expected an https address')
  })
}

/**
 * Checks a parsed `listing.json`: the shape of `schema/parts-listing.schema.json`, and what a schema cannot say:
 * ids are unique, `part` is given exactly for status `ready`, `pinLevel` (true) only for `ready` and `pins` and
 * always for `pins`, a `pins` entry gives its reason, every source's kind is declared in `sources`, a
 * description says where it came from (`descriptionFrom`, pointing at one of the entry's sources), an entry
 * without sources (only an unsupported or pins one) gives its reason, and each route points at a source of the kind it
 * takes (a makecode route at an extension whose import is valid) on targets the entry does not answer "no" for.
 * @param input - the parsed document
 * @returns the listing (typed) or the list of errors
 */
export function validatePartsListing(input: unknown): ValidationResult<PartsListing> {
  const c = new Checker('listing')
  const none = null as unknown as PartsListing
  const d = c.object('listing', input)
  if (!d) return c.result(none)
  c.onlyKeys('listing', d, ['listing', 'generated', 'sources', 'entries'])
  const version = c.number('listing.listing', d.listing, true, { integer: true })
  if (version !== null && version !== PARTS_LISTING_VERSION) {
    c.fail('listing.listing', `unsupported version (expected ${PARTS_LISTING_VERSION})`)
  }
  c.string('listing.generated', d.generated, true, DATE, 'expected a date (YYYY-MM-DD) without a time of day')

  const declared = new Set<string>()
  const sources = c.object('listing.sources', d.sources)
  for (const [kind, raw] of Object.entries(sources ?? {})) {
    const path = `listing.sources.${kind}`
    if (!(LISTING_SOURCE_KINDS as readonly string[]).includes(kind)) {
      c.fail(path, `unknown source kind (allowed: ${LISTING_SOURCE_KINDS.join(', ')})`)
      continue
    }
    const info = c.object(path, raw)
    if (!info) continue
    c.onlyKeys(path, info, ['name', 'version', 'url'])
    c.string(`${path}.name`, info.name)
    c.string(`${path}.version`, info.version, false)
    c.string(`${path}.url`, info.url, false, HTTPS, 'expected an https address')
    declared.add(kind)
  }

  const ids = new Set<string>()
  c.array('listing.entries', d.entries)?.forEach((raw, i) => {
    const path = `listing.entries[${i}]`
    const e = c.object(path, raw)
    if (!e) return
    c.onlyKeys(path, e, ENTRY_KEYS)
    const id = c.string(`${path}.id`, e.id, true, KEBAB_ID, 'expected a kebab-case id')
    if (id !== null) {
      if (ids.has(id)) c.fail(`${path}.id`, `duplicate id "${id}"`)
      ids.add(id)
    }
    c.string(`${path}.name`, e.name)
    c.string(`${path}.title`, e.title)
    c.string(`${path}.description`, e.description, false)
    if (e.description === undefined) c.fail(`${path}.description`, 'required')
    c.oneOf(`${path}.category`, e.category, LISTING_CATEGORIES)
    c.oneOf(`${path}.kind`, e.kind, LISTING_KINDS)
    c.stringArray(`${path}.chips`, e.chips)
    const bus = c.array(`${path}.bus`, e.bus)
    bus?.forEach((b, j) => c.oneOf(`${path}.bus[${j}]`, b, LISTING_BUSES))
    if (bus && new Set(bus).size !== bus.length) c.fail(`${path}.bus`, 'a bus is named twice')
    c.stringArray(`${path}.i2cAddresses`, e.i2cAddresses)?.forEach((a, j) => {
      if (!I2C_ADDRESS.test(a)) c.fail(`${path}.i2cAddresses[${j}]`, 'expected an address such as 0x3C')
    })
    c.stringArray(`${path}.keywords`, e.keywords)
    const status = c.oneOf(`${path}.status`, e.status, LISTING_STATUSES)
    if (status === 'ready') c.string(`${path}.part`, e.part, true, KEBAB_ID, 'expected the bundled part id')
    else if (e.part !== undefined) c.fail(`${path}.part`, 'only an entry with status "ready" names a part')
    const boards = c.object(`${path}.boards`, e.boards)
    if (boards) {
      c.onlyKeys(`${path}.boards`, boards, LISTING_TARGETS)
      for (const t of LISTING_TARGETS) c.oneOf(`${path}.boards.${t}`, boards[t], LISTING_SUPPORT)
    }
    c.string(`${path}.reason`, e.reason, false)
    if (e.pinLevel !== undefined && e.pinLevel !== true) {
      c.fail(`${path}.pinLevel`, 'expected true (left out when the entry needs a driver)')
    } else if (e.pinLevel === true && status !== null && !PIN_LEVEL_STATUSES.includes(status)) {
      c.fail(`${path}.pinLevel`, 'only an entry with status "ready" or "pins" uses the pin blocks')
    }
    if (status === 'pins') {
      if (e.pinLevel !== true) c.fail(`${path}.pinLevel`, 'required for status "pins": it needs no driver')
      if (typeof e.reason !== 'string' || e.reason === '') {
        c.fail(`${path}.reason`, 'required for status "pins": what to watch, and that no part is there to wire')
      }
    }
    const unsourced = status === 'unsupported' || status === 'pins'
    const entrySources = c.array(`${path}.sources`, e.sources, true, !unsourced)
    entrySources?.forEach((s, j) => checkSource(c, `${path}.sources[${j}]`, s, declared))
    if (entrySources?.length === 0 && !e.reason) {
      c.fail(`${path}.reason`, 'required for an entry no source covers: why it is unsupported or what to watch')
    }
    c.array(`${path}.routes`, e.routes, false)?.forEach((r, j) =>
      checkRoute(c, `${path}.routes[${j}]`, r, entrySources ?? [], boards),
    )
    if (e.descriptionFrom !== undefined) {
      checkDescriptionFrom(c, `${path}.descriptionFrom`, e.descriptionFrom, entrySources?.length ?? 0)
    } else if (typeof e.description === 'string' && e.description !== '') {
      c.fail(`${path}.descriptionFrom`, 'required with a description: where the text came from')
    }
  })
  return c.result(d as unknown as PartsListing)
}

/**
 * `validatePartsListing` that throws.
 * @param input - the parsed document
 * @param what - the file's name, for the error message
 * @returns the validated listing
 * @throws {BoardValidationError} listing every problem
 */
export function assertPartsListing(input: unknown, what = 'listing.json'): PartsListing {
  const result = validatePartsListing(input)
  if (!result.ok) throw new BoardValidationError(`invalid ${what}`, result.errors)
  return result.value
}

/**
 * The bundled listing, loaded on first use: the file is a chunk of its own (a dynamic import), fetched only when
 * this is called, so code that never calls it does not carry the listing.
 * @returns the listing, checked
 * @throws {BoardValidationError} when the bundled file is not a valid listing
 */
export async function loadPartsListing(): Promise<PartsListing> {
  const module = await import('../parts/listing.json')
  return assertPartsListing(module.default)
}
