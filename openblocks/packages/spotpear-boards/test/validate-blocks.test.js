import { describe, expect, test } from 'vitest'
import { assertBlocks, BoardValidationError, validateBlocks } from '../src/index.ts'
import { c3Blocks, clone, readBoardFile, setAt } from './helpers.js'

describe('validateBlocks: good catalogues', () => {
  test('the bundled C3 blocks are valid', () => {
    const result = validateBlocks(c3Blocks())
    expect(result.errors).toEqual([])
    expect(result.ok).toBe(true)
    expect(result.value.categories).toHaveLength(9)
    expect(result.value.hats).toHaveLength(3)
  })

  test('the bundled example-blink blocks are valid', () => {
    expect(validateBlocks(readBoardFile('example-blink', 'blocks.json')).errors).toEqual([])
  })

  test('menus with a source and items with python, and item placeholders', () => {
    const blocks = {
      categories: [
        {
          id: 'x',
          name: 'X',
          color1: '#000000',
          color2: '#000000',
          color3: '#000000',
          blocks: [
            {
              opcode: 'go',
              blockType: 'command',
              text: 'go [PIN] [KEY]',
              arguments: {
                PIN: { type: 'number', menu: 'pins' },
                KEY: { type: 'string', menu: 'keys', default: 'a' },
              },
              python: { code: 'go(${PIN=0}, ${KEY:item})\n' },
            },
          ],
          menus: {
            pins: { acceptReporters: true, source: 'pins:touch' },
            keys: { items: [{ text: 'A', value: 'a', python: '1' }] },
          },
        },
      ],
      hats: [
        {
          opcode: 'event_whenxbutton',
          blockType: 'hat',
          text: 'when [K]',
          arguments: { K: { type: 'menu', options: [{ text: 'A', value: 'a', python: 'get_button(1)' }] } },
          python: { hat: { kind: 'poll', name: 'on_${K:field}', condition: '${K:item}' } },
        },
      ],
    }
    expect(validateBlocks(blocks).errors).toEqual([])
    const paths = (input) => validateBlocks(input).errors.map((e) => `${e.path}: ${e.message}`)
    expect(paths(setAt(clone(blocks), 'categories[0].menus.pins.source', 'buttons'))[0]).toContain(
      'blocks.categories[0].menus.pins.source: expected "pins"',
    )
    expect(paths(setAt(clone(blocks), 'categories[0].menus.pins.source', undefined))[0]).toBe(
      'blocks.categories[0].menus.pins.items: required',
    )
    expect(paths(setAt(clone(blocks), 'categories[0].menus.keys.items[0].python', 1))[0]).toContain(
      'blocks.categories[0].menus.keys.items[0].python: expected a string',
    )
    // :item needs a menu-backed argument; :item is not valid in a hat name.
    const noMenu = setAt(clone(blocks), 'categories[0].blocks[0].arguments.KEY', { type: 'string' })
    expect(paths(noMenu)[0]).toContain('${KEY:item}: ":item" needs an argument with a menu or options')
    expect(paths(setAt(clone(blocks), 'hats[0].python.hat.name', 'on_${K:item}'))[0]).toContain(
      'blocks.hats[0].python.hat.name: ${K:item}: only field placeholders are valid here',
    )
  })

  test('a catalogue without hats or menus is valid', () => {
    const blocks = {
      categories: [
        {
          id: 'x',
          name: 'X',
          color1: '#000000',
          color2: '#000000',
          color3: '#000000',
          blocks: [{ opcode: 'go', blockType: 'command', text: 'go', python: { code: 'go()\n' } }],
        },
      ],
    }
    expect(validateBlocks(blocks).ok).toBe(true)
  })
})

// Paths below the C3 catalogue: categories[0] = pin (setDigitalOutput, setPwmOutput, ---, readDigitalPin, ---,
// pinTouched), categories[2] = display (setLED, drawPixel, ...), hats[1] = button hat, hats[2] = timer hat.
const B0 = 'categories[0].blocks[0]'
const BAD_CASES = [
  ['not an object', null, [], 'blocks', 'expected an object'],
  ['unknown top-level key', 'extensions', [], 'blocks.extensions', 'unknown property'],
  ['missing categories', 'categories', undefined, 'blocks.categories', 'required'],
  ['empty categories', 'categories', [], 'blocks.categories', 'must not be empty'],
  ['category not an object', 'categories[0]', 'pin', 'blocks.categories[0]', 'expected an object'],
  ['unknown category key', 'categories[0].icon', 'x', 'blocks.categories[0].icon', 'unknown property'],
  ['category id with underscore', 'categories[0].id', 'my_pins', 'blocks.categories[0].id', 'letters and digits'],
  ['duplicate category id', 'categories[1].id', 'pin', 'blocks.categories[1].id', 'duplicate category id "pin"'],
  ['missing category name', 'categories[0].name', undefined, 'blocks.categories[0].name', 'required'],
  ['bad colour', 'categories[0].color2', 'blue', 'blocks.categories[0].color2', '#rrggbb'],
  ['missing category blocks', 'categories[0].blocks', undefined, 'blocks.categories[0].blocks', 'required'],
  ['menus not an object', 'categories[0].menus', [], 'blocks.categories[0].menus', 'expected an object'],
  ['menu not an object', 'categories[0].menus.pins', 'P0', 'blocks.categories[0].menus.pins', 'expected an object'],
  [
    'unknown menu key',
    'categories[0].menus.pins.default',
    'x',
    'blocks.categories[0].menus.pins.default',
    'unknown property',
  ],
  [
    'acceptReporters not boolean',
    'categories[0].menus.level.acceptReporters',
    'yes',
    'blocks.categories[0].menus.level.acceptReporters',
    'expected a boolean',
  ],
  [
    'menu items empty',
    'categories[0].menus.pins.items',
    [],
    'blocks.categories[0].menus.pins.items',
    'must not be empty',
  ],
  [
    'menu item without text',
    'categories[0].menus.level.items[0].text',
    undefined,
    'blocks.categories[0].menus.level.items[0].text',
    'required',
  ],
  [
    'menu item value not a string',
    'categories[0].menus.level.items[1].value',
    1,
    'blocks.categories[0].menus.level.items[1].value',
    'expected a string',
  ],
  ['block not an object', B0, 5, `blocks.${B0}`, 'expected an object'],
  ['unknown block key', `${B0}.func`, 'x', `blocks.${B0}.func`, 'unknown property'],
  ['missing opcode', `${B0}.opcode`, undefined, `blocks.${B0}.opcode`, 'required'],
  ['opcode not an identifier', `${B0}.opcode`, 'set-digital', `blocks.${B0}.opcode`, 'identifier'],
  [
    'duplicate opcode in a category',
    'categories[0].blocks[1].opcode',
    'setDigitalOutput',
    'blocks.categories[0].blocks[1].opcode',
    'duplicate opcode',
  ],
  [
    'unknown blockType',
    `${B0}.blockType`,
    'loop',
    `blocks.${B0}.blockType`,
    'expected one of command, reporter, boolean',
  ],
  ['hat inside a category', `${B0}.blockType`, 'hat', `blocks.${B0}.blockType`, 'top-level "hats"'],
  ['missing text', `${B0}.text`, undefined, `blocks.${B0}.text`, 'required'],
  [
    'text placeholder without argument',
    `${B0}.text`,
    'set [PIN] to [VALUE]',
    `blocks.${B0}.text`,
    '[VALUE] has no matching argument',
  ],
  [
    'argument unused in text',
    `${B0}.text`,
    'set [PIN]',
    `blocks.${B0}.arguments.LEVEL`,
    'not used in the block text',
  ],
  ['disableMonitor not boolean', `${B0}.disableMonitor`, 1, `blocks.${B0}.disableMonitor`, 'expected a boolean'],
  ['arguments not an object', `${B0}.arguments`, [], `blocks.${B0}.arguments`, 'expected an object'],
  ['argument not an object', `${B0}.arguments.PIN`, 'pins', `blocks.${B0}.arguments.PIN`, 'expected an object'],
  [
    'unknown argument key',
    `${B0}.arguments.PIN.shadow`,
    'x',
    `blocks.${B0}.arguments.PIN.shadow`,
    'unknown property',
  ],
  [
    'unknown argument type',
    `${B0}.arguments.PIN.type`,
    'pin',
    `blocks.${B0}.arguments.PIN.type`,
    'expected one of number, string, menu',
  ],
  [
    'argument menu not declared',
    `${B0}.arguments.PIN.menu`,
    'ports',
    `blocks.${B0}.arguments.PIN.menu`,
    'unknown menu "ports"',
  ],
  [
    'menu type without menu or options',
    `${B0}.arguments.PIN`,
    { type: 'menu' },
    `blocks.${B0}.arguments.PIN`,
    'needs "menu"',
  ],
  [
    'default of a wrong type',
    `${B0}.arguments.PIN.default`,
    [],
    `blocks.${B0}.arguments.PIN.default`,
    'string or a number',
  ],
  [
    'min without max',
    'categories[0].blocks[1].arguments.OUT.max',
    undefined,
    'blocks.categories[0].blocks[1].arguments.OUT',
    'given together',
  ],
  [
    'unsupported range',
    'categories[0].blocks[1].arguments.OUT.max',
    4095,
    'blocks.categories[0].blocks[1].arguments.OUT',
    'unsupported range 0..4095',
  ],
  [
    'range on a string argument',
    `${B0}.arguments.PIN`,
    { type: 'string', menu: 'pins', min: 0, max: 255 },
    `blocks.${B0}.arguments.PIN`,
    'only valid for "number"',
  ],
  [
    'min not a number',
    'categories[0].blocks[1].arguments.OUT.min',
    '0',
    'blocks.categories[0].blocks[1].arguments.OUT.min',
    'expected a number',
  ],
  ['missing python', `${B0}.python`, undefined, `blocks.${B0}.python`, 'required'],
  ['unknown python key', `${B0}.python.template`, 'x', `blocks.${B0}.python.template`, 'unknown property'],
  [
    'python without code or builtin',
    `${B0}.python`,
    {},
    `blocks.${B0}.python`,
    '"code" (a template) or "builtin" is required',
  ],
  ['code and builtin together', `${B0}.python.builtin`, 'legacyRgb', `blocks.${B0}.python`, 'mutually exclusive'],
  [
    'unknown builtin',
    'categories[3].blocks[10].python.builtin',
    'rgb',
    'blocks.categories[3].blocks[10].python.builtin',
    'expected one of legacyRgb',
  ],
  ['unknown order', `${B0}.python.order`, 'HIGH', `blocks.${B0}.python.order`, 'expected one of ATOMIC'],
  ['unknown argOrder', `${B0}.python.argOrder`, 'LOW', `blocks.${B0}.python.argOrder`, 'expected one of ATOMIC'],
  ['imports not strings', `${B0}.python.imports`, [1], `blocks.${B0}.python.imports[0]`, 'expected a string'],
  [
    'definition not a string',
    `${B0}.python.definitions`,
    { helper: 1 },
    `blocks.${B0}.python.definitions.helper`,
    'expected a string',
  ],
  [
    'hat section on a normal block',
    `${B0}.python.hat`,
    { kind: 'begin' },
    `blocks.${B0}.python.hat`,
    'only valid for hat blocks',
  ],
  [
    'template with unknown argument',
    `${B0}.python.code`,
    'x(${PORT})',
    `blocks.${B0}.python.code`,
    'no argument named "PORT"',
  ],
  [
    'template with unknown source',
    `${B0}.python.code`,
    'x(${PIN:input})',
    `blocks.${B0}.python.code`,
    'unknown source "input"',
  ],
  [
    'template with unknown filter',
    `${B0}.python.code`,
    'x(${PIN|upper})',
    `blocks.${B0}.python.code`,
    'unknown filter "upper"',
  ],
  [
    'template filter arity',
    `${B0}.python.code`,
    'x(${PIN|rows})',
    `blocks.${B0}.python.code`,
    'takes 1 argument(s), got 0',
  ],
  [
    'template with statement source',
    `${B0}.python.code`,
    'x:\n${PIN:statement}',
    `blocks.${B0}.python.code`,
    'statement inputs are not supported',
  ],
  ['template with stray ${', `${B0}.python.code`, 'x(${PIN)', `blocks.${B0}.python.code`, 'malformed placeholder'],
  ['hats not an array', 'hats', {}, 'blocks.hats', 'expected an array'],
  [
    'hat with a non-hat blockType',
    'hats[0].blockType',
    'command',
    'blocks.hats[0].blockType',
    'must have blockType "hat"',
  ],
  [
    'duplicate hat opcode',
    'hats[1].opcode',
    'event_whenspotpearbegin',
    'blocks.hats[1].opcode',
    'duplicate hat opcode',
  ],
  [
    'hat argument with a category menu',
    'hats[1].arguments.KEY_OPTION',
    { type: 'menu', menu: 'keys' },
    'blocks.hats[1].arguments.KEY_OPTION.menu',
    'inline "options"',
  ],
  [
    'hat options item without value',
    'hats[1].arguments.KEY_OPTION.options[0].value',
    undefined,
    'blocks.hats[1].arguments.KEY_OPTION.options[0].value',
    'expected a string',
  ],
  ['hat with code', 'hats[0].python.code', 'x', 'blocks.hats[0].python', 'hats use "hat"'],
  ['hat without hat section', 'hats[0].python', {}, 'blocks.hats[0].python.hat', 'required'],
  ['unknown hat key', 'hats[0].python.hat.callback', 'x', 'blocks.hats[0].python.hat.callback', 'unknown property'],
  [
    'unknown hat kind',
    'hats[0].python.hat.kind',
    'loop',
    'blocks.hats[0].python.hat.kind',
    'expected one of begin, poll, function',
  ],
  [
    'begin hat with a name',
    'hats[0].python.hat.name',
    'main',
    'blocks.hats[0].python.hat.name',
    'not valid for a "begin" hat',
  ],
  [
    'poll hat without name',
    'hats[1].python.hat.name',
    undefined,
    'blocks.hats[1].python.hat.name',
    'required for a "poll" hat',
  ],
  [
    'poll hat without condition',
    'hats[1].python.hat.condition',
    undefined,
    'blocks.hats[1].python.hat.condition',
    'required for a "poll" hat',
  ],
  [
    'function hat with condition',
    'hats[2].python.hat.condition',
    'x',
    'blocks.hats[2].python.hat.condition',
    'not valid for a "function" hat',
  ],
  [
    'function hat with preamble',
    'hats[2].python.hat.preamble',
    'x',
    'blocks.hats[2].python.hat.preamble',
    'only valid for a "begin" hat',
  ],
  [
    'hat params not strings',
    'hats[2].python.hat.params',
    [1],
    'blocks.hats[2].python.hat.params[0]',
    'expected a string',
  ],
  [
    'hat name using a value placeholder',
    'hats[1].python.hat.name',
    'on_${KEY_OPTION}',
    'blocks.hats[1].python.hat.name',
    'only field placeholders',
  ],
  [
    'hat name using an unknown field',
    'hats[1].python.hat.name',
    'on_${BUTTON:field}',
    'blocks.hats[1].python.hat.name',
    'no argument named "BUTTON"',
  ],
  [
    'hat condition with a syntax error',
    'hats[1].python.hat.condition',
    'x(${KEY_OPTION:field|hex(1)})',
    'blocks.hats[1].python.hat.condition',
    'takes 0 argument(s)',
  ],
]

describe('validateBlocks: bad catalogues report the path', () => {
  for (const [description, dotted, value, expectedPath, fragment] of BAD_CASES) {
    test(description, () => {
      const input = dotted === null ? value : setAt(c3Blocks(), dotted, value)
      const result = validateBlocks(input)
      expect(result.ok).toBe(false)
      const hit = result.errors.find((e) => e.path === expectedPath)
      expect(hit, `expected an error at ${expectedPath}, got ${JSON.stringify(result.errors)}`).toBeDefined()
      expect(hit.message).toContain(fragment)
    })
  }

  test('assertBlocks throws a BoardValidationError', () => {
    expect(() => assertBlocks({ categories: [] })).toThrow(BoardValidationError)
    expect(() => assertBlocks({ categories: [] })).toThrow('blocks.categories: must not be empty')
    expect(assertBlocks(c3Blocks()).hats[0].opcode).toBe('event_whenspotpearbegin')
  })
})

describe('menu sources filled at run time (TODO 27, 66)', () => {
  test('accepts engines:<protocol>:enabled and project:<kind>, rejects other qualifiers', () => {
    const blocks = c3Blocks()
    const paths = (input) => validateBlocks(input).errors.map((e) => `${e.path}: ${e.message}`)
    const ok = (source) => paths(setAt(clone(blocks), 'categories[0].menus.pins.source', source))
    expect(ok('engines:i2c:enabled')).toEqual([])
    expect(ok('engines:audio:enabled')).toEqual([])
    expect(ok('project:sprites')).toEqual([])
    expect(ok('project:costumes')).toEqual([])
    expect(ok('project:sounds')).toEqual([])
    expect(ok('engines:i2c:disabled')[0]).toContain('menus.pins.source')
    expect(ok('project:variables')[0]).toContain('menus.pins.source')
    expect(ok('enabled:i2c')[0]).toContain('menus.pins.source')
  })
})
