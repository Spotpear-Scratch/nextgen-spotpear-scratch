// Installs `forBlock` handlers for a board from its blocks.json: one per block (from its Python template or
// built-in), one per reporter-accepting menu (the menu shadow block), and one per hat block.
import type {
  BoardBlock,
  BoardBlocks,
  BoardCategory,
  BoardHatPython,
  BoardMenuItem,
  BoardPython,
} from '@spotpear/boards'
import { parsePartReference } from '@spotpear/boards'
import type { Block } from 'blockly/core'
import type { PythonBlockHandler, PythonGenerator } from '../generator'
import { PyOrder } from '../order'
import { BUILTINS } from './builtins'
import { compileTemplate, renderTemplate, type CompiledTemplate } from './template-runtime'

export interface DefineBoardBlocksOptions {
  /** The board's device id: the opcode prefix (`<deviceId>_<category>_<opcode>`). */
  deviceId: string
  /** The manifest's `python` section: imports every hat adds and the `begin` hat's setup code. */
  python?: BoardPython
  /**
   * The API version the program needs (`major.minor`, from the manifest's `firmware.apiVersion`): the `begin` hat
   * then opens with `require_api("<version>")` so an older board fails with a clear message. Only pass it when
   * the board's `api.json` has `require_api` (docs/design-packs-and-capabilities.md section 1).
   */
  requireApi?: string | null
}

/** What `defineBoardBlocks` installed, for callers that track definitions per board. */
export interface BoardBlockRegistration {
  deviceId: string
  /** Every block type a handler was installed for. */
  types: string[]
}

const opcodeOf = (deviceId: string, category: BoardCategory, block: BoardBlock): string =>
  `${deviceId}_${category.id}_${block.opcode}`

const menuTypeOf = (deviceId: string, category: BoardCategory, menuName: string): string =>
  `${deviceId}_${category.id}_menu_${menuName}`

const addImports = (gen: PythonGenerator, lines: readonly string[] | undefined): void => {
  for (const line of lines ?? []) gen.imports_[line] = line
}

/**
 * The `${NAME:item}` lookup of a block: for every argument that selects from a menu (a category menu or inline
 * options), the `python` text of each item by value.
 * @param block - the block whose arguments are read
 * @param category - the enclosing category (null for hats)
 * @returns argument name -> item value -> python text (only items that carry one)
 */
function itemMaps(block: BoardBlock, category: BoardCategory | null): Record<string, Record<string, string>> {
  const maps: Record<string, Record<string, string>> = {}
  for (const [name, arg] of Object.entries(block.arguments ?? {})) {
    let items: BoardMenuItem[] | undefined = arg.options
    if (!items && arg.menu !== undefined) items = category?.menus?.[arg.menu]?.items
    if (!items) continue
    const map: Record<string, string> = {}
    for (const item of items) if (item.python !== undefined) map[item.value] = item.python
    if (Object.keys(map).length) maps[name] = map
  }
  return maps
}

/**
 * The argument of a block that selects an engine (`#n`): the first one whose menu has an `engines:` source.
 * @param block - the catalogue entry whose arguments are searched
 * @param category - the enclosing category, whose menus say what each argument lists
 * @returns the argument name, or null
 */
function engineArgument(block: BoardBlock, category: BoardCategory): string | null {
  for (const [name, arg] of Object.entries(block.arguments ?? {})) {
    const source = arg.menu === undefined ? undefined : category.menus?.[arg.menu]?.source
    if (source?.startsWith('engines:')) return name
  }
  return block.engine?.number ?? null
}

/**
 * A field or value of a block instance as text (the engine number of an enable block or a pack block).
 * @param block - the Blockly block being generated
 * @param name - which argument to read
 * @param gen - the generator, for value inputs
 * @returns the text, '' when empty
 */
function argumentText(block: Block, name: string, gen: PythonGenerator): string {
  const field: unknown = block.getFieldValue(name)
  if (typeof field === 'string' && field !== '') return field
  return gen.valueToCode(block, name, PyOrder.ATOMIC)
}

function blockHandler(block: BoardBlock, category: BoardCategory): PythonBlockHandler {
  const python = block.python
  const items = itemMaps(block, category)
  const imports = python.imports
  // Definitions are templates too, name and code: `on_timer_trigger_timer${TIMER:field} = None` (TODO 101).
  const definitions = Object.entries(python.definitions ?? {}).map(
    ([name, code]) => [compileTemplate(name), compileTemplate(code)] as const,
  )
  const isValue = block.blockType === 'reporter' || block.blockType === 'boolean'
  const order = PyOrder[python.order ?? 'ATOMIC']
  const argOrder = PyOrder[python.argOrder ?? 'FUNCTION_CALL']
  const builtin = python.builtin ? BUILTINS[python.builtin] : null
  const template: CompiledTemplate | null = python.code !== undefined ? compileTemplate(python.code) : null
  const instance = python.instance
    ? {
        name: python.instance.name,
        code: python.instance.code !== undefined ? compileTemplate(python.instance.code) : null,
      }
    : null
  const hoist = python.hoist ?? null
  const engineArg = hoist !== null || instance !== null ? engineArgument(block, category) : null
  const provides = block.engine?.provides ?? null

  return (blockInstance, gen) => {
    addImports(gen, imports)
    const ctx = { block: blockInstance, gen, argOrder, items, names: {} as Record<string, string> }
    for (const [name, code] of definitions)
      gen.customFunctions_[renderTemplate(name, ctx)] = renderTemplate(code, ctx)
    if (builtin) return builtin(blockInstance, gen)
    if (!template) throw new Error(`block ${block.opcode}: no template and no builtin`)
    const engineNumber = engineArg !== null ? argumentText(blockInstance, engineArg, gen) : ''
    if (instance) {
      // One driver object per (pack block instance name, engine): `_env_1 = envsensor.EnvSensor(i2c(1))`.
      const varName = `_${instance.name}${engineNumber !== '' ? `_${engineNumber.replace(/\W/g, '_')}` : ''}`
      if (instance.code) gen.setups_[varName] = `${varName} = ${renderTemplate(instance.code, ctx)}`
      ctx.names.INSTANCE = varName
    }
    const code = renderTemplate(template, ctx)
    if (hoist !== null) {
      // Enable blocks run once in setup wherever they sit; the same engine number enabled twice keeps the last.
      const bucket = hoist === 'engines' ? gen.engines_ : gen.setups_
      const key = provides !== null ? `${provides}#${engineNumber}` : code
      bucket[key] = code.replace(/\n$/, '')
      return ''
    }
    return isValue ? [code, order] : code
  }
}

/**
 * Menu shadow blocks (menus with `acceptReporters`) report the selected value: as written for pins, numbers and
 * item values that are Python already; as a Python string literal for the `project:` menus (sprite, costume and
 * sound names), so `sprite_create(${NAME}, ...)` reads `sprite_create('Sprite1', ...)` from the menu and
 * `sprite_create(name, ...)` from a variable dropped on it. A pin menu that holds a placed part (`@servo-1:SIG`)
 * reports the board pin the part is wired to (`gen.wiring`).
 * @param menuName - the menu name, which is also the shadow block's field name
 * @param quote - whether the value is a name to quote
 * @returns a handler reporting the field's value at ATOMIC precedence
 */
function menuHandler(menuName: string, quote: boolean): PythonBlockHandler {
  return (block, gen) => {
    const value: unknown = block.getFieldValue(menuName)
    let text = typeof value === 'string' ? value : ''
    // A placed part chosen from a pin menu: the pin it is wired to now. `None` while it is not wired, so that
    // no `${PIN=1}` default stands in for it (the pin plan stops the upload and says which part).
    if (parsePartReference(text)) text = gen.wiring?.pins[text] ?? 'None'
    return [quote ? gen.quote_(text) : text, PyOrder.ATOMIC]
  }
}

/**
 * `global a, b` line for a hat function body, from the `variables_` bucket (`name = 0` / `name = []`).
 * @param gen - the generator
 * @returns the indented line, or '' without variables
 */
const globalsLine = (gen: PythonGenerator): string => {
  const names: string[] = []
  for (const variable of Object.values(gen.variables_)) {
    names.push(variable.slice(0, variable.indexOf('=') - 1))
  }
  return names.length ? `${gen.INDENT}global ${names.join(', ')}\n` : ''
}

/**
 * First free numeric suffix in `loops_` for `prefix`: '' then 1, 2, ...
 * @param gen - the generator
 * @param prefix - key prefix
 * @returns '' when `prefix` itself is free, else the first free number
 */
const freeSuffix = (gen: PythonGenerator, prefix: string): string | number => {
  let i: string | number = ''
  while (gen.loops_[prefix + i]) {
    i = typeof i === 'number' ? i + 1 : 1
  }
  return i
}

/**
 * The body of a hat function: `pass` when the hat has no blocks under it, else the `global` line and the stack's
 * code indented by one level.
 * @param block - the hat instance whose stack is the body
 * @param gen - the generator
 * @returns the indented body, each line ending with '\n'
 */
function hatBody(block: Block, gen: PythonGenerator): string {
  if (!block.nextConnection?.targetBlock()) return `${gen.INDENT}pass\n`
  let code = globalsLine(gen)
  const bodyCode = gen.scrub_(block, '')
  if (bodyCode.trim() !== '') {
    code += `${bodyCode
      .split('\n')
      .map((line) => gen.INDENT + line)
      .join('\n')}\n`
  }
  return code
}

function hatHandler(hat: BoardBlock, spec: BoardHatPython, options: DefineBoardBlocksOptions): PythonBlockHandler {
  // A hat's own imports come on top of the board's: the script under it uses the board's API too.
  const imports = [...(options.python?.imports ?? []), ...(spec.imports ?? [])]
  const items = itemMaps(hat, null)
  if (spec.kind === 'begin') {
    const preamble = spec.preamble ?? options.python?.setup ?? ''
    const requireLine = options.requireApi ? `require_api(${JSON.stringify(options.requireApi)})\n` : ''
    return (block, gen) => {
      addImports(gen, imports)
      let code = requireLine + preamble
      if (!block.nextConnection?.targetBlock()) code += 'pass\n'
      return code
    }
  }
  const name = compileTemplate(spec.name ?? '')
  const suffixKey = spec.suffixKey !== undefined ? compileTemplate(spec.suffixKey) : name
  const condition = spec.condition !== undefined ? compileTemplate(spec.condition) : null
  const params = (spec.params ?? []).join(', ')
  return (block, gen) => {
    addImports(gen, imports)
    const ctx = { block, gen, argOrder: PyOrder.FUNCTION_CALL, items }
    const baseName = renderTemplate(name, ctx)
    const key = renderTemplate(suffixKey, ctx)
    const i = freeSuffix(gen, key)
    const fullName = `${baseName}${i}`
    if (condition) {
      gen.loops_[`${key}${i}`] = `if ${renderTemplate(condition, ctx)}:\n${gen.INDENT}${gen.INDENT}${fullName}()`
    }
    gen.libraries_[`def ${fullName}`] = `def ${fullName}(${params}):\n${hatBody(block, gen)}`
    return null
  }
}

/**
 * Installs the `forBlock` handlers of a board on a generator. Calling it again for the same board replaces them.
 * @param generator - the generator to extend
 * @param blocks - the board's (validated) block catalogue
 * @param options - the device id and the manifest's `python` section
 * @returns the block types that got a handler
 */
export function defineBoardBlocks(
  generator: PythonGenerator,
  blocks: BoardBlocks,
  options: DefineBoardBlocksOptions,
): BoardBlockRegistration {
  const { deviceId } = options
  const types: string[] = []
  const forBlock = generator.forBlock
  for (const category of blocks.categories) {
    for (const [menuName, menu] of Object.entries(category.menus ?? {})) {
      if (!menu.acceptReporters) continue
      const type = menuTypeOf(deviceId, category, menuName)
      forBlock[type] = menuHandler(menuName, menu.source?.startsWith('project:') === true)
      types.push(type)
    }
    for (const block of category.blocks) {
      if (block === '---') continue
      const type = opcodeOf(deviceId, category, block)
      forBlock[type] = blockHandler(block, category)
      types.push(type)
    }
  }
  for (const hat of blocks.hats ?? []) {
    const spec = hat.python.hat
    if (!spec) throw new Error(`hat ${hat.opcode}: missing python.hat`)
    forBlock[hat.opcode] = hatHandler(hat, spec, options)
    if (spec.kind === 'begin') generator.beginHatTypes.add(hat.opcode)
    types.push(hat.opcode)
  }
  return { deviceId, types }
}
