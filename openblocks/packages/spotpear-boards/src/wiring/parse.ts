/**
 * Reading and checking the wiring files: `part.yaml` (a board, module or passive part), a rule set and a
 * project's diagram. The YAML is the JSON-compatible subset of YAML 1.2: no anchors, aliases, merge keys or
 * custom tags, so a file is plain data that a form-based editor can rewrite. Every problem is reported with its
 * path, the way the manifest validators do.
 */
import { isAlias, isNode, parseDocument, visit } from 'yaml'
import { VARIANT_FACTS, type ValidationResult } from '../types'
import { BoardValidationError, Checker, isObject, KEBAB_ID, type JsonObject } from '../validation'
import {
  CHECKS,
  CONTROL_KINDS,
  DIAGRAM_VERSION,
  DIRECTIONS,
  ELEMENTS,
  EXITS,
  HEADER_SIDES,
  LEVELS,
  OUTLINE_SHAPES,
  PARAM_FACTS,
  PARAM_TYPES,
  PART_KINDS,
  PART_VERSION,
  PIN_TYPES,
  RULES_VERSION,
  VARIANT_PIN_FACTS,
  type CheckName,
  type Diagram,
  type DiagramPart,
  type DiagramPlug,
  type DiagramWire,
  type Level,
  type MatrixRule,
  type PartControl,
  type PartDefinition,
  type PartHeader,
  type PartOutline,
  type PartVariant,
  type PartVariantPin,
  type PartParam,
  type PartPin,
  type PartSource,
  type PartTexts,
  type PinType,
  type RuleSet,
  type SignalRule,
  type TagRule,
} from './types'

/** Pin and header ids: what a wire writes after the colon (`IO6`, `3V3`, `V+`). No colon, no white space. */
export const PIN_ID = /^[A-Za-z0-9_+\-.]+$/
/** Instance ids in a diagram. */
export const INSTANCE_ID = /^[A-Za-z0-9_-]+$/
/** Verdict codes. */
const CODE = /^[A-Z][A-Z0-9-]*$/
/** Signal roles and tags. */
const NAME = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/

/**
 * Parses a YAML document of the restricted subset.
 * @param text - the file's text
 * @param what - the file's name, for the error message
 * @returns the document as plain JSON data
 * @throws {Error} when the text is not valid YAML or uses anchors, aliases, merge keys or tags
 */
export function parseYaml(text: string, what: string): unknown {
  const doc = parseDocument(text, { version: '1.2', schema: 'core', merge: false, uniqueKeys: true })
  if (doc.errors.length) {
    throw new Error(`${what}: ${doc.errors.map((e) => e.message).join('; ')}`)
  }
  const problems: string[] = []
  visit(doc, {
    Alias() {
      problems.push('aliases (*name) are not allowed')
    },
    Node(_key, node) {
      if (isAlias(node) || !isNode(node)) return
      if (node.anchor) problems.push(`anchors (&${node.anchor}) are not allowed`)
      if (node.tag && node.tag.startsWith('!') && !node.tag.startsWith('!!')) {
        problems.push(`custom tags (${node.tag}) are not allowed`)
      }
    },
  })
  if (problems.length) throw new Error(`${what}: ${[...new Set(problems)].join('; ')}`)
  return doc.toJS() as unknown
}

const PART_KEYS = [
  'part',
  'id',
  'name',
  'kind',
  'category',
  'description',
  'version',
  'pack',
  'onboard',
  'i2c',
  'element',
  'polarity',
  'art',
  'outline',
  'headers',
  'pins',
  'params',
  'controls',
  'internal',
  'profiles',
  'layoutVerified',
  'i18n',
  'pinDefaults',
  'variants',
]
/** What a board's version may say in its part: how it looks. The rest of a board's version is its manifest's. */
const BOARD_VARIANT_KEYS = ['art', 'outline']
const VARIANT_KEYS = ['name', 'description', 'looks', 'art', 'outline', 'facts', 'pins', 'features', 'without']
/** `module` or `module.function`: what a version's `without` may name. */
const API_NAME = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?$/
const ART_FILE = /^[a-z0-9-]+\.svg$/
const PIN_KEYS = [
  'label',
  'silk',
  'type',
  'volts',
  'tolerates',
  'needs',
  'current',
  'role',
  'caps',
  'gpio',
  'firmwareId',
  'tags',
  'mustConnect',
  'note',
]
const HEADER_KEYS = [
  'id',
  'pins',
  'side',
  'edge',
  'arc',
  'at',
  'direction',
  'exit',
  'offset',
  'step',
  'inset',
  'unlabelled',
]
const OUTLINE_KEYS = ['shape', 'width', 'height', 'diameter', 'points']
const PARAM_KEYS = ['type', 'label', 'default', 'min', 'max', 'units', 'presets', 'options']
/** The properties of a parameter that belong to one type only. */
const PARAM_KEYS_OF_TYPE = { number: ['min', 'max', 'units', 'presets'], choice: ['options'], boolean: [] }
/** What `pinDefaults.<type>` may state: any fact of a pin; the type is the key it is written under. */
const PIN_DEFAULT_KEYS = PIN_KEYS.filter((key) => key !== 'type')
const CONTROL_KEYS = ['kind', 'label', 'at', 'gpio', 'note']
/** Parameter and control ids: also what a pin fact writes after the dollar sign. */
const PARAM_ID = /^[a-z][A-Za-z0-9]*$/
const I2C_KEYS = ['addresses', 'fixed']

/**
 * A pin id written as a bare number in YAML (`34`) arrives as a number: say how to fix it.
 * @param c - collects the problems
 * @param path - where the list is in the document
 * @param value - what the document has there
 * @param nonEmpty - whether an empty list is a problem
 * @returns the ids, or null when it is not a list
 */
function pinIdList(c: Checker, path: string, value: unknown, nonEmpty: boolean): string[] | null {
  const arr = c.array(path, value, true, nonEmpty)
  if (!arr) return null
  const out: string[] = []
  arr.forEach((item, i) => {
    if (typeof item === 'number') {
      c.fail(`${path}[${i}]`, `expected a pin id as text: write "${item}" in quotes`)
    } else if (typeof item !== 'string' || !PIN_ID.test(item)) {
      c.fail(`${path}[${i}]`, 'expected a pin id (letters, digits, _ + - .)')
    } else {
      out.push(item)
    }
  })
  return out.length === arr.length ? out : null
}

function names(c: Checker, path: string, value: unknown): string[] | undefined {
  const list = c.stringArray(path, value, false)
  if (!list) return undefined
  list.forEach((item, i) => {
    if (!NAME.test(item)) c.fail(`${path}[${i}]`, 'expected a lower-case name such as "i2c" or "uart.tx"')
  })
  return list
}

/**
 * A point `[x, y]` in pin pitches.
 * @param c - collects the problems
 * @param path - where the point is in the document
 * @param value - what the document has there
 * @returns the point, or null when it is none
 */
function point(c: Checker, path: string, value: unknown): [number, number] | null {
  if (Array.isArray(value) && value.length === 2) {
    const [x, y] = value as unknown[]
    if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)) return [x, y]
  }
  c.fail(path, 'expected [x, y] in pin pitches')
  return null
}

function checkPin(
  c: Checker,
  path: string,
  id: string,
  raw: unknown,
  defaults: JsonObject,
  params: Record<string, PartParam>,
): PartPin | null {
  const own = c.object(path, raw)
  if (!own) return null
  c.onlyKeys(path, own, PIN_KEYS)
  const type = c.oneOf<PinType>(`${path}.type`, own.type, PIN_TYPES)
  if (!type) return null
  // `pinDefaults.<type>` supplies facts every pin of a type shares on this part (a processor's 3.3 V levels).
  const base = isObject(defaults[type]) ? defaults[type] : {}
  const p: JsonObject = { ...base, ...own }
  const pin: PartPin = { id, label: c.string(`${path}.label`, p.label, false) ?? id, type }
  // `volts: $voltage`: the fact comes from a parameter of the placed part; here it takes the default.
  for (const fact of PARAM_FACTS) {
    const value = p[fact]
    if (typeof value !== 'string' || !value.startsWith('$')) continue
    const param = Object.hasOwn(params, value.slice(1)) ? params[value.slice(1)] : null
    if (param?.type === 'number' && typeof param.default === 'number') {
      pin.from = { ...pin.from, [fact]: param.id }
      p[fact] = param.default
    } else {
      c.fail(`${path}.${fact}`, `"${value}" names no number in params`)
      delete p[fact]
    }
  }
  const silk = c.string(`${path}.silk`, p.silk, false)
  if (silk !== null) pin.silk = silk
  const volts = c.number(`${path}.volts`, p.volts, false, { min: 0 })
  if (volts !== null) pin.volts = volts
  const tolerates = c.number(`${path}.tolerates`, p.tolerates, false, { min: 0 })
  if (tolerates !== null) pin.tolerates = tolerates
  if (p.needs !== undefined) {
    const range = c.array(`${path}.needs`, p.needs)
    if (range) {
      const [min, max] = range
      if (range.length !== 2 || typeof min !== 'number' || typeof max !== 'number' || min > max) {
        c.fail(`${path}.needs`, 'expected [minimum volts, maximum volts]')
      } else {
        pin.needs = [min, max]
      }
    }
  }
  const current = c.number(`${path}.current`, p.current, false, { min: 0 })
  if (current !== null) pin.current = current
  const role = c.string(`${path}.role`, p.role, false, NAME, 'expected a role such as "i2c.sda"')
  if (role !== null) pin.role = role
  const caps = names(c, `${path}.caps`, p.caps)
  if (caps) pin.caps = caps
  const gpio = c.number(`${path}.gpio`, p.gpio, false, { integer: true, min: 0 })
  if (gpio !== null) pin.gpio = gpio
  const firmwareId = c.number(`${path}.firmwareId`, p.firmwareId, false, { integer: true, min: 0 })
  if (firmwareId !== null) pin.firmwareId = firmwareId
  const tags = names(c, `${path}.tags`, p.tags)
  if (tags) pin.tags = tags
  const mustConnect = c.boolean(`${path}.mustConnect`, p.mustConnect, false)
  if (mustConnect !== null) pin.mustConnect = mustConnect
  const note = c.string(`${path}.note`, p.note, false)
  if (note !== null) pin.note = note
  return pin
}

/** Which outline each way of placing a row needs; `at` works on all of them. */
const PLACEMENT_SHAPE = { side: 'rect', edge: 'polygon', arc: 'circle' } as const

function checkHeader(c: Checker, path: string, raw: unknown, outline: PartOutline | null): PartHeader | null {
  const h = c.object(path, raw)
  if (!h) return null
  c.onlyKeys(path, h, HEADER_KEYS)
  const id = c.string(`${path}.id`, h.id, true, PIN_ID, 'expected a header id (letters, digits, _ + - .)')
  const pins = pinIdList(c, `${path}.pins`, h.pins, true)
  const placements = (['side', 'edge', 'arc', 'at'] as const).filter((key) => h[key] !== undefined)
  if (placements.length !== 1) {
    c.fail(path, 'say where the row sits with exactly one of "side", "edge", "arc" or "at"')
    return null
  }
  const [placement] = placements
  const shape = outline?.shape ?? 'rect'
  if (placement !== 'at' && PLACEMENT_SHAPE[placement] !== shape) {
    c.fail(
      `${path}.${placement}`,
      `"${placement}" places pads on a ${PLACEMENT_SHAPE[placement]} outline; this one is a ${shape}`,
    )
    return null
  }
  if (id === null || pins === null) return null
  const header: PartHeader = { id, pins }
  if (placement === 'side') {
    const side = c.oneOf(`${path}.side`, h.side, HEADER_SIDES)
    if (!side) return null
    header.side = side
  } else if (placement === 'edge') {
    const edges = outline?.points?.length ?? 0
    const edge = c.number(`${path}.edge`, h.edge, true, { integer: true, min: 0 })
    if (edge === null) return null
    if (edge >= edges) {
      c.fail(`${path}.edge`, `the outline has edges 0 to ${edges - 1}`)
      return null
    }
    header.edge = edge
  } else if (placement === 'arc') {
    const arc = c.object(`${path}.arc`, h.arc)
    if (!arc) return null
    c.onlyKeys(`${path}.arc`, arc, ['from', 'to'])
    const from = c.number(`${path}.arc.from`, arc.from, true, { min: 0 })
    const to = c.number(`${path}.arc.to`, arc.to, true, { min: 0 })
    if (from === null || to === null) return null
    if (from > 360 || to > 360) {
      c.fail(`${path}.arc`, 'expected degrees from 0 to 360, clockwise from the top')
      return null
    }
    header.arc = { from, to }
  } else {
    const at = point(c, `${path}.at`, h.at)
    if (!at) return null
    header.at = at
  }
  if (h.direction !== undefined) {
    if (placement !== 'at') c.fail(`${path}.direction`, '"direction" goes with "at"')
    const direction = c.oneOf(`${path}.direction`, h.direction, DIRECTIONS)
    if (direction) header.direction = direction
  }
  if (h.exit !== undefined) {
    if (placement !== 'at') c.fail(`${path}.exit`, '"exit" goes with "at"')
    const exit = c.oneOf(`${path}.exit`, h.exit, EXITS)
    if (exit) header.exit = exit
  }
  if (c.boolean(`${path}.unlabelled`, h.unlabelled, false)) header.unlabelled = true
  if (h.offset !== undefined && placement !== 'side' && placement !== 'edge') {
    c.fail(`${path}.offset`, '"offset" goes with "side" or "edge"')
  }
  if (h.inset !== undefined && placement === 'at') c.fail(`${path}.inset`, '"inset" does not go with "at"')
  const offset = c.number(`${path}.offset`, h.offset, false, { min: 0 })
  if (offset !== null) header.offset = offset
  const step = c.number(`${path}.step`, h.step, false, { min: 0.5 })
  if (step !== null) header.step = step
  const inset = c.number(`${path}.inset`, h.inset, false, { min: 0 })
  if (inset !== null) header.inset = inset
  return header
}

function checkOutline(c: Checker, raw: unknown, at = 'part.outline'): PartOutline | null {
  const o = c.object(at, raw)
  if (!o) return null
  c.onlyKeys(at, o, OUTLINE_KEYS)
  const shape = c.oneOf(`${at}.shape`, o.shape, OUTLINE_SHAPES)
  if (!shape) return null
  const outline: PartOutline = { shape }
  const allowed = { rect: ['width', 'height'], circle: ['diameter'], polygon: ['points'] }[shape]
  for (const key of OUTLINE_KEYS.slice(1)) {
    if (o[key] !== undefined && !allowed.includes(key)) c.fail(`${at}.${key}`, `a ${shape} has no "${key}"`)
  }
  if (shape === 'rect') {
    const width = c.number(`${at}.width`, o.width, false, { min: 1 })
    const height = c.number(`${at}.height`, o.height, false, { min: 1 })
    if (width !== null) outline.width = width
    if (height !== null) outline.height = height
  } else if (shape === 'circle') {
    const diameter = c.number(`${at}.diameter`, o.diameter, true, { min: 1 })
    if (diameter === null) return null
    outline.diameter = diameter
  } else {
    const list = c.array(`${at}.points`, o.points, true, true)
    if (!list) return null
    const points = list.map((raw2, i) => point(c, `${at}.points[${i}]`, raw2))
    if (points.some((p) => p === null)) return null
    if (points.length < 3) {
      c.fail(`${at}.points`, 'a polygon has at least three corners')
      return null
    }
    outline.points = points.filter((p) => p !== null)
  }
  return outline
}

function checkParam(c: Checker, path: string, id: string, raw: unknown): PartParam | null {
  const p = c.object(path, raw)
  if (!p) return null
  c.onlyKeys(path, p, PARAM_KEYS)
  const type = c.oneOf(`${path}.type`, p.type, PARAM_TYPES)
  const label = c.string(`${path}.label`, p.label)
  if (!type || label === null) return null
  for (const [other, keys] of Object.entries(PARAM_KEYS_OF_TYPE)) {
    if (other === type) continue
    for (const key of keys) {
      if (p[key] !== undefined) c.fail(`${path}.${key}`, `a ${type} takes no "${key}" (that is for a ${other})`)
    }
  }
  if (type === 'boolean') {
    const value = c.boolean(`${path}.default`, p.default)
    return value === null ? null : { id, type, label, default: value }
  }
  if (type === 'choice') {
    const options = c.stringArray(`${path}.options`, p.options, true)
    const value = c.string(`${path}.default`, p.default)
    if (!options || value === null) return null
    if (!options.includes(value)) c.fail(`${path}.default`, 'expected one of the options')
    return { id, type, label, default: value, options }
  }
  const value = c.number(`${path}.default`, p.default)
  if (value === null) return null
  const param: PartParam = { id, type, label, default: value }
  const min = c.number(`${path}.min`, p.min, false)
  const max = c.number(`${path}.max`, p.max, false)
  if (min !== null) param.min = min
  if (max !== null) param.max = max
  if (min !== null && max !== null && min > max) c.fail(`${path}.min`, 'the minimum is above the maximum')
  else if (min !== null && value < min) c.fail(`${path}.default`, `the default is below the minimum (${min})`)
  else if (max !== null && value > max) c.fail(`${path}.default`, `the default is above the maximum (${max})`)
  const units = c.object(`${path}.units`, p.units, false)
  if (units) {
    const ok = Object.keys(units).length > 0 && Object.values(units).every((n) => typeof n === 'number' && n > 0)
    if (ok) param.units = units as Record<string, number>
    else c.fail(`${path}.units`, 'expected unit names with how many base units each is, such as { Ω: 1, kΩ: 1000 }')
  }
  if (p.presets !== undefined) {
    const presets = c.array(`${path}.presets`, p.presets, true, true)
    if (presets?.every((n) => typeof n === 'number')) param.presets = presets
    else if (presets) c.fail(`${path}.presets`, 'expected numbers')
  }
  return param
}

/**
 * A part's version as text. YAML reads a bare `1.10` as the number 1.1, so only a whole number is taken as
 * written; any other version has to be in quotes.
 * @param c - collects the problems
 * @param value - what the document has for `version`
 * @returns the version, `"1"` when the part states none
 */
function partVersion(c: Checker, value: unknown): string {
  if (typeof value !== 'number') return c.string('part.version', value, false) ?? '1'
  if (Number.isInteger(value)) return String(value)
  c.fail('part.version', `write the version in quotes ('${value}'): a bare number such as 1.10 is read as 1.1`)
  return '1'
}

function checkControl(c: Checker, path: string, id: string, raw: unknown): PartControl | null {
  const k = c.object(path, raw)
  if (!k) return null
  c.onlyKeys(path, k, CONTROL_KEYS)
  const kind = c.oneOf(`${path}.kind`, k.kind, CONTROL_KINDS)
  const at = point(c, `${path}.at`, k.at)
  if (!kind || !at) return null
  const control: PartControl = { id, kind, label: c.string(`${path}.label`, k.label, false) ?? id, at }
  const gpio = c.number(`${path}.gpio`, k.gpio, false, { integer: true, min: 0 })
  if (gpio !== null) control.gpio = gpio
  const note = c.string(`${path}.note`, k.note, false)
  if (note !== null) control.note = note
  return control
}

const LOCALE = /^[a-z]{2,3}(?:-[a-z0-9]+)*$/
const TEXT_KEYS = ['name', 'description', 'params']

/**
 * Reads the `i18n` block of a part: per locale, the name, the description and the labels of its parameters.
 * @param c - the checker
 * @param path - where the block is, for messages
 * @param raw - the parsed value
 * @param paramIds - the part's parameter ids
 * @returns the texts by locale, or null when there are none
 */
function partTexts(c: Checker, path: string, raw: unknown, paramIds: string[]): Record<string, PartTexts> | null {
  const block = c.object(path, raw, false)
  if (!block) return null
  const out: Record<string, PartTexts> = {}
  for (const [locale, value] of Object.entries(block)) {
    const at = `${path}.${locale}`
    if (!LOCALE.test(locale)) c.fail(at, 'expected a lower-case locale such as "de" or "zh-cn"')
    const t = c.object(at, value)
    if (!t) continue
    c.onlyKeys(at, t, TEXT_KEYS)
    const texts: PartTexts = {}
    const name = c.string(`${at}.name`, t.name, false)
    if (name !== null) texts.name = name
    const description = c.string(`${at}.description`, t.description, false)
    if (description !== null) texts.description = description
    const params = c.object(`${at}.params`, t.params, false)
    for (const [id, label] of Object.entries(params ?? {})) {
      if (!paramIds.includes(id)) c.fail(`${at}.params.${id}`, 'the part has no such parameter')
      const text = c.string(`${at}.params.${id}`, label)
      if (text !== null) (texts.params ??= {})[id] = text
    }
    out[locale] = texts
  }
  return Object.keys(out).length ? out : null
}

/**
 * Checks a parsed `part.yaml`. Every problem is reported with its path.
 * @param input - the parsed document
 * @returns the part (typed, pin ids and labels filled in) or the list of errors
 */
export function validatePart(input: unknown): ValidationResult<PartDefinition> {
  const c = new Checker('part')
  const none = null as unknown as PartDefinition
  const p = c.object('part', input)
  if (!p) return c.result(none)
  c.onlyKeys('part', p, PART_KEYS)
  const version = c.number('part.part', p.part, true, { integer: true })
  if (version !== null && version !== PART_VERSION)
    c.fail('part.part', `unsupported version (expected ${PART_VERSION})`)
  const id = c.string('part.id', p.id, true, KEBAB_ID, 'expected a kebab-case id')
  const name = c.string('part.name', p.name)
  const kind = c.oneOf('part.kind', p.kind, PART_KINDS)
  const part: PartDefinition = {
    part: PART_VERSION,
    id: id ?? '',
    name: name ?? '',
    kind: kind ?? 'module',
    version: partVersion(c, p.version),
    headers: [],
    pins: {},
  }
  const category = c.string('part.category', p.category, false, NAME, 'expected a lower-case name')
  if (category !== null) part.category = category
  const description = c.string('part.description', p.description, false)
  if (description !== null) part.description = description
  const pack = c.string('part.pack', p.pack, false, KEBAB_ID, 'expected a pack id')
  if (pack !== null) part.pack = pack
  const onboard = names(c, 'part.onboard', p.onboard)
  if (onboard) part.onboard = onboard
  const profiles = names(c, 'part.profiles', p.profiles)
  if (profiles) part.profiles = profiles
  const element = c.oneOf('part.element', p.element, ELEMENTS, false)
  if (element) part.element = element
  const art = c.string('part.art', p.art, false, ART_FILE, 'expected an SVG file name such as "art.svg"')
  if (art !== null) part.art = art
  const layoutVerified = c.boolean('part.layoutVerified', p.layoutVerified, false)
  if (layoutVerified !== null) part.layoutVerified = layoutVerified

  const i2c = c.object('part.i2c', p.i2c, false)
  if (i2c) {
    c.onlyKeys('part.i2c', i2c, I2C_KEYS)
    const address = (path: string, value: unknown): number[] | null => {
      const list = c.array(path, value, true, true)
      if (!list) return null
      const ok = list.every((a) => typeof a === 'number' && Number.isInteger(a) && a >= 0 && a <= 0x7f)
      if (!ok) c.fail(path, 'expected 7-bit addresses as numbers (0x76)')
      return ok ? (list as number[]) : null
    }
    const addresses = address('part.i2c.addresses', i2c.addresses)
    const fixed = i2c.fixed === undefined ? [] : address('part.i2c.fixed', i2c.fixed)
    if (addresses && fixed) part.i2c = fixed.length ? { addresses, fixed } : { addresses }
  }

  const params: Record<string, PartParam> = {}
  for (const [paramId, raw] of Object.entries(c.object('part.params', p.params, false) ?? {})) {
    if (!PARAM_ID.test(paramId)) {
      c.fail(`part.params.${paramId}`, 'parameter ids are camelCase letters and digits')
      continue
    }
    const param = checkParam(c, `part.params.${paramId}`, paramId, raw)
    if (param) params[paramId] = param
  }
  if (Object.keys(params).length) part.params = params

  const outline = p.outline === undefined ? null : checkOutline(c, p.outline)
  if (outline) part.outline = outline

  const variants: Record<string, PartVariant> = {}
  const variantPins: Record<string, JsonObject> = {}
  for (const [variantId, raw] of Object.entries(c.object('part.variants', p.variants, false) ?? {})) {
    const at = `part.variants.${variantId}`
    const board = kind === 'board'
    if (!KEBAB_ID.test(variantId)) {
      c.fail(at, board ? "expected the id of one of the board manifest's variants" : 'expected a kebab-case id')
    }
    const v = c.object(at, raw)
    if (!v) continue
    c.onlyKeys(at, v, board ? BOARD_VARIANT_KEYS : VARIANT_KEYS)
    const variant: PartVariant = {}
    if (!board) {
      const variantName = c.string(`${at}.name`, v.name)
      if (variantName !== null) variant.name = variantName
      for (const key of ['description', 'looks'] as const) {
        const text = c.string(`${at}.${key}`, v[key], false)
        if (text !== null) variant[key] = text
      }
    }
    const variantArt = c.string(`${at}.art`, v.art, false, ART_FILE, 'expected an SVG file name such as "art-v1.svg"')
    if (variantArt !== null) variant.art = variantArt
    const shape = v.outline === undefined ? null : checkOutline(c, v.outline, `${at}.outline`)
    if (shape) {
      // The rows of pads are placed on the part's outline: another kind of shape would put them elsewhere.
      if (shape.shape !== (outline?.shape ?? 'rect')) {
        c.fail(`${at}.outline.shape`, `expected the part's own shape (${outline?.shape ?? 'rect'})`)
      } else variant.outline = shape
    }
    if (!board) {
      const facts = c.object(`${at}.facts`, v.facts, false)
      if (facts) {
        c.onlyKeys(`${at}.facts`, facts, VARIANT_FACTS)
        for (const fact of VARIANT_FACTS) {
          const value = c.number(`${at}.facts.${fact}`, facts[fact], false, { integer: true, min: 0 })
          if (value !== null) (variant.facts ??= {})[fact] = value
        }
      }
      const features = names(c, `${at}.features`, v.features)
      if (features) variant.features = features
      const without = c.stringArray(`${at}.without`, v.without, false)
      without?.forEach((item, i) => {
        if (!API_NAME.test(item)) c.fail(`${at}.without[${i}]`, 'expected "module" or "module.function"')
      })
      if (without) variant.without = without
      const overlay = c.object(`${at}.pins`, v.pins, false)
      if (overlay) variantPins[variantId] = overlay
    }
    variants[variantId] = variant
  }
  if (Object.keys(variants).length) part.variants = variants

  const controls: Record<string, PartControl> = {}
  for (const [controlId, raw] of Object.entries(c.object('part.controls', p.controls, false) ?? {})) {
    if (!PIN_ID.test(controlId)) {
      c.fail(`part.controls.${controlId}`, 'control ids use letters, digits, _ + - . only')
      continue
    }
    const control = checkControl(c, `part.controls.${controlId}`, controlId, raw)
    if (control) controls[controlId] = control
  }
  if (Object.keys(controls).length) part.controls = controls

  // A type's defaults are checked here as a pin of that type would be, so a mistake is reported once and where
  // it is written, also for a type no pin of the part has. Defaults with a mistake are given to no pin.
  const defaults: JsonObject = {}
  for (const [key, raw] of Object.entries(c.object('part.pinDefaults', p.pinDefaults, false) ?? {})) {
    const at = `part.pinDefaults.${key}`
    if (!(PIN_TYPES as readonly string[]).includes(key)) {
      c.fail(at, `expected a pin type (${PIN_TYPES.join(', ')})`)
      continue
    }
    const facts = c.object(at, raw)
    if (!facts) continue
    const before = c.errors.length
    c.onlyKeys(at, facts, PIN_DEFAULT_KEYS)
    const known = Object.fromEntries(Object.entries(facts).filter(([fact]) => PIN_DEFAULT_KEYS.includes(fact)))
    checkPin(c, at, key, { ...known, type: key }, {}, params)
    if (c.errors.length === before) defaults[key] = facts
  }
  const pins = c.object('part.pins', p.pins)
  if (pins) {
    for (const [pinId, raw] of Object.entries(pins)) {
      if (!PIN_ID.test(pinId)) {
        c.fail(`part.pins.${pinId}`, 'pin ids use letters, digits, _ + - . only')
        continue
      }
      const pin = checkPin(c, `part.pins.${pinId}`, pinId, raw, defaults, params)
      if (pin) part.pins[pinId] = pin
    }
    if (Object.keys(pins).length === 0) c.fail('part.pins', 'must not be empty')
  }

  const placed = new Set<string>()
  const headerIds = new Set<string>()
  c.array('part.headers', p.headers, true, true)?.forEach((raw, i) => {
    const header = checkHeader(c, `part.headers[${i}]`, raw, outline)
    if (!header) return
    if (headerIds.has(header.id)) c.fail(`part.headers[${i}].id`, `duplicate header id "${header.id}"`)
    headerIds.add(header.id)
    header.pins.forEach((pinId, j) => {
      if (pins && !(pinId in pins)) c.fail(`part.headers[${i}].pins[${j}]`, `no pin "${pinId}" in pins`)
      if (placed.has(pinId)) c.fail(`part.headers[${i}].pins[${j}]`, `pin "${pinId}" is already on a header`)
      placed.add(pinId)
    })
    part.headers.push(header)
  })
  for (const pinId of Object.keys(part.pins)) {
    if (!placed.has(pinId)) c.fail(`part.pins.${pinId}`, 'the pin is on no header, so it cannot be drawn')
  }
  // A version's pins are checked once the part's are known: each names a pin of the part.
  for (const [variantId, overlay] of Object.entries(variantPins)) {
    const pinsOf: Record<string, PartVariantPin> = {}
    for (const [pinId, raw] of Object.entries(overlay)) {
      const at = `part.variants.${variantId}.pins.${pinId}`
      if (!Object.hasOwn(part.pins, pinId)) c.fail(at, `no pin "${pinId}" in pins`)
      const facts = c.object(at, raw)
      if (!facts) continue
      c.onlyKeys(at, facts, VARIANT_PIN_FACTS)
      const pin: PartVariantPin = {}
      const note = c.string(`${at}.note`, facts.note, false)
      if (note !== null) pin.note = note
      const tags = names(c, `${at}.tags`, facts.tags)
      if (tags) pin.tags = tags
      for (const fact of PARAM_FACTS) {
        const value = c.number(`${at}.${fact}`, facts[fact], false, { min: 0 })
        if (value !== null) pin[fact] = value
      }
      pinsOf[pinId] = pin
    }
    variants[variantId].pins = pinsOf
  }
  for (const [variantId, variant] of Object.entries(variants)) {
    const corners = variant.outline?.points?.length
    if (corners === undefined) continue
    part.headers.forEach((header, i) => {
      if (header.edge !== undefined && header.edge >= corners) {
        c.fail(`part.variants.${variantId}.outline.points`, `part.headers[${i}] sits on edge ${header.edge}`)
      }
    })
  }

  const polarity = c.object('part.polarity', p.polarity, false)
  if (polarity) {
    c.onlyKeys('part.polarity', polarity, ['plus', 'minus', 'when', 'seriesResistor'])
    const end = (key: 'plus' | 'minus'): string | null => {
      const pinId = c.string(`part.polarity.${key}`, polarity[key], true, PIN_ID, 'expected a pin id')
      if (pinId !== null && !Object.hasOwn(part.pins, pinId))
        c.fail(`part.polarity.${key}`, `no pin "${pinId}" in pins`)
      return pinId
    }
    const plus = end('plus')
    const minus = end('minus')
    const when = c.string('part.polarity.when', polarity.when, false)
    if (when !== null && !(Object.hasOwn(params, when) && params[when].type === 'boolean')) {
      c.fail('part.polarity.when', `"${when}" names no boolean in params`)
    }
    const seriesResistor = c.boolean('part.polarity.seriesResistor', polarity.seriesResistor, false)
    if (plus !== null && minus !== null) {
      part.polarity = { plus, minus }
      if (when !== null) part.polarity.when = when
      if (seriesResistor) part.polarity.seriesResistor = true
    }
  }

  if (p.internal !== undefined) {
    const groups: string[][] = []
    const grouped = new Set<string>()
    c.array('part.internal', p.internal)?.forEach((raw, i) => {
      const group = pinIdList(c, `part.internal[${i}]`, raw, true)
      if (!group) return
      if (group.length < 2) c.fail(`part.internal[${i}]`, 'a group joins at least two pins')
      group.forEach((pinId, j) => {
        if (pins && !(pinId in pins)) c.fail(`part.internal[${i}][${j}]`, `no pin "${pinId}" in pins`)
        if (grouped.has(pinId)) c.fail(`part.internal[${i}][${j}]`, `pin "${pinId}" is already in a group`)
        grouped.add(pinId)
      })
      groups.push(group)
    })
    part.internal = groups
  }
  const i18n = partTexts(c, 'part.i18n', p.i18n, Object.keys(part.params ?? {}))
  if (i18n) part.i18n = i18n
  return c.result(part)
}

/**
 * `validatePart` that throws.
 * @param input - the parsed document
 * @param what - the file's name, for the error message
 * @returns the validated part definition
 * @throws {BoardValidationError} listing every problem
 */
export function assertPart(input: unknown, what = 'part'): PartDefinition {
  const result = validatePart(input)
  if (!result.ok) throw new BoardValidationError(`invalid ${what}`, result.errors)
  return result.value
}

const RULES_KEYS = ['rules', 'id', 'matrix', 'signals', 'checks', 'tags']
const SIGNAL_KEYS = ['joins', 'shared', 'needs', 'hint']
const TAG_KEYS = ['level', 'code', 'message']
const MATRIX_KEYS = ['a', 'b', 'level', 'code', 'message']

/**
 * Checks a parsed rule set.
 * @param input - the parsed document
 * @returns the rule set (typed) or the list of errors
 */
export function validateRules(input: unknown): ValidationResult<RuleSet> {
  const c = new Checker('rules')
  const none = null as unknown as RuleSet
  const r = c.object('rules', input)
  if (!r) return c.result(none)
  c.onlyKeys('rules', r, RULES_KEYS)
  const version = c.number('rules.rules', r.rules, true, { integer: true })
  if (version !== null && version !== RULES_VERSION) {
    c.fail('rules.rules', `unsupported version (expected ${RULES_VERSION})`)
  }
  const set: RuleSet = {
    rules: RULES_VERSION,
    id: c.string('rules.id', r.id, true, KEBAB_ID, 'expected a kebab-case id') ?? '',
    matrix: [],
    signals: {},
    checks: {},
    tags: {},
  }
  c.array('rules.matrix', r.matrix, false)?.forEach((raw, i) => {
    const path = `rules.matrix[${i}]`
    const m = c.object(path, raw)
    if (!m) return
    c.onlyKeys(path, m, MATRIX_KEYS)
    const a = c.oneOf<PinType>(`${path}.a`, m.a, PIN_TYPES)
    const b = c.oneOf<PinType>(`${path}.b`, m.b, PIN_TYPES)
    const level = c.oneOf<Level>(`${path}.level`, m.level, LEVELS)
    const code = c.string(`${path}.code`, m.code, true, CODE, 'expected an upper-case code such as "TWO-DRIVERS"')
    const message = c.string(`${path}.message`, m.message)
    if (a && b && level && code !== null && message !== null) {
      set.matrix.push({ a, b, level, code, message } satisfies MatrixRule)
    }
  })
  const signals = c.object('rules.signals', r.signals, false) ?? {}
  for (const [role, raw] of Object.entries(signals)) {
    const path = `rules.signals.${role}`
    if (!NAME.test(role)) c.fail(path, 'expected a role such as "i2c.sda"')
    const s = c.object(path, raw)
    if (!s) continue
    c.onlyKeys(path, s, SIGNAL_KEYS)
    const rule: SignalRule = {}
    const joins = names(c, `${path}.joins`, s.joins)
    if (joins) rule.joins = joins
    const shared = c.boolean(`${path}.shared`, s.shared, false)
    if (shared !== null) rule.shared = shared
    const needs = c.string(`${path}.needs`, s.needs, false, NAME, 'expected a capability such as "pwm"')
    if (needs !== null) rule.needs = needs
    const hint = c.string(`${path}.hint`, s.hint, false)
    if (hint !== null) rule.hint = hint
    set.signals[role] = rule
  }
  const checks = c.object('rules.checks', r.checks, false) ?? {}
  for (const [check, raw] of Object.entries(checks)) {
    const path = `rules.checks.${check}`
    if (!(CHECKS as readonly string[]).includes(check)) {
      c.fail(path, `unknown check (known: ${CHECKS.join(', ')})`)
      continue
    }
    const level = c.oneOf<Level | 'off'>(path, raw, [...LEVELS, 'off'])
    if (level) set.checks[check as CheckName] = level
  }
  const tags = c.object('rules.tags', r.tags, false) ?? {}
  for (const [tag, raw] of Object.entries(tags)) {
    const path = `rules.tags.${tag}`
    if (!NAME.test(tag)) c.fail(path, 'expected a lower-case tag name')
    const t = c.object(path, raw)
    if (!t) continue
    c.onlyKeys(path, t, TAG_KEYS)
    const level = c.oneOf<Level>(`${path}.level`, t.level, LEVELS)
    const code = c.string(`${path}.code`, t.code, true, CODE, 'expected an upper-case code')
    const message = c.string(`${path}.message`, t.message)
    if (level && code !== null && message !== null) set.tags[tag] = { level, code, message } satisfies TagRule
  }
  return c.result(set)
}

/**
 * `validateRules` that throws.
 * @param input - the parsed document
 * @param what - the file's name, for the error message
 * @returns the rule set
 * @throws {BoardValidationError} listing every problem
 */
export function assertRules(input: unknown, what = 'rule set'): RuleSet {
  const result = validateRules(input)
  if (!result.ok) throw new BoardValidationError(`invalid ${what}`, result.errors)
  return result.value
}

const DIAGRAM_KEYS = ['version', 'parts', 'wires', 'plugs', 'unattached', 'definitions']
const PLUG_KEYS = ['part', 'header', 'into']
const SOCKET_KEYS = ['part', 'header']
const UNATTACHED_KEYS = ['pin', 'was', 'board']
const DEFINITION_KEYS = ['yaml', 'art', 'source']
const DIAGRAM_PART_KEYS = ['id', 'part', 'version', 'name', 'x', 'y', 'rotation', 'flip', 'config', 'functions']
const WIRE_KEYS = ['id', 'from', 'to', 'color', 'via']
const WIRE_END = /^[A-Za-z0-9_-]+:[A-Za-z0-9_+\-.]+$/
const ROTATIONS = [0, 90, 180, 270]

/**
 * Checks a diagram as saved in a project (`spotpear.wiring`). Structure only: a part the catalogue no longer has
 * and a wire to a pin that no longer exists stay in the diagram, and the checker reports them.
 * @param input - the parsed JSON
 * @returns the diagram (typed) or the list of errors
 */
export function validateDiagram(input: unknown): ValidationResult<Diagram> {
  const c = new Checker('wiring')
  const none = null as unknown as Diagram
  const d = c.object('wiring', input)
  if (!d) return c.result(none)
  c.onlyKeys('wiring', d, DIAGRAM_KEYS)
  const version = c.number('wiring.version', d.version, true, { integer: true })
  if (version !== null && version !== DIAGRAM_VERSION) {
    c.fail('wiring.version', `unsupported version (expected ${DIAGRAM_VERSION})`)
  }
  const diagram: Diagram = { version: DIAGRAM_VERSION, parts: [], wires: [] }
  const ids = new Set<string>()
  c.array('wiring.parts', d.parts)?.forEach((raw, i) => {
    const path = `wiring.parts[${i}]`
    const p = c.object(path, raw)
    if (!p) return
    c.onlyKeys(path, p, DIAGRAM_PART_KEYS)
    const id = c.string(`${path}.id`, p.id, true, INSTANCE_ID, 'expected letters, digits, _ or -')
    const partId = c.string(`${path}.part`, p.part, true, KEBAB_ID, 'expected a part id')
    const name = c.string(`${path}.name`, p.name)
    const x = c.number(`${path}.x`, p.x)
    const y = c.number(`${path}.y`, p.y)
    if (id === null || partId === null || name === null || x === null || y === null) return
    if (ids.has(id)) c.fail(`${path}.id`, `duplicate part id "${id}"`)
    ids.add(id)
    const part: DiagramPart = { id, part: partId, name, x, y }
    const partVersion = c.string(`${path}.version`, p.version, false)
    if (partVersion !== null) part.version = partVersion
    const rotation = c.number(`${path}.rotation`, p.rotation, false)
    if (rotation !== null) {
      if (ROTATIONS.includes(rotation)) part.rotation = rotation
      else c.fail(`${path}.rotation`, 'expected 0, 90, 180 or 270')
    }
    if (c.boolean(`${path}.flip`, p.flip, false)) part.flip = true
    const config = c.object(`${path}.config`, p.config, false)
    if (config) {
      const ok = Object.values(config).every((v) => ['number', 'string', 'boolean'].includes(typeof v))
      if (ok) part.config = config as DiagramPart['config']
      else c.fail(`${path}.config`, 'expected numbers, strings or booleans')
    }
    const functions = c.object(`${path}.functions`, p.functions, false)
    if (functions) {
      if (Object.values(functions).every((v) => typeof v === 'string' && NAME.test(v))) {
        part.functions = functions as Record<string, string>
      } else c.fail(`${path}.functions`, 'expected capability names such as "i2c" or "pwm"')
    }
    diagram.parts.push(part)
  })
  const wireIds = new Set<string>()
  c.array('wiring.wires', d.wires)?.forEach((raw, i) => {
    const path = `wiring.wires[${i}]`
    const w = c.object(path, raw)
    if (!w) return
    c.onlyKeys(path, w, WIRE_KEYS)
    const id = c.string(`${path}.id`, w.id, true, INSTANCE_ID, 'expected letters, digits, _ or -')
    const from = c.string(`${path}.from`, w.from, true, WIRE_END, 'expected "<part>:<pin>"')
    const to = c.string(`${path}.to`, w.to, true, WIRE_END, 'expected "<part>:<pin>"')
    if (id === null || from === null || to === null) return
    if (wireIds.has(id)) c.fail(`${path}.id`, `duplicate wire id "${id}"`)
    wireIds.add(id)
    const wire: DiagramWire = { id, from, to }
    const color = c.string(`${path}.color`, w.color, false, /^#[0-9a-fA-F]{6}$/, 'expected "#rrggbb"')
    if (color !== null) wire.color = color
    if (w.via !== undefined) {
      const via = (c.array(`${path}.via`, w.via) ?? []).map((raw2, k) => point(c, `${path}.via[${k}]`, raw2))
      if (via.every((p) => p !== null)) wire.via = via
    }
    diagram.wires.push(wire)
  })
  // A part sits in one socket at most and a socket takes one part, so where a plugged part is drawn follows from
  // its socket along a chain that ends (`placePlugged`).
  const plugs: DiagramPlug[] = []
  c.array('wiring.plugs', d.plugs, false)?.forEach((raw, i) => {
    const path = `wiring.plugs[${i}]`
    const p = c.object(path, raw)
    if (!p) return
    c.onlyKeys(path, p, PLUG_KEYS)
    const part = c.string(`${path}.part`, p.part, true, INSTANCE_ID, 'expected letters, digits, _ or -')
    const header = c.string(`${path}.header`, p.header, true, PIN_ID, 'expected a header id')
    const into = c.object(`${path}.into`, p.into)
    if (into) c.onlyKeys(`${path}.into`, into, SOCKET_KEYS)
    const host =
      into && c.string(`${path}.into.part`, into.part, true, INSTANCE_ID, 'expected letters, digits, _ or -')
    const socket = into && c.string(`${path}.into.header`, into.header, true, PIN_ID, 'expected a header id')
    if (part === null || header === null || !host || !socket) return
    if (part === host) c.fail(`${path}.into.part`, 'a part cannot plug into itself')
    else if (plugs.some((other) => other.part === part)) c.fail(`${path}.part`, `"${part}" is plugged in twice`)
    else if (plugs.some((other) => other.into.part === host && other.into.header === socket)) {
      c.fail(`${path}.into`, `the socket "${host}:${socket}" already takes a part`)
    } else plugs.push({ part, header, into: { part: host, header: socket } })
  })
  for (const plug of plugs) {
    // Following the sockets from a plugged part must end at a part that is plugged into nothing.
    let at: DiagramPlug | undefined = plug
    for (let steps = 0; at; steps++) {
      if (steps > plugs.length) {
        c.fail('wiring.plugs', `"${plug.part}" ends up plugged into itself`)
        break
      }
      const host: string = at.into.part
      at = plugs.find((other) => other.part === host)
    }
  }
  if (plugs.length) diagram.plugs = plugs
  c.array('wiring.unattached', d.unattached, false)?.forEach((raw, i) => {
    const path = `wiring.unattached[${i}]`
    const u = c.object(path, raw)
    if (!u) return
    c.onlyKeys(path, u, UNATTACHED_KEYS)
    const pin = c.string(`${path}.pin`, u.pin, true, WIRE_END, 'expected "<part>:<pin>"')
    const was = c.string(`${path}.was`, u.was)
    const board = c.string(`${path}.board`, u.board)
    if (pin === null || was === null || board === null) return
    diagram.unattached = [...(diagram.unattached ?? []), { pin, was, board }]
  })
  // The text of the parts' files is kept as it is; what it says is checked when the part is used.
  const definitions = c.object('wiring.definitions', d.definitions, false)
  for (const [partId, raw] of Object.entries(definitions ?? {})) {
    const path = `wiring.definitions.${partId}`
    if (!KEBAB_ID.test(partId)) c.fail(path, 'expected a part id')
    const def = c.object(path, raw)
    if (!def) continue
    c.onlyKeys(path, def, DEFINITION_KEYS)
    const yaml = c.string(`${path}.yaml`, def.yaml)
    const art = c.string(`${path}.art`, def.art, false)
    const source = c.string(`${path}.source`, def.source, false, /^https?:\/\//, 'expected a web address')
    if (yaml === null) continue
    const entry: PartSource = { yaml }
    if (art !== null) entry.art = art
    if (source !== null) entry.source = source
    diagram.definitions = { ...diagram.definitions, [partId]: entry }
  }
  return c.result(diagram)
}

/**
 * `validateDiagram` that throws.
 * @param input - the parsed JSON
 * @returns the validated wiring diagram
 * @throws {BoardValidationError} listing every problem
 */
export function assertDiagram(input: unknown): Diagram {
  const result = validateDiagram(input)
  if (!result.ok) throw new BoardValidationError('invalid wiring diagram', result.errors)
  return result.value
}
