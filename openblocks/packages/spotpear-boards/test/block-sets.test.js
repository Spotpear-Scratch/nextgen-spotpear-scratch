/**
 * Shared block sets: `{"include": "<set>:<category>"}` references in a blocks.json are spliced in by
 * `validateBlocks`, against the bundled sets by default or the `sets` option.
 */
import { describe, expect, test } from 'vitest'
import {
  assertBlocks,
  assertBlockSet,
  BoardValidationError,
  getBundledBlockSet,
  hasIncludes,
  validateBlocks,
} from '../src/index.ts'
import { clone, commonBlocks } from './helpers.js'

const category = (id, blocks, menus) => ({
  id,
  name: id,
  color1: '#111111',
  color2: '#222222',
  color3: '#333333',
  blocks,
  ...(menus ? { menus } : {}),
})
const command = (opcode, code = `${opcode}()\n`, args) => ({
  opcode,
  blockType: 'command',
  text: args ? `${opcode} [${Object.keys(args)[0]}]` : opcode,
  ...(args ? { arguments: args } : {}),
  python: { code },
})

/** A small set with two categories; `io` has a menu-driven block. */
const testSet = {
  id: 'testset',
  blocks: {
    categories: [
      category(
        'io',
        [
          command('on'),
          '---',
          command('level', 'level(${PIN:field})\n', { PIN: { type: 'string', menu: 'pins', default: '1' } }),
        ],
        {
          pins: { items: [{ text: 'one', value: '1' }] },
          unused: { items: [{ text: 'x', value: 'x' }] },
        },
      ),
      category('misc', [command('beep')]),
    ],
  },
}
const sets = [testSet]

describe('validateBlocks resolves includes', () => {
  test('a category include copies the whole category', () => {
    const result = validateBlocks({ categories: [{ include: 'testset:misc' }] }, { sets })
    expect(result.errors).toEqual([])
    expect(result.value).toEqual({ categories: [testSet.blocks.categories[1]] })
    expect(result.value.categories[0]).not.toBe(testSet.blocks.categories[1])
    expect(hasIncludes(result.value)).toBe(false)
  })

  test('a block include splices the blocks at that position and merges only the menus they use', () => {
    const source = {
      categories: [
        category('mine', [command('first'), { include: 'testset:io' }, command('last')], {
          own: { items: [{ text: 'a', value: 'a' }] },
        }),
      ],
      hats: [{ opcode: 'event_whenxbegin', blockType: 'hat', text: 'start', python: { hat: { kind: 'begin' } } }],
    }
    const result = validateBlocks(source, { sets })
    expect(result.errors).toEqual([])
    const [mine] = result.value.categories
    expect(mine.blocks.map((b) => (b === '---' ? b : b.opcode))).toEqual(['first', 'on', '---', 'level', 'last'])
    expect(Object.keys(mine.menus)).toEqual(['own', 'pins'])
    expect(result.value.hats).toBe(source.hats)
    // The source is left alone.
    expect(source.categories[0].blocks[1]).toEqual({ include: 'testset:io' })
  })

  test('a block include with "blocks" picks those blocks in the listed order', () => {
    const result = validateBlocks(
      { categories: [category('mine', [{ include: 'testset:io', blocks: ['level', 'on'] }])] },
      { sets },
    )
    expect(result.errors).toEqual([])
    const [mine] = result.value.categories
    expect(mine.blocks.map((b) => b.opcode)).toEqual(['level', 'on'])
    expect(mine.menus).toEqual({ pins: { items: [{ text: 'one', value: '1' }] } })
  })

  test('a category without menus gets none unless an included block needs one', () => {
    const result = validateBlocks({ categories: [category('mine', [{ include: 'testset:misc' }])] }, { sets })
    expect(result.value.categories[0]).not.toHaveProperty('menus')
  })

  test('the bundled "common" set is the default', () => {
    const result = validateBlocks({ categories: [{ include: 'common:console' }] })
    expect(result.errors).toEqual([])
    expect(result.value.categories[0]).toEqual(
      getBundledBlockSet('common').blocks.categories.find((category) => category.id === 'console'),
    )
    expect(assertBlocks({ categories: [{ include: 'common:timer' }] }).categories[0].blocks[0].opcode).toBe(
      'setTimer',
    )
  })
})

const BAD = [
  [
    'category include with extra keys',
    { categories: [{ include: 'testset:misc', name: 'x' }] },
    'blocks.categories[0].name',
    'unknown property',
  ],
  [
    'category include not a ref',
    { categories: [{ include: 'misc' }] },
    'blocks.categories[0].include',
    '<set>:<category>',
  ],
  [
    'category include not a string',
    { categories: [{ include: 5 }] },
    'blocks.categories[0].include',
    'expected a string',
  ],
  [
    'unknown set',
    { categories: [{ include: 'nope:misc' }] },
    'blocks.categories[0].include',
    'unknown block set "nope"',
  ],
  [
    'unknown category',
    { categories: [{ include: 'testset:nope' }] },
    'blocks.categories[0].include',
    'no category "nope"',
  ],
  [
    'duplicate category id after resolving',
    { categories: [{ include: 'testset:misc' }, category('misc', [command('x')])] },
    'blocks.categories[1].id',
    'duplicate category id "misc"',
  ],
  [
    'block include with extra keys',
    { categories: [category('m', [{ include: 'testset:io', opcode: 'x' }])] },
    'blocks.categories[0].blocks[0].opcode',
    'unknown property',
  ],
  [
    'block include "blocks" not strings',
    { categories: [category('m', [{ include: 'testset:io', blocks: [1] }])] },
    'blocks.categories[0].blocks[0].blocks[0]',
    'expected a string',
  ],
  [
    'block include "blocks" empty',
    { categories: [category('m', [{ include: 'testset:io', blocks: [] }])] },
    'blocks.categories[0].blocks[0].blocks',
    'must not be empty',
  ],
  [
    'block include naming a missing block',
    { categories: [category('m', [{ include: 'testset:io', blocks: ['on', 'nope'] }])] },
    'blocks.categories[0].blocks[0].blocks[1]',
    'no block "nope"',
  ],
  [
    'block include with an unknown set',
    { categories: [category('m', [command('a'), { include: 'other:io' }])] },
    'blocks.categories[0].blocks[1].include',
    'unknown block set "other"',
  ],
  [
    'duplicate opcode after resolving',
    { categories: [category('m', [command('on'), { include: 'testset:io' }])] },
    'blocks.categories[0]',
    'duplicate opcode "on"',
  ],
  [
    'menu conflict',
    {
      categories: [category('m', [{ include: 'testset:io' }], { pins: { items: [{ text: 'two', value: '2' }] } })],
    },
    'blocks.categories[0].blocks[0]',
    'menu "pins", which the category defines differently',
  ],
]

describe('validateBlocks reports bad includes with their path', () => {
  for (const [description, input, expectedPath, fragment] of BAD) {
    test(description, () => {
      const result = validateBlocks(input, { sets })
      expect(result.ok).toBe(false)
      const hit = result.errors.find((e) => e.path === expectedPath)
      expect(hit, `expected an error at ${expectedPath}, got ${JSON.stringify(result.errors)}`).toBeDefined()
      expect(hit.message).toContain(fragment)
    })
  }

  test('shape errors are reported before includes are resolved', () => {
    const result = validateBlocks({ categories: [{ include: 'testset:misc' }, { id: 'x' }] }, { sets })
    expect(result.ok).toBe(false)
    expect(result.errors.map((e) => e.path)).toContain('blocks.categories[1].name')
  })

  test('assertBlocks throws with the resolution errors', () => {
    expect(() => assertBlocks({ categories: [{ include: 'nope:x' }] }, { sets })).toThrow(BoardValidationError)
    expect(() => assertBlocks({ categories: [{ include: 'nope:x' }] }, { sets })).toThrow('unknown block set')
  })
})

describe('assertBlockSet', () => {
  test('the bundled common set is a valid set', () => {
    expect(assertBlockSet('common', commonBlocks())).toEqual(commonBlocks())
  })

  test('a set cannot include other sets or define hats', () => {
    const withInclude = clone(commonBlocks())
    withInclude.categories.push({ include: 'common:pin' })
    expect(() => assertBlockSet('x', withInclude)).toThrow('a block set cannot include other sets')
    const withHats = clone(commonBlocks())
    withHats.hats = [{ opcode: 'event_whenxbegin', blockType: 'hat', text: 'go', python: { hat: { kind: 'begin' } } }]
    expect(() => assertBlockSet('x', withHats)).toThrow('a block set cannot define hats')
    expect(() => assertBlockSet('x', { categories: [] })).toThrow('invalid block set "x"')
  })
})
