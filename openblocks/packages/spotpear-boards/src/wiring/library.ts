/**
 * Catalogues of parts from outside this package (docs/design-wiring.md, decision 34): the `index.yaml` a site
 * serves, a part read from the text of its files, and the artwork that comes with it. Everything here is data
 * from elsewhere, so it is checked before it is used: a part from a catalogue cannot be a board, cannot take
 * the place of a bundled part, and brings no rule set (the protections of decision 6 are not its to change).
 */
import type { ValidationResult } from '../types'
import { BoardValidationError, Checker, KEBAB_ID } from '../validation'
import { assertPart, parseYaml } from './parse'
import type { PartDefinition, PartSource } from './types'

/** The catalogue format's version. */
export const CATALOGUE_VERSION = 1
/** The largest part file, picture and number of parts a catalogue may bring. */
export const CATALOGUE_LIMITS = { yamlBytes: 64 * 1024, artBytes: 128 * 1024, parts: 200 } as const

/** A named set of parts that is added to the parts list in one go. */
export interface CatalogueGroup {
  id: string
  name: string
  description?: string
  parts: string[]
}

/** What a site says it offers. */
export interface CatalogueIndex {
  catalogue: typeof CATALOGUE_VERSION
  id: string
  name: string
  description?: string
  /** Display names of the catalogue's own categories, by category id. */
  categories: Record<string, string>
  groups: CatalogueGroup[]
  /** Every part with the path of its `part.yaml`, relative to the index. */
  parts: { id: string; path: string }[]
  /** The catalogue's texts in other languages, by locale; see `localizeIndex`. */
  i18n?: Record<string, IndexTexts>
}

/** A catalogue's texts in one language; what is not given stays as the index states it. */
export interface IndexTexts {
  name?: string
  description?: string
  /** Category id -> its name. */
  categories?: Record<string, string>
  /** Group id -> its name and description. */
  groups?: Record<string, { name?: string; description?: string }>
}

const INDEX_KEYS = ['catalogue', 'id', 'name', 'description', 'categories', 'groups', 'parts', 'i18n']
const LOCALE = /^[a-z]{2,3}(?:-[a-z0-9]+)*$/
const GROUP_KEYS = ['id', 'name', 'description', 'parts']
/** A path below the index: no scheme, no leading slash, no `..`. */
const RELATIVE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._\-/]+\.yaml$/
const CATEGORY_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/

/**
 * Checks a parsed `index.yaml`.
 * @param input - the parsed document
 * @returns the index (typed) or the list of errors
 */
export function validateCatalogueIndex(input: unknown): ValidationResult<CatalogueIndex> {
  const c = new Checker('index')
  const none = null as unknown as CatalogueIndex
  const d = c.object('index', input)
  if (!d) return c.result(none)
  c.onlyKeys('index', d, INDEX_KEYS)
  const version = c.number('index.catalogue', d.catalogue, true, { integer: true })
  if (version !== null && version !== CATALOGUE_VERSION) {
    c.fail('index.catalogue', `unsupported version (expected ${CATALOGUE_VERSION})`)
  }
  const id = c.string('index.id', d.id, true, KEBAB_ID, 'expected a lower-case id such as "my-parts"')
  const name = c.string('index.name', d.name)
  const index: CatalogueIndex = {
    catalogue: CATALOGUE_VERSION,
    id: id ?? '',
    name: name ?? '',
    categories: {},
    groups: [],
    parts: [],
  }
  const description = c.string('index.description', d.description, false)
  if (description !== null) index.description = description

  const categories = c.object('index.categories', d.categories, false)
  for (const [key, value] of Object.entries(categories ?? {})) {
    if (!CATEGORY_ID.test(key)) c.fail(`index.categories.${key}`, 'expected a lower-case category id')
    const label = c.string(`index.categories.${key}`, value)
    if (label !== null) index.categories[key] = label
  }

  const seen = new Set<string>()
  const parts = c.array('index.parts', d.parts, false) ?? []
  if (parts.length > CATALOGUE_LIMITS.parts) {
    c.fail('index.parts', `a catalogue lists at most ${CATALOGUE_LIMITS.parts} parts`)
  }
  parts.slice(0, CATALOGUE_LIMITS.parts).forEach((raw, i) => {
    const path = `index.parts[${i}]`
    const p = c.object(path, raw)
    if (!p) return
    c.onlyKeys(path, p, ['id', 'path'])
    const partId = c.string(`${path}.id`, p.id, true, KEBAB_ID, 'expected a part id')
    const file = c.string(
      `${path}.path`,
      p.path,
      true,
      RELATIVE_PATH,
      'expected a path below the index ending in .yaml',
    )
    if (partId === null || file === null) return
    if (seen.has(partId)) c.fail(`${path}.id`, `duplicate part "${partId}"`)
    seen.add(partId)
    index.parts.push({ id: partId, path: file })
  })

  const groupIds = new Set<string>()
  c.array('index.groups', d.groups, false)?.forEach((raw, i) => {
    const path = `index.groups[${i}]`
    const g = c.object(path, raw)
    if (!g) return
    c.onlyKeys(path, g, GROUP_KEYS)
    const groupId = c.string(`${path}.id`, g.id, true, KEBAB_ID, 'expected a group id')
    const groupName = c.string(`${path}.name`, g.name)
    const members = c.stringArray(`${path}.parts`, g.parts, true, true)
    if (groupId === null || groupName === null || members === null) return
    if (groupIds.has(groupId)) c.fail(`${path}.id`, `duplicate group "${groupId}"`)
    groupIds.add(groupId)
    members.forEach((member, k) => {
      if (!KEBAB_ID.test(member)) c.fail(`${path}.parts[${k}]`, 'expected a part id')
      // An index without `parts` (the bundled one) takes its parts from elsewhere, which checks them itself.
      else if (d.parts !== undefined && !seen.has(member)) {
        c.fail(`${path}.parts[${k}]`, `"${member}" is not one of the parts this index lists`)
      }
    })
    const group: CatalogueGroup = { id: groupId, name: groupName, parts: members }
    const text = c.string(`${path}.description`, g.description, false)
    if (text !== null) group.description = text
    index.groups.push(group)
  })

  for (const [locale, raw] of Object.entries(c.object('index.i18n', d.i18n, false) ?? {})) {
    const at = `index.i18n.${locale}`
    if (!LOCALE.test(locale)) c.fail(at, 'expected a lower-case locale such as "de" or "zh-cn"')
    const t = c.object(at, raw)
    if (!t) continue
    c.onlyKeys(at, t, ['name', 'description', 'categories', 'groups'])
    const texts: IndexTexts = {}
    const localName = c.string(`${at}.name`, t.name, false)
    if (localName !== null) texts.name = localName
    const localDescription = c.string(`${at}.description`, t.description, false)
    if (localDescription !== null) texts.description = localDescription
    for (const [key, value] of Object.entries(c.object(`${at}.categories`, t.categories, false) ?? {})) {
      const label = c.string(`${at}.categories.${key}`, value)
      if (label !== null) (texts.categories ??= {})[key] = label
    }
    for (const [key, value] of Object.entries(c.object(`${at}.groups`, t.groups, false) ?? {})) {
      const g = c.object(`${at}.groups.${key}`, value)
      if (!g) continue
      c.onlyKeys(`${at}.groups.${key}`, g, ['name', 'description'])
      const groupTexts: { name?: string; description?: string } = {}
      const groupName = c.string(`${at}.groups.${key}.name`, g.name, false)
      if (groupName !== null) groupTexts.name = groupName
      const groupText = c.string(`${at}.groups.${key}.description`, g.description, false)
      if (groupText !== null) groupTexts.description = groupText
      ;(texts.groups ??= {})[key] = groupTexts
    }
    ;(index.i18n ??= {})[locale] = texts
  }
  return c.result(index)
}

/**
 * The texts of a locale: its own (`zh-cn`), else those of its language (`zh`).
 * @param i18n - texts by locale
 * @param locale - the app's language
 * @returns the texts, or undefined when the language is not there
 */
function textsFor<T>(i18n: Record<string, T> | undefined, locale: string): T | undefined {
  if (!i18n) return undefined
  const wanted = locale.toLowerCase()
  if (Object.hasOwn(i18n, wanted)) return i18n[wanted]
  const language = wanted.split('-')[0]
  return Object.hasOwn(i18n, language) ? i18n[language] : undefined
}

/**
 * A part as a language shows it: its name, description and parameter labels from its `i18n` block.
 * @param part - the part definition
 * @param locale - the app's language (`de`, `zh-cn`)
 * @returns the part, the same object when it has nothing for the language
 */
export function localizePart(part: PartDefinition, locale: string): PartDefinition {
  const texts = textsFor(part.i18n, locale)
  if (!texts) return part
  const out: PartDefinition = { ...part, name: texts.name ?? part.name }
  if (texts.description !== undefined) out.description = texts.description
  if (part.params && texts.params) {
    const labels = texts.params
    out.params = Object.fromEntries(
      Object.entries(part.params).map(([id, param]) => [
        id,
        Object.hasOwn(labels, id) ? { ...param, label: labels[id] } : param,
      ]),
    )
  }
  return out
}

/**
 * A catalogue's index as a language shows it: its name, its description, its categories and its groups.
 * @param index - a catalogue's index, bundled or fetched
 * @param locale - the app's language
 * @returns the index, the same object when it has nothing for the language
 */
export function localizeIndex(index: CatalogueIndex, locale: string): CatalogueIndex {
  const texts = textsFor(index.i18n, locale)
  if (!texts) return index
  const out: CatalogueIndex = {
    ...index,
    name: texts.name ?? index.name,
    categories: { ...index.categories, ...texts.categories },
    groups: index.groups.map((group) => {
      const local = texts.groups && Object.hasOwn(texts.groups, group.id) ? texts.groups[group.id] : undefined
      return local ? { ...group, ...local } : group
    }),
  }
  if (texts.description !== undefined) out.description = texts.description
  return out
}

/**
 * `validateCatalogueIndex` that throws.
 * @param input - the parsed document
 * @param what - the file's name, for the error message
 * @returns the validated index
 * @throws {BoardValidationError} listing every problem
 */
export function assertCatalogueIndex(input: unknown, what = 'index.yaml'): CatalogueIndex {
  const result = validateCatalogueIndex(input)
  if (!result.ok) throw new BoardValidationError(`invalid ${what}`, result.errors)
  return result.value
}

/**
 * Says what is wrong with a part's picture. A picture is drawn as an image, where a browser runs no script and
 * loads nothing; this check keeps out what has no business in one all the same, so a picture stays a picture
 * wherever it is shown later.
 * @param svg - the file's text
 * @returns the problem, or null for a picture that can be used
 */
export function validateArt(svg: string): string | null {
  if (svg.length > CATALOGUE_LIMITS.artBytes)
    return `the picture is larger than ${CATALOGUE_LIMITS.artBytes / 1024} KiB`
  if (!/^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/.test(svg)) return 'the picture is not an SVG file'
  if (/<\s*(?:script|foreignObject|iframe|object|embed|image|use|style|a)[\s>/]/i.test(svg)) {
    return 'the picture has an element that is not allowed (script, style, image, use, link or embedded page)'
  }
  if (/\son[a-z]+\s*=/i.test(svg)) return 'the picture has an event handler'
  // `url(#name)` points at a gradient or clip path of the picture itself.
  if (/(?:href|src)\s*=/i.test(svg) || /url\s*\(\s*(?!['"]?#)/i.test(svg) || /<!ENTITY|<!DOCTYPE/i.test(svg)) {
    return 'the picture refers to something outside itself'
  }
  return null
}

/**
 * A part from the text of its files, checked: what a catalogue from a site or a saved project brings.
 * @param source - the text of `part.yaml`, and of the picture it names
 * @param what - where it came from, for the error message
 * @returns the part definition, with its picture
 * @throws {Error} when the part is invalid, is a board, or its picture cannot be used
 */
export function partFromSource(source: PartSource, what: string): PartDefinition {
  if (source.yaml.length > CATALOGUE_LIMITS.yamlBytes) {
    throw new Error(`${what}: the file is larger than ${CATALOGUE_LIMITS.yamlBytes / 1024} KiB`)
  }
  const part = assertPart(parseYaml(source.yaml, what), what)
  if (part.kind === 'board') throw new Error(`${what}: a board comes with the editor, not from a catalogue`)
  if (part.art) {
    if (source.art === undefined) throw new Error(`${what}: "art" names ${part.art}, which is not there`)
    const problem = validateArt(source.art)
    if (problem) throw new Error(`${what}: ${problem}`)
    part.artSvg = source.art
  }
  return part
}
