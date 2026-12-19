/**
 * A draft pack from a driver's public API (docs/design-driver-import.md, "Drafting blocks, and curating them"):
 * one driver object per engine (`python.instance`), a reporter per property and per value-like method, a command
 * per setter and per other method. The texts come from the names and are meant to be reworded: `applyCuration`
 * applies our wording, hides and reorders blocks and adds hand-written ones. The draft is a starting point, never
 * shipped as it is.
 */
import type { BoardArgument, BoardBlock, BoardBlocks, BoardCategory, BlockPack, PackFetch } from '@spotpear/boards'
import type { PythonApi, PythonClass, PythonParam } from './python-api'

const INSTANCE = '$' + '{INSTANCE}'
const field = (name: string): string => '$' + `{${name}:field}`
const value = (name: string, fallback: string): string => '$' + `{${name}=${fallback}}`

export interface DraftOptions {
  /** Pack id, kebab-case (`drv-bme280`). */
  id: string
  /** The part's name, also the start of every block text (`BME280`). */
  name: string
  description?: string
  /** Board ids the pack applies to. */
  boards: string[]
  /** How the part is wired: an I2C engine, or one pin. */
  bus: 'i2c' | 'pin'
  /** The module the class is in, as imported (`adafruit_bme280.basic`). */
  module: string
  className: string
  /** Its addresses, the default first (I2C). */
  addresses?: string[]
  /** A CircuitPython driver: its bus goes through the compatibility layer's busio. */
  circuitpython?: boolean
  /** Values for constructor parameters that have no default (`{width: '128'}`). */
  args?: Record<string, string>
  fetch: PackFetch
}

export interface Draft {
  pack: BlockPack
  blocks: BoardBlocks
  /** API members the draft did not make a block of, with why. */
  skipped: string[]
}

/**
 * Block words from a Python name.
 * @param name - `relative_humidity`
 * @returns `relative humidity`
 */
const words = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .trim()
    .toLowerCase()
/**
 * An opcode from a Python name.
 * @param name - `relative_humidity`
 * @returns `relativeHumidity`
 */
const camel = (name: string): string => name.toLowerCase().replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase())
const upper = (name: string): string => name.toUpperCase().replace(/[^A-Z0-9]/g, '_')

const isNumber = (text: string | null): boolean => text !== null && /^-?(0x[0-9a-f]+|\d+(\.\d*)?)$/i.test(text)

function argumentOf(param: PythonParam): BoardArgument {
  return isNumber(param.default)
    ? { type: 'number', default: String(Number(param.default)) }
    : { type: 'string', default: param.default?.replace(/^['"]|['"]$/g, '') ?? '' }
}

/**
 * The constructor call of the driver object, bound to the engine the block names.
 * @param cls - the class
 * @param options - the draft's options
 * @returns the instance template
 */
function instanceCode(cls: PythonClass, options: DraftOptions): string {
  const params = cls.init ?? []
  const engine = field(options.bus === 'i2c' ? 'ENGINE' : 'PIN')
  const parts: string[] = []
  for (const param of params) {
    if (param.star) continue
    const name = param.name.toLowerCase()
    let text: string | null = null
    if (options.bus === 'i2c' && /^(i2c|i2c_bus|bus)$/.test(name)) {
      // A CircuitPython driver gets the engine's bus from the layer by its number, which works on the micro:bit
      // too (docs/design-driver-import-microbit.md); a MicroPython one takes the board's machine.I2C.
      text = options.circuitpython ? `spotpear_parts.i2c(${engine})` : `i2c(${engine})`
    } else if (options.bus === 'pin' && /^(pin|data_pin|gpio)$/.test(name)) {
      text = options.circuitpython ? `pin_gpio(${engine})` : `machine.Pin(pin_gpio(${engine}))`
    } else if (options.bus === 'i2c' && name.includes('addr') && options.addresses?.length) {
      const tuple = options.addresses.length === 1 ? `${options.addresses[0]},` : options.addresses.join(', ')
      const bus = options.circuitpython ? `spotpear_parts.i2c(${engine})` : `i2c(${engine})`
      text = `spotpear_parts.address(${bus}, (${tuple}), ${JSON.stringify(options.name)})`
    } else if (options.args && name in options.args) {
      text = options.args[name]
    }
    if (text === null) {
      if (param.default === null) throw new Error(`${cls.name}: no value for the constructor's "${param.name}"`)
      continue
    }
    parts.push(param.keywordOnly || parts.length !== params.indexOf(param) ? `${param.name}=${text}` : text)
  }
  return `${options.module}.${cls.name}(${parts.join(', ')})`
}

/**
 * A class with the members of its bases from the same file (`Adafruit_BME280_I2C(Adafruit_BME280)`), its own first.
 * @param cls - the class
 * @param api - the file's API
 * @param seen - classes already merged (a base listed twice is merged once)
 * @returns the class with every member it has
 */
function withInherited(cls: PythonClass, api: PythonApi, seen = new Set<string>()): PythonClass {
  seen.add(cls.name)
  let out = cls
  for (const baseName of cls.bases) {
    const base = api.classes.find((c) => c.name === baseName)
    if (!base || seen.has(base.name)) continue
    const full = withInherited(base, api, seen)
    out = {
      ...out,
      init: out.init ?? full.init,
      methods: [...out.methods, ...full.methods.filter((m) => !out.methods.some((o) => o.name === m.name))],
      properties: [
        ...out.properties,
        ...full.properties.filter((p) => !out.properties.some((o) => o.name === p.name)),
      ],
    }
  }
  return out
}

/**
 * Draft a pack (format 2) for one driver class.
 * @param api - the driver's API (`scanPythonApi` of the file with the class)
 * @param options - names, the bus, the fetch list
 * @returns the pack, its blocks and what was left out
 */
export function draftPack(api: PythonApi, options: DraftOptions): Draft {
  const found = api.classes.find((c) => c.name === options.className)
  if (!found) throw new Error(`no class ${options.className} (found: ${api.classes.map((c) => c.name).join(', ')})`)
  const cls = withInherited(found, api)
  const engineArg = options.bus === 'i2c' ? 'ENGINE' : 'PIN'
  const engineMenu = options.bus === 'i2c' ? 'i2c' : 'pins'
  const engineText = options.bus === 'i2c' ? `on I2C [${engineArg}]` : `on pin [${engineArg}]`
  const instance = { name: camel(options.className).replace(/^_+/, ''), code: instanceCode(cls, options) }
  const imports = [
    ...(options.circuitpython || options.bus === 'i2c' ? ['import spotpear_parts'] : []),
    ...(options.bus === 'pin' && !options.circuitpython ? ['import machine'] : []),
    `import ${options.module}`,
  ]
  const engine = { type: 'string' as const, menu: engineMenu, default: '1' }
  const block = (b: Omit<BoardBlock, 'python'> & { code: string; reporter: boolean }): BoardBlock => {
    const { code, reporter, ...rest } = b
    return {
      ...rest,
      arguments: { [engineArg]: engine, ...(rest.arguments ?? {}) },
      ...(options.bus === 'pin' ? { engine: { number: engineArg } } : {}),
      python: { code, ...(reporter ? { order: 'ATOMIC' as const } : {}), imports, instance },
    }
  }
  const blocks: BoardBlock[] = []
  const skipped: string[] = []
  for (const prop of cls.properties) {
    blocks.push(
      block({
        opcode: camel(prop.name),
        blockType: 'reporter',
        text: `${options.name} ${engineText} ${words(prop.name)}`,
        code: `${INSTANCE}.${prop.name}`,
        reporter: true,
      }),
    )
    if (prop.settable) {
      const arg = upper(prop.name)
      blocks.push(
        block({
          opcode: camel(`set_${prop.name}`),
          blockType: 'command',
          text: `set ${options.name} ${engineText} ${words(prop.name)} to [${arg}]`,
          arguments: { [arg]: { type: 'number', default: '0' } },
          code: `${INSTANCE}.${prop.name} = ${value(arg, '0')}\n`,
          reporter: false,
        }),
      )
    }
  }
  for (const method of cls.methods) {
    if (method.params.some((p) => p.star === '**')) {
      skipped.push(`${method.name}: takes **kwargs`)
      continue
    }
    const params = method.params.filter((p) => !p.star)
    const reporter = /^(get|read|is|has)_/.test(method.name) || /^(get|read|is|has)[A-Z]/.test(method.name)
    const args = Object.fromEntries(params.map((p) => [upper(p.name), argumentOf(p)]))
    const call = params
      .map((p) => {
        const arg = upper(p.name)
        const text = value(arg, String(args[arg].default ?? '0'))
        return p.keywordOnly ? `${p.name}=${text}` : text
      })
      .join(', ')
    const argText = params.map((p) => ` ${words(p.name)} [${upper(p.name)}]`).join('')
    blocks.push(
      block({
        opcode: camel(method.name),
        blockType: reporter ? (/^(is|has)/.test(method.name) ? 'boolean' : 'reporter') : 'command',
        text: `${options.name} ${engineText} ${words(method.name)}${argText}`,
        ...(params.length ? { arguments: args } : {}),
        code: `${INSTANCE}.${method.name}(${call})${reporter ? '' : '\n'}`,
        reporter,
      }),
    )
  }
  const category: BoardCategory = {
    id: options.id.replace(/^drv-/, '').replace(/[^a-z0-9]/g, ''),
    name: options.name,
    color1: '#0FBD8C',
    color2: '#0DA57A',
    color3: '#0B8E69',
    blocks,
    menus: {
      [engineMenu]:
        options.bus === 'i2c' ? { source: 'engines:i2c:enabled' } : { acceptReporters: true, source: 'pins' },
    },
  }
  const pack: BlockPack = {
    packVersion: 2,
    id: options.id,
    name: options.name,
    ...(options.description ? { description: options.description } : {}),
    version: '1.0.0',
    boards: options.boards,
    requires: { api: '>=1.5', features: [options.bus === 'i2c' ? 'i2c' : 'gpio'] },
    ...(options.bus === 'i2c' && options.addresses?.length
      ? {
          peripherals: [
            {
              id: options.id.replace(/^drv-/, ''),
              name: options.name,
              bus: 'i2c' as const,
              addresses: options.addresses,
            },
          ],
        }
      : {}),
    blocks: 'blocks.json',
    fetch: options.fetch,
  }
  return { pack, blocks: { categories: [category] }, skipped }
}

/** Our wording and choices over a draft (a curated pack's `curation.json`). */
export interface Curation {
  category?: Partial<Pick<BoardCategory, 'id' | 'name' | 'color1' | 'color2' | 'color3' | 'menus'>>
  /** opcode -> the block's text (the same `[ARG]` names). */
  texts?: Record<string, string>
  /** Opcodes left out. */
  hide?: string[]
  /** Opcodes first, in this order; the others follow as drafted. `---` puts a separator. */
  order?: string[]
  /** Hand-written blocks, appended (or placed by `order`). */
  add?: BoardBlock[]
  /** The constructor call, replacing the draft's. */
  instance?: string
}

/**
 * Apply a curation to a draft's blocks.
 * @param blocks - the draft's blocks (one category)
 * @param curation - our wording
 * @returns new blocks
 */
export function applyCuration(blocks: BoardBlocks, curation: Curation): BoardBlocks {
  const [category] = blocks.categories
  const drafted = category.blocks.filter((b): b is BoardBlock => typeof b === 'object' && 'opcode' in b)
  const all = [...drafted, ...(curation.add ?? [])]
    .filter((b) => !curation.hide?.includes(b.opcode))
    .map((b) => {
      const text = curation.texts?.[b.opcode]
      const instance =
        curation.instance && b.python.instance?.code
          ? { ...b.python, instance: { ...b.python.instance, code: curation.instance } }
          : b.python
      return { ...b, ...(text ? { text } : {}), python: instance }
    })
  const ordered: (BoardBlock | '---')[] = []
  for (const opcode of curation.order ?? []) {
    if (opcode === '---') {
      ordered.push('---')
      continue
    }
    const b = all.find((x) => x.opcode === opcode)
    if (!b) throw new Error(`curation: no block "${opcode}" to order`)
    ordered.push(b)
  }
  for (const b of all) if (!ordered.includes(b)) ordered.push(b)
  const menus = { ...category.menus, ...curation.category?.menus }
  return { ...blocks, categories: [{ ...category, ...curation.category, menus, blocks: ordered }] }
}
