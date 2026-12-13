import { boundedNumberType, supportedRangesText } from './argument-types'
import { parseTemplate, TemplateSyntaxError } from './template'
import {
  PY_ORDER_NAMES,
  PYTHON_BUILTINS,
  type BoardArgumentType,
  type BoardBlocksSource,
  type HatKind,
  type ValidationResult,
} from './types'
import { CATEGORY_ID, Checker, HEX_COLOUR, IDENTIFIER, isObject, KEBAB_ID, type JsonObject } from './validation'

const ROOT_KEYS = ['categories', 'hats']
const CATEGORY_KEYS = ['id', 'name', 'color1', 'color2', 'color3', 'blocks', 'menus']
const CATEGORY_INCLUDE_KEYS = ['include']
const BLOCK_INCLUDE_KEYS = ['include', 'blocks']
/** `<set>:<category>`: a kebab-case set id and a category id. */
export const INCLUDE_REF = /^([a-z0-9]+(?:-[a-z0-9]+)*):([a-z0-9]+)$/i
const MENU_KEYS = ['acceptReporters', 'items', 'source']
const ITEM_KEYS = ['text', 'value', 'python']
/**
 * Menu item sources: the manifest's pins (optionally only those with a capability), the manifest's engines of a
 * protocol (`engines:<protocol>`, every instance, for enable blocks; `engines:<protocol>:enabled`, only the
 * instances the workspace enabled, for the blocks that use one), the project's sprites, costumes, backdrops or
 * sounds
 * (`project:<kind>`, filled by the editor at run time).
 */
export const MENU_SOURCE =
  /^(?:pins(?::[a-z0-9-]+)?|engines:[a-z0-9-]+(?::enabled)?|project:(?:sprites|costumes|backdrops|sounds))$/
const BLOCK_KEYS = ['opcode', 'blockType', 'text', 'arguments', 'disableMonitor', 'notes', 'engine', 'python']
const ENGINE_KEYS = ['provides', 'number', 'needs']
const ARGUMENT_KEYS = ['type', 'menu', 'options', 'default', 'min', 'max']
const PYTHON_KEYS = ['code', 'order', 'argOrder', 'imports', 'definitions', 'builtin', 'hoist', 'instance', 'hat']
const HOIST_KINDS = ['engines', 'setup'] as const
const INSTANCE_KEYS = ['name', 'code']
const HAT_KEYS = ['kind', 'name', 'condition', 'params', 'suffixKey', 'imports', 'preamble']
const BLOCK_TYPES = ['command', 'reporter', 'boolean'] as const
const ARGUMENT_TYPES: readonly BoardArgumentType[] = [
  'number',
  'string',
  'menu',
  'matrix',
  'matrix16x16',
  'color',
  'angle',
  'boolean',
]
const HAT_KINDS: readonly HatKind[] = ['begin', 'poll', 'function']
const TEXT_PLACEHOLDER = /\[(.+?)]/g

interface BlockContext {
  /** Menus of the enclosing category (none for hats). */
  menus: Record<string, JsonObject> | null
  isHat: boolean
}

/**
 * Whether a category or block entry is an include reference (`{"include": "<set>:<category>", ...}`).
 * @param value - an entry of `categories` or of a category's `blocks`
 * @returns true for include entries
 */
export const isInclude = (value: unknown): value is { include: unknown } =>
  isObject(value) && Object.prototype.hasOwnProperty.call(value, 'include')

/**
 * Checks the shape of a parsed `blocks.json`, include references left in place. Every problem is reported with
 * its JSON path (`blocks.categories[2].blocks[0]...`). `validateBlocks` (resolve-blocks.ts) is the public entry:
 * it runs this and then splices the referenced block sets in.
 * @param input - the parsed JSON
 * @returns the catalogue as written (typed) or the list of errors
 */
export function validateBlocksShape(input: unknown): ValidationResult<BoardBlocksSource> {
  const c = new Checker('blocks')
  const root = c.object('blocks', input)
  if (!root) return c.result(null as unknown as BoardBlocksSource)
  c.onlyKeys('blocks', root, ROOT_KEYS)

  const categories = c.array('blocks.categories', root.categories, true, true)
  const categoryIds = new Set<string>()
  const opcodes = new Set<string>()
  if (categories) {
    categories.forEach((category, i) => {
      const path = `blocks.categories[${i}]`
      if (isInclude(category)) {
        c.onlyKeys(path, category, CATEGORY_INCLUDE_KEYS)
        checkIncludeRef(c, `${path}.include`, category.include)
        return
      }
      const cat = c.object(path, category)
      if (!cat) return
      c.onlyKeys(path, cat, CATEGORY_KEYS)
      const id = c.string(`${path}.id`, cat.id, true, CATEGORY_ID, 'must be letters and digits only')
      if (id !== null) {
        if (categoryIds.has(id)) c.fail(`${path}.id`, `duplicate category id "${id}"`)
        categoryIds.add(id)
      }
      c.string(`${path}.name`, cat.name)
      for (const key of ['color1', 'color2', 'color3']) {
        c.string(`${path}.${key}`, cat[key], true, HEX_COLOUR, 'expected a "#rrggbb" colour')
      }
      const menus = checkMenus(c, `${path}.menus`, cat.menus)
      const blocks = c.array(`${path}.blocks`, cat.blocks)
      if (blocks) {
        const seen = new Set<string>()
        blocks.forEach((block, j) => {
          if (block === '---') return
          if (isInclude(block)) {
            const b = block as JsonObject
            c.onlyKeys(`${path}.blocks[${j}]`, b, BLOCK_INCLUDE_KEYS)
            checkIncludeRef(c, `${path}.blocks[${j}].include`, b.include)
            const names = c.stringArray(`${path}.blocks[${j}].blocks`, b.blocks, false, true)
            names?.forEach((name, k) => {
              if (!IDENTIFIER.test(name)) c.fail(`${path}.blocks[${j}].blocks[${k}]`, 'must be an opcode')
            })
            return
          }
          const opcode = checkBlock(c, `${path}.blocks[${j}]`, block, { menus, isHat: false })
          if (opcode !== null) {
            if (seen.has(opcode))
              c.fail(`${path}.blocks[${j}].opcode`, `duplicate opcode "${opcode}" in category "${id}"`)
            seen.add(opcode)
          }
        })
      }
    })
  }

  const hats = c.array('blocks.hats', root.hats, false)
  if (hats) {
    hats.forEach((hat, i) => {
      const opcode = checkBlock(c, `blocks.hats[${i}]`, hat, { menus: null, isHat: true })
      if (opcode !== null) {
        if (opcodes.has(opcode)) c.fail(`blocks.hats[${i}].opcode`, `duplicate hat opcode "${opcode}"`)
        opcodes.add(opcode)
      }
    })
  }

  return c.result(root as unknown as BoardBlocksSource)
}

function checkIncludeRef(c: Checker, path: string, value: unknown): void {
  c.string(path, value, true, INCLUDE_REF, 'expected "<set>:<category>" (e.g. "common:display")')
}

function checkMenus(c: Checker, path: string, value: unknown): Record<string, JsonObject> | null {
  const menus = c.object(path, value, false)
  if (!menus) return {}
  const out: Record<string, JsonObject> = {}
  for (const [name, menu] of Object.entries(menus)) {
    const menuPath = `${path}.${name}`
    if (!IDENTIFIER.test(name)) c.fail(menuPath, 'menu name must be an identifier')
    const m = c.object(menuPath, menu)
    if (!m) continue
    c.onlyKeys(menuPath, m, MENU_KEYS)
    c.boolean(`${menuPath}.acceptReporters`, m.acceptReporters, false)
    const source = c.string(
      `${menuPath}.source`,
      m.source,
      false,
      MENU_SOURCE,
      'expected "pins" or "pins:<capability>"',
    )
    if (m.items === undefined && source === null && m.source === undefined) c.fail(`${menuPath}.items`, 'required')
    if (m.items !== undefined) checkItems(c, `${menuPath}.items`, m.items)
    out[name] = m
  }
  return out
}

function checkItems(c: Checker, path: string, value: unknown): void {
  const items = c.array(path, value, true, true)
  if (!items) return
  items.forEach((item, i) => {
    const it = c.object(`${path}[${i}]`, item)
    if (!it) return
    c.onlyKeys(`${path}[${i}]`, it, ITEM_KEYS)
    c.string(`${path}[${i}].text`, it.text)
    if (typeof it.value !== 'string') c.fail(`${path}[${i}].value`, 'expected a string')
    c.string(`${path}[${i}].python`, it.python, false)
  })
}

/**
 * Checks one block.
 * @param c - the error collector
 * @param path - JSON path of the block
 * @param value - the block as parsed
 * @param ctx - the enclosing category's menus, or the hat context
 * @returns the opcode when it is valid, else null
 */
function checkBlock(c: Checker, path: string, value: unknown, ctx: BlockContext): string | null {
  const b = c.object(path, value)
  if (!b) return null
  c.onlyKeys(path, b, BLOCK_KEYS)
  const opcode = c.string(`${path}.opcode`, b.opcode, true, IDENTIFIER, 'must be an identifier')
  if (ctx.isHat) {
    if (b.blockType !== 'hat') c.fail(`${path}.blockType`, 'hats must have blockType "hat"')
  } else if (b.blockType === 'hat') {
    c.fail(`${path}.blockType`, 'hat blocks belong in the top-level "hats" list, not in a category')
  } else {
    c.oneOf(`${path}.blockType`, b.blockType, BLOCK_TYPES)
  }
  const text = c.string(`${path}.text`, b.text)
  c.boolean(`${path}.disableMonitor`, b.disableMonitor, false)
  c.string(`${path}.notes`, b.notes, false)

  const argNames = checkArguments(c, `${path}.arguments`, b.arguments, ctx)
  const menuArgs = menuArgumentNames(b.arguments)
  if (text !== null && argNames !== null) {
    const used = new Set<string>()
    for (const m of text.matchAll(TEXT_PLACEHOLDER)) {
      used.add(m[1])
      if (!argNames.has(m[1])) c.fail(`${path}.text`, `placeholder [${m[1]}] has no matching argument`)
    }
    for (const name of argNames) {
      if (!used.has(name)) c.fail(`${path}.arguments.${name}`, `argument is not used in the block text`)
    }
  }

  const engine = c.object(`${path}.engine`, b.engine, false)
  if (engine) {
    c.onlyKeys(`${path}.engine`, engine, ENGINE_KEYS)
    if (ctx.isHat) c.fail(`${path}.engine`, 'hats have no engine role')
    const provides = c.string(`${path}.engine.provides`, engine.provides, false, KEBAB_ID, 'must be kebab-case')
    const number = c.string(`${path}.engine.number`, engine.number, false)
    c.string(`${path}.engine.needs`, engine.needs, false, KEBAB_ID, 'must be kebab-case')
    if (provides !== null && number === null) c.fail(`${path}.engine.number`, 'required with "provides"')
    if (number !== null && argNames && !argNames.has(number)) {
      c.fail(`${path}.engine.number`, `no argument named "${number}"`)
    }
  }

  checkPython(c, `${path}.python`, b.python, ctx, argNames ?? new Set(), menuArgs)
  return opcode
}

/**
 * The arguments that select a menu item (`menu` or inline `options`), the only ones `${NAME:item}` may read.
 * @param value - the block's `arguments` as parsed
 * @returns the names of the menu-backed arguments
 */
function menuArgumentNames(value: unknown): Set<string> {
  const names = new Set<string>()
  if (!isObject(value)) return names
  for (const [name, arg] of Object.entries(value)) {
    if (isObject(arg) && (arg.menu !== undefined || arg.options !== undefined)) names.add(name)
  }
  return names
}

function checkArguments(c: Checker, path: string, value: unknown, ctx: BlockContext): Set<string> | null {
  const args = c.object(path, value, false)
  const names = new Set<string>()
  if (!args) return names
  let ok = true
  for (const [name, arg] of Object.entries(args)) {
    const argPath = `${path}.${name}`
    if (!IDENTIFIER.test(name)) {
      c.fail(argPath, 'argument name must be an identifier')
      ok = false
    }
    names.add(name)
    const a = c.object(argPath, arg)
    if (!a) continue
    c.onlyKeys(argPath, a, ARGUMENT_KEYS)
    const type = c.oneOf(`${argPath}.type`, a.type, ARGUMENT_TYPES)
    if (a.menu !== undefined) {
      const menu = c.string(`${argPath}.menu`, a.menu)
      if (menu !== null) {
        if (ctx.isHat) c.fail(`${argPath}.menu`, 'hats have no category menus; use inline "options"')
        else if (ctx.menus && !Object.prototype.hasOwnProperty.call(ctx.menus, menu)) {
          c.fail(
            `${argPath}.menu`,
            `unknown menu "${menu}" (declared: ${Object.keys(ctx.menus).join(', ') || 'none'})`,
          )
        }
      }
    }
    if (a.options !== undefined) checkItems(c, `${argPath}.options`, a.options)
    if (type === 'menu' && a.menu === undefined && a.options === undefined) {
      c.fail(argPath, 'a "menu" argument needs "menu" (a category menu) or "options"')
    }
    if (a.default !== undefined && typeof a.default !== 'string' && typeof a.default !== 'number') {
      c.fail(`${argPath}.default`, 'expected a string or a number')
    }
    const min = c.number(`${argPath}.min`, a.min, false)
    const max = c.number(`${argPath}.max`, a.max, false)
    if ((a.min === undefined) !== (a.max === undefined)) {
      c.fail(argPath, '"min" and "max" must be given together')
    } else if (min !== null && max !== null) {
      if (type !== 'number') c.fail(argPath, '"min"/"max" are only valid for "number" arguments')
      else if (!boundedNumberType(min, max)) {
        c.fail(argPath, `unsupported range ${min}..${max} (supported: ${supportedRangesText()})`)
      }
    }
  }
  return ok ? names : null
}

function checkPython(
  c: Checker,
  path: string,
  value: unknown,
  ctx: BlockContext,
  argNames: Set<string>,
  menuArgs: Set<string>,
): void {
  const p = c.object(path, value)
  if (!p) return
  c.onlyKeys(path, p, PYTHON_KEYS)
  const code = c.string(`${path}.code`, p.code, false)
  const builtin = c.oneOf(`${path}.builtin`, p.builtin, PYTHON_BUILTINS, false)
  c.oneOf(`${path}.order`, p.order, PY_ORDER_NAMES, false)
  c.oneOf(`${path}.argOrder`, p.argOrder, PY_ORDER_NAMES, false)
  c.stringArray(`${path}.imports`, p.imports, false)
  const definitions = c.object(`${path}.definitions`, p.definitions, false)
  if (definitions) {
    for (const [name, def] of Object.entries(definitions)) {
      if (typeof def !== 'string') c.fail(`${path}.definitions.${name}`, 'expected a string')
    }
  }
  if (code !== null && builtin !== null) c.fail(path, '"code" and "builtin" are mutually exclusive')
  c.oneOf(`${path}.hoist`, p.hoist, HOIST_KINDS, false)
  const codeArgs = new Set(argNames)
  const instance = c.object(`${path}.instance`, p.instance, false)
  if (instance) {
    c.onlyKeys(`${path}.instance`, instance, INSTANCE_KEYS)
    c.string(`${path}.instance.name`, instance.name, true, IDENTIFIER, 'must be an identifier')
    const instanceCode = c.string(`${path}.instance.code`, instance.code, false)
    if (instanceCode !== null) {
      checkTemplate(c, `${path}.instance.code`, instanceCode, argNames, ['value', 'field', 'item'], menuArgs)
    }
    codeArgs.add('INSTANCE')
  }
  if (code !== null) {
    checkTemplate(c, `${path}.code`, code, codeArgs, ['value', 'field', 'item', 'matrix', 'indent'], menuArgs)
  }

  if (ctx.isHat) {
    if (code !== null || builtin !== null) c.fail(path, 'hats use "hat", not "code" or "builtin"')
    const hat = c.object(`${path}.hat`, p.hat)
    if (!hat) return
    c.onlyKeys(`${path}.hat`, hat, HAT_KEYS)
    const kind = c.oneOf(`${path}.hat.kind`, hat.kind, HAT_KINDS)
    const name = c.string(`${path}.hat.name`, hat.name, false)
    const condition = c.string(`${path}.hat.condition`, hat.condition, false)
    const suffixKey = c.string(`${path}.hat.suffixKey`, hat.suffixKey, false)
    c.stringArray(`${path}.hat.params`, hat.params, false)
    c.stringArray(`${path}.hat.imports`, hat.imports, false)
    c.string(`${path}.hat.preamble`, hat.preamble, false)
    if (kind === 'begin') {
      for (const key of ['name', 'condition', 'params', 'suffixKey']) {
        if (hat[key] !== undefined) c.fail(`${path}.hat.${key}`, 'not valid for a "begin" hat')
      }
    } else if (kind !== null) {
      if (name === null && hat.name === undefined) c.fail(`${path}.hat.name`, `required for a "${kind}" hat`)
      if (kind === 'poll' && condition === null && hat.condition === undefined) {
        c.fail(`${path}.hat.condition`, 'required for a "poll" hat')
      }
      if (kind === 'function' && hat.condition !== undefined)
        c.fail(`${path}.hat.condition`, 'not valid for a "function" hat')
      if (hat.preamble !== undefined) c.fail(`${path}.hat.preamble`, 'only valid for a "begin" hat')
    }
    for (const [key, template] of [
      ['name', name],
      ['condition', condition],
      ['suffixKey', suffixKey],
    ] as const) {
      if (template === null) continue
      const sources = key === 'condition' ? ['field', 'item'] : ['field']
      checkTemplate(c, `${path}.hat.${key}`, template, argNames, sources, menuArgs)
    }
  } else {
    if (p.hat !== undefined) c.fail(`${path}.hat`, 'only valid for hat blocks')
    if (code === null && builtin === null && p.code === undefined && p.builtin === undefined) {
      c.fail(path, '"code" (a template) or "builtin" is required')
    }
  }
}

function checkTemplate(
  c: Checker,
  path: string,
  template: string,
  argNames: Set<string>,
  sources: readonly string[],
  menuArgs: Set<string>,
): void {
  let segments
  try {
    segments = parseTemplate(template)
  } catch (e) {
    c.fail(path, e instanceof TemplateSyntaxError ? e.message : String(e))
    return
  }
  for (const segment of segments) {
    if (segment.kind !== 'placeholder') continue
    if (segment.source === 'statement') {
      c.fail(path, `${segment.raw}: statement inputs are not supported (no C-block types yet)`)
      continue
    }
    if (!sources.includes(segment.source)) {
      c.fail(path, `${segment.raw}: only ${sources.join('/')} placeholders are valid here`)
      continue
    }
    if (segment.source !== 'indent' && !argNames.has(segment.name)) {
      c.fail(path, `${segment.raw}: no argument named "${segment.name}"`)
    } else if (segment.source === 'item' && !menuArgs.has(segment.name)) {
      c.fail(path, `${segment.raw}: ":item" needs an argument with a menu or options`)
    }
  }
}
