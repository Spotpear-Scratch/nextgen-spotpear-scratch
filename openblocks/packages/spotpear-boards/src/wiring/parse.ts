/**
 * Reading and checking the wiring files: `part.yaml` (a board, module or passive part), a rule set and a
 * project's diagram. The YAML is the JSON-compatible subset of YAML 1.2: no anchors, aliases, merge keys or
 * custom tags, so a file is plain data that a form-based editor can rewrite. Every problem is reported with its
 * path, the way the manifest validators do.
 */
import { isAlias, isNode, parseDocument, visit } from 'yaml'
import type { ValidationResult } from '../types'
import { BoardValidationError, Checker, isObject, KEBAB_ID, type JsonObject } from '../validation'
import {
  CHECKS,
  DIAGRAM_VERSION,
  HEADER_SIDES,
  LEVELS,
  PART_KINDS,
  PART_VERSION,
  PIN_TYPES,
  RULES_VERSION,
  type CheckName,
  type Diagram,
  type DiagramPart,
  type DiagramWire,
  type Level,
  type MatrixRule,
  type PartDefinition,
  type PartHeader,
  type PartPin,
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
  'headers',
  'pins',
  'internal',
  'profiles',
  'layoutVerified',
  'pinDefaults',
]
const PIN_KEYS = [
  'label',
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
const HEADER_KEYS = ['id', 'side', 'pins', 'offset']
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

function checkPin(c: Checker, path: string, id: string, raw: unknown, defaults: JsonObject): PartPin | null {
  const own = c.object(path, raw)
  if (!own) return null
  c.onlyKeys(path, own, PIN_KEYS)
  const type = c.oneOf<PinType>(`${path}.type`, own.type, PIN_TYPES)
  if (!type) return null
  // `pinDefaults.<type>` supplies facts every pin of a type shares on this part (a processor's 3.3 V levels).
  const base = isObject(defaults[type]) ? defaults[type] : {}
  const p: JsonObject = { ...base, ...own }
  const pin: PartPin = { id, label: c.string(`${path}.label`, p.label, false) ?? id, type }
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

function checkHeader(c: Checker, path: string, raw: unknown): PartHeader | null {
  const h = c.object(path, raw)
  if (!h) return null
  c.onlyKeys(path, h, HEADER_KEYS)
  const id = c.string(`${path}.id`, h.id, true, PIN_ID, 'expected a header id (letters, digits, _ + - .)')
  const side = c.oneOf(`${path}.side`, h.side, HEADER_SIDES)
  const pins = pinIdList(c, `${path}.pins`, h.pins, true)
  const offset = c.number(`${path}.offset`, h.offset, false, { integer: true, min: 0 })
  if (id === null || side === null || pins === null) return null
  const header: PartHeader = { id, side, pins }
  if (offset !== null) header.offset = offset
  return header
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
    version: typeof p.version === 'number' ? String(p.version) : (c.string('part.version', p.version, false) ?? '1'),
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

  const defaults = c.object('part.pinDefaults', p.pinDefaults, false) ?? {}
  for (const key of Object.keys(defaults)) {
    if (!(PIN_TYPES as readonly string[]).includes(key)) {
      c.fail(`part.pinDefaults.${key}`, `expected a pin type (${PIN_TYPES.join(', ')})`)
    }
  }
  const pins = c.object('part.pins', p.pins)
  if (pins) {
    for (const [pinId, raw] of Object.entries(pins)) {
      if (!PIN_ID.test(pinId)) {
        c.fail(`part.pins.${pinId}`, 'pin ids use letters, digits, _ + - . only')
        continue
      }
      const pin = checkPin(c, `part.pins.${pinId}`, pinId, raw, defaults)
      if (pin) part.pins[pinId] = pin
    }
    if (Object.keys(pins).length === 0) c.fail('part.pins', 'must not be empty')
  }

  const placed = new Set<string>()
  const headerIds = new Set<string>()
  c.array('part.headers', p.headers, true, true)?.forEach((raw, i) => {
    const header = checkHeader(c, `part.headers[${i}]`, raw)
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

const DIAGRAM_KEYS = ['version', 'parts', 'wires']
const DIAGRAM_PART_KEYS = ['id', 'part', 'version', 'name', 'x', 'y', 'rotation', 'config']
const WIRE_KEYS = ['id', 'from', 'to', 'color']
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
    const config = c.object(`${path}.config`, p.config, false)
    if (config) {
      const ok = Object.values(config).every((v) => ['number', 'string', 'boolean'].includes(typeof v))
      if (ok) part.config = config as DiagramPart['config']
      else c.fail(`${path}.config`, 'expected numbers, strings or booleans')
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
    diagram.wires.push(wire)
  })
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
