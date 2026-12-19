/**
 * Block packs: a `pack.json` next to a `blocks.json` (the same shape as a board's, includes allowed), an optional
 * `driver.py` and an optional icon. A pack index (`{packsVersion, name, packs: [{id, url}]}`) lists packs at URLs.
 */
import { FEATURES } from './features'
import type { TextPack } from './l10n'
import { checkFetch } from './pack-fetch'
import { PACK_VERSIONS, PACKS_INDEX_VERSION, type BlockPack, type PackIndex, type ValidationResult } from './types'
import { SEMVER } from './validate-manifest'
import { BoardValidationError, CATEGORY_ID, Checker, KEBAB_ID } from './validation'

const PACK_KEYS = [
  'packVersion',
  'id',
  'name',
  'description',
  'version',
  'icon',
  'boards',
  'requires',
  'peripherals',
  'driver',
  'blocks',
  'provides',
  'translations',
  'targets',
  'fetch',
]
const TARGET_KEYS = ['driver', 'unavailable', 'settings', 'api']
const REQUIRES_KEYS = ['api', 'features']
const PROVIDES_KEYS = ['engines']
const ENGINE_KEYS = ['protocol', 'id', 'name', 'pins', 'sampled', 'tones', 'rates']
const ENGINE_PROTOCOLS = ['audio'] as const
const PERIPHERAL_KEYS = ['id', 'name', 'bus', 'addresses', 'idRegister', 'family']
const ID_REGISTER_KEYS = ['reg', 'len', 'expect']
const INDEX_KEYS = ['packsVersion', 'name', 'packs']
const INDEX_ENTRY_KEYS = ['id', 'url']
const BUSES = ['i2c', 'onewire', 'gpio', 'spi', 'uart'] as const
/** `>=1.0`, `^1.2`, `=1.0`, `1.0`. */
export const API_SPEC = /^(>=|\^|=)?\d+(?:\.\d+){0,2}$/
const HEX = /^0[xX][0-9a-fA-F]+$/
/** A language as the editor names it: lower case, `de`, `zh-cn`, `es-419`. */
export const LANGUAGE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/
/** A driver is `<module>.py` (possibly in a sub-folder); the module name is what the blocks import. */
export const DRIVER_FILE = /(?:^|\/)[A-Za-z_][A-Za-z0-9_]*\.py$/

function checkAddress(c: Checker, path: string, value: unknown): void {
  if (typeof value === 'number') {
    c.number(path, value, true, { integer: true, min: 0 })
  } else if (typeof value === 'string') {
    if (!HEX.test(value)) c.fail(path, 'expected a non-negative integer or a "0x..." string')
  } else {
    c.fail(path, 'expected a non-negative integer or a "0x..." string')
  }
}

/**
 * Checks a parsed `pack.json`. Every problem is reported with its JSON path.
 * @param input - the parsed JSON
 * @returns the pack (typed) or the list of errors
 */
export function validatePack(input: unknown): ValidationResult<BlockPack> {
  const c = new Checker('pack')
  const p = c.object('pack', input)
  if (!p) return c.result(null as unknown as BlockPack)
  c.onlyKeys('pack', p, PACK_KEYS)
  const version = c.number('pack.packVersion', p.packVersion, true, { integer: true })
  if (version !== null && !(PACK_VERSIONS as readonly number[]).includes(version)) {
    c.fail('pack.packVersion', `unsupported version ${version} (this editor understands ${PACK_VERSIONS.join(', ')})`)
  }
  c.string('pack.id', p.id, true, KEBAB_ID, 'must be kebab-case (a-z, 0-9 and single hyphens)')
  c.string('pack.name', p.name)
  c.string('pack.description', p.description, false)
  c.string('pack.version', p.version, false, SEMVER, 'expected a version like "1.0" or "1.2.3"')
  c.string('pack.icon', p.icon, false)
  const boards = c.stringArray('pack.boards', p.boards, true, true)
  boards?.forEach((board, i) => {
    if (board !== '*' && !KEBAB_ID.test(board)) c.fail(`pack.boards[${i}]`, 'expected a board id or "*"')
  })
  const requires = c.object('pack.requires', p.requires, false)
  if (requires) {
    c.onlyKeys('pack.requires', requires, REQUIRES_KEYS)
    c.string('pack.requires.api', requires.api, false, API_SPEC, 'expected ">=1.0", "^1.2" or "1.0"')
    const features = c.stringArray('pack.requires.features', requires.features, false)
    features?.forEach((feature, i) => {
      if (!FEATURES.includes(feature)) {
        c.fail(`pack.requires.features[${i}]`, `unknown feature "${feature}" (known: ${FEATURES.join(', ')})`)
      }
    })
  }
  const peripherals = c.array('pack.peripherals', p.peripherals, false)
  if (peripherals) {
    const ids = new Set<string>()
    peripherals.forEach((peripheral, i) => {
      const path = `pack.peripherals[${i}]`
      const per = c.object(path, peripheral)
      if (!per) return
      c.onlyKeys(path, per, PERIPHERAL_KEYS)
      const id = c.string(`${path}.id`, per.id, true, KEBAB_ID, 'must be kebab-case')
      if (id !== null) {
        if (ids.has(id)) c.fail(`${path}.id`, `duplicate peripheral id "${id}"`)
        ids.add(id)
      }
      c.string(`${path}.name`, per.name)
      c.oneOf(`${path}.bus`, per.bus, BUSES)
      const addresses = c.array(`${path}.addresses`, per.addresses, false)
      addresses?.forEach((address, j) => checkAddress(c, `${path}.addresses[${j}]`, address))
      const idRegister = c.object(`${path}.idRegister`, per.idRegister, false)
      if (idRegister) {
        c.onlyKeys(`${path}.idRegister`, idRegister, ID_REGISTER_KEYS)
        checkAddress(c, `${path}.idRegister.reg`, idRegister.reg)
        c.number(`${path}.idRegister.len`, idRegister.len, true, { integer: true, min: 1 })
        const expect = c.array(`${path}.idRegister.expect`, idRegister.expect, true, true)
        expect?.forEach((value, j) => checkAddress(c, `${path}.idRegister.expect[${j}]`, value))
      }
      if (per.family !== undefined) {
        checkAddress(c, `${path}.family`, per.family)
        if (per.bus !== 'onewire') c.fail(`${path}.family`, 'only OneWire peripherals have a family code')
      }
    })
  }
  c.string(
    'pack.driver',
    p.driver,
    false,
    DRIVER_FILE,
    'expected a "<module>.py" file name (the module uploaded to /lib/)',
  )
  c.string('pack.blocks', p.blocks)
  checkFetch(c, p.fetch, version, boards ?? [])
  const translations = c.object('pack.translations', p.translations, false)
  if (translations) {
    for (const [language, file] of Object.entries(translations)) {
      const path = `pack.translations.${language}`
      if (!LANGUAGE.test(language)) c.fail(path, 'expected a language in lower case ("de", "zh-cn")')
      c.string(path, file)
    }
  }
  const targets = c.object('pack.targets', p.targets, false)
  if (targets) {
    const module = (file: unknown) => (typeof file === 'string' ? file.replace(/^.*\//, '') : null)
    for (const [board, target] of Object.entries(targets)) {
      const path = `pack.targets.${board}`
      if (!boards?.includes(board) && !boards?.includes('*')) c.fail(path, 'the board is not in pack.boards')
      const t = c.object(path, target)
      if (!t) continue
      c.onlyKeys(path, t, TARGET_KEYS)
      const driver = c.string(`${path}.driver`, t.driver, false, DRIVER_FILE, 'expected a "<module>.py" file name')
      if (driver !== null && module(driver) !== module(p.driver)) {
        c.fail(`${path}.driver`, 'must have the same module name as pack.driver: the blocks import that module')
      }
      c.string(`${path}.api`, t.api, false, API_SPEC, 'expected ">=1.0", "^1.2" or "1.0"')
      const unavailable = c.object(`${path}.unavailable`, t.unavailable, false)
      if (unavailable)
        for (const [opcode, why] of Object.entries(unavailable)) c.string(`${path}.unavailable.${opcode}`, why)
      const settings = c.object(`${path}.settings`, t.settings, false)
      if (settings)
        for (const [id, value] of Object.entries(settings)) {
          if (!KEBAB_ID.test(id)) c.fail(`${path}.settings.${id}`, 'a setting id is kebab-case')
          c.string(`${path}.settings.${id}`, value, true, KEBAB_ID, 'expected an option value (kebab-case)')
        }
    }
  }
  const provides = c.object('pack.provides', p.provides, false)
  if (provides) {
    if (version === 1) c.fail('pack.provides', 'needs packVersion 2')
    c.onlyKeys('pack.provides', provides, PROVIDES_KEYS)
    const engines = c.array('pack.provides.engines', provides.engines, false)
    engines?.forEach((engine, i) => {
      const path = `pack.provides.engines[${i}]`
      const e = c.object(path, engine)
      if (!e) return
      c.onlyKeys(path, e, ENGINE_KEYS)
      c.oneOf(`${path}.protocol`, e.protocol, ENGINE_PROTOCOLS)
      c.string(`${path}.id`, e.id, true, KEBAB_ID, 'must be kebab-case')
      c.string(`${path}.name`, e.name)
      const pins = c.array(`${path}.pins`, e.pins, false)
      pins?.forEach((pin, j) => {
        const pn = c.object(`${path}.pins[${j}]`, pin)
        if (pn) {
          c.onlyKeys(`${path}.pins[${j}]`, pn, ['role'])
          c.string(`${path}.pins[${j}].role`, pn.role)
        }
      })
      c.boolean(`${path}.sampled`, e.sampled, false)
      c.boolean(`${path}.tones`, e.tones, false)
      const rates = c.array(`${path}.rates`, e.rates, false)
      rates?.forEach((rate, j) => c.number(`${path}.rates[${j}]`, rate, true, { integer: true, min: 1 }))
    })
  }
  return c.result(p as unknown as BlockPack)
}

/**
 * Checks a pack's translation file (`pack.translations`): the texts of its blocks, categories and menus by their
 * English text, as the editor's own language packs give them (`makeTranslator`).
 * @param input - the parsed JSON
 * @returns the translation (typed) or the list of errors
 */
export function validatePackTranslation(input: unknown): ValidationResult<TextPack> {
  const c = new Checker('translation')
  const x = c.object('translation', input)
  if (!x) return c.result(null as unknown as TextPack)
  c.onlyKeys('translation', x, ['texts'])
  const texts = c.object('translation.texts', x.texts)
  if (texts) {
    for (const [english, text] of Object.entries(texts))
      c.string(`translation.texts[${JSON.stringify(english)}]`, text)
  }
  return c.result<TextPack>(x)
}

/**
 * `validatePack` that throws.
 * @param input - the parsed JSON
 * @returns the pack, typed
 * @throws {BoardValidationError} listing every problem
 */
export function assertPack(input: unknown): BlockPack {
  const result = validatePack(input)
  if (!result.ok) throw new BoardValidationError('invalid block pack', result.errors)
  return result.value
}

/**
 * Checks a parsed pack index.
 * @param input - the parsed JSON
 * @returns the index (typed) or the list of errors
 */
export function validatePackIndex(input: unknown): ValidationResult<PackIndex> {
  const c = new Checker('index')
  const x = c.object('index', input)
  if (!x) return c.result(null as unknown as PackIndex)
  c.onlyKeys('index', x, INDEX_KEYS)
  const version = c.number('index.packsVersion', x.packsVersion, true, { integer: true })
  if (version !== null && version !== PACKS_INDEX_VERSION) {
    c.fail('index.packsVersion', `unsupported version ${version} (this editor understands ${PACKS_INDEX_VERSION})`)
  }
  c.string('index.name', x.name)
  const packs = c.array('index.packs', x.packs, true)
  if (packs) {
    const ids = new Set<string>()
    packs.forEach((entry, i) => {
      const path = `index.packs[${i}]`
      const e = c.object(path, entry)
      if (!e) return
      c.onlyKeys(path, e, INDEX_ENTRY_KEYS)
      const id = c.string(`${path}.id`, e.id, true, KEBAB_ID, 'must be kebab-case')
      if (id !== null) {
        if (ids.has(id)) c.fail(`${path}.id`, `duplicate pack id "${id}"`)
        ids.add(id)
      }
      c.string(`${path}.url`, e.url)
    })
  }
  return c.result(x as unknown as PackIndex)
}

/**
 * `validatePackIndex` that throws.
 * @param input - the parsed JSON
 * @returns the index, typed
 * @throws {BoardValidationError} listing every problem
 */
export function assertPackIndex(input: unknown): PackIndex {
  const result = validatePackIndex(input)
  if (!result.ok) throw new BoardValidationError('invalid pack index', result.errors)
  return result.value
}

/**
 * The MicroPython module name of a pack's driver (`ledstrip.py` -> `ledstrip`).
 * @param driver - the pack's `driver` path
 * @returns the name the blocks import
 */
export const driverModuleName = (driver: string): string =>
  driver.slice(driver.lastIndexOf('/') + 1).replace(/\.py$/, '')

/**
 * Whether a pack applies to a board.
 * @param pack - the pack being matched
 * @param boardId - a board id (`spotpear-c3-minitv-144`)
 * @returns true when the pack lists the board or `*`
 */
export const packAppliesToBoard = (pack: BlockPack, boardId: string): boolean =>
  pack.boards.includes('*') || pack.boards.includes(boardId)

const parseVersion = (v: string): number[] =>
  v
    .replace(/-.*$/, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0)

const compareVersions = (a: string, b: string): number => {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

/**
 * Whether a board API version satisfies a pack's `requires.api`: `>=X` (default) means same major and at least X;
 * `^X` is the same; `=X` means exactly X.
 * @param spec - the requirement (`>=1.0`, `^1.2`, `=1.0`, `1.0`)
 * @param apiVersion - the board's `firmware.apiVersion` (null when unknown)
 * @returns true when satisfied; false when the board is older or of another major; null when the board's version is unknown
 */
export function apiSatisfies(spec: string, apiVersion: string | null | undefined): boolean | null {
  const m = API_SPEC.exec(spec)
  if (!m) return null
  if (!apiVersion) return null
  const wanted = spec.slice(m[1] ? m[1].length : 0)
  if (m[1] === '=') return compareVersions(apiVersion, wanted) === 0
  if (parseVersion(apiVersion)[0] !== parseVersion(wanted)[0]) return false
  return compareVersions(apiVersion, wanted) >= 0
}

/**
 * The category ids a pack would add to a board, checked against the board's own; a clash is an error.
 * @param packBlocks - the pack's resolved catalogue
 * @param packBlocks.categories - its categories
 * @param boardBlocks - the board's resolved catalogue
 * @param boardBlocks.categories - its categories
 * @returns the ids both declare
 */
export const clashingCategoryIds = (
  packBlocks: { categories: { id: string }[] },
  boardBlocks: { categories: { id: string }[] },
): string[] => {
  const boardIds = new Set(boardBlocks.categories.map((c) => c.id))
  return packBlocks.categories.map((c) => c.id).filter((id) => boardIds.has(id) && CATEGORY_ID.test(id))
}
