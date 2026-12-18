import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  getBundledBlockSet,
  getBundledBoard,
  hasIncludes,
  loadBundledBlockSets,
  loadBundledBoards,
  svgDataUrl,
} from '../src/index.ts'
import { BOARDS_DIR, c3Blocks, c3BlocksSource, c3Manifest, commonBlocks } from './helpers.js'

const folders = (withManifest) =>
  fs
    .readdirSync(BOARDS_DIR)
    .filter((name) => fs.statSync(path.join(BOARDS_DIR, name)).isDirectory())
    .filter((name) => fs.existsSync(path.join(BOARDS_DIR, name, 'manifest.json')) === withManifest)
    .sort()

describe('loadBundledBoards', () => {
  test('every boards/* folder with a manifest is in the index, sorted by id', () => {
    const boards = folders(true)
    expect(boards).toContain('spotpear-c3-minitv-144')
    expect(boards).toContain('example-blink')
    expect(boards).toContain('spotpear-s3-amoled-143')
    expect(loadBundledBoards().map((b) => b.id)).toEqual(boards)
  })

  test('every boards/* folder without a manifest is a shared block set', () => {
    const sets = folders(false)
    expect(sets).toEqual(['common'])
    expect(loadBundledBlockSets().map((s) => s.id)).toEqual(sets)
    expect(getBundledBlockSet('common').blocks).toEqual(commonBlocks())
    expect(getBundledBlockSet('common').blocks.categories.map((c) => c.id)).toEqual([
      'pin',
      'engines',
      'timer',
      'display',
      'sprites',
      'sound',
      'console',
    ])
    expect(() => getBundledBlockSet('nope')).toThrow(/no bundled block set "nope"/)
  })

  test('the C3 is written with includes and resolves to the snapshot catalogue', () => {
    const source = c3BlocksSource()
    expect(hasIncludes(source)).toBe(true)
    expect(source.categories.filter((c) => c.include).map((c) => c.include)).toEqual([
      'common:pin',
      'common:engines',
      'common:timer',
      'common:sprites',
      'common:sound',
      'common:console',
    ])
    const c3 = getBundledBoard('spotpear-c3-minitv-144')
    expect(hasIncludes(c3.blocks)).toBe(false)
    expect(c3.blocks).toEqual(c3Blocks())
  })

  test('the C3 carries its manifest, blocks and icon', () => {
    const c3 = getBundledBoard('spotpear-c3-minitv-144')
    expect(c3.manifest).toEqual(c3Manifest())
    expect(c3.blocks).toEqual(c3Blocks())
    expect(c3.manifest.deviceId).toBe('spotpear')
    expect(c3.icon).toMatch(/^<svg/)
    expect(svgDataUrl(c3.icon)).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/)
    expect(c3.connectionIcon).toMatch(/^<svg/)
    expect(c3.manifest.connectionIcon).toBe('connection.svg')
  })

  test('no board exchanges green and blue in sprite palettes: each firmware shows LVGL colours as they are', () => {
    const exchanging = loadBundledBoards()
      .filter((b) => b.manifest.display?.swapGB)
      .map((b) => b.id)
    expect(exchanging).toEqual([])
  })

  test('example-blink is a second board with its own device id and blocks', () => {
    const blink = getBundledBoard('example-blink')
    expect(blink.manifest.deviceId).toBe('exampleblink')
    expect(blink.blocks.categories.map((c) => c.id)).toEqual(['blink'])
    expect(blink.blocks.hats.map((h) => h.opcode)).toEqual([
      'event_whenexampleblinkbegin',
      'event_whenexampleblinkbutton',
    ])
    expect(blink.icon).toContain('<svg')
    expect(blink.connectionIcon).toBeNull()
    expect(blink.api).toBeNull()
  })

  test('boards with a staged api.json carry it, validated', () => {
    const c3 = getBundledBoard('spotpear-c3-minitv-144')
    expect(c3.api.apiVersion).toBe(c3.manifest.firmware.apiVersion)
    expect(Object.keys(c3.api.modules.spotpear.functions)).toContain('set_pin')
  })

  test('device ids are unique across bundled boards', () => {
    const ids = loadBundledBoards().map((b) => b.manifest.deviceId)
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('getBundledBoard rejects unknown ids', () => {
    expect(() => getBundledBoard('nope')).toThrow(/no bundled board "nope"/)
  })
})

describe('the 16x16 show-image default', () => {
  // Every board that has the 16x16 block opens with the same picture: a heart. The MiniTV used to
  // inherit OpenBlock's default, which is the 5x5 pattern repeated to fill 256 cells and reads as
  // random dots on a 16-wide grid.
  const HEART = [
    '................',
    '................',
    '..###.....###...',
    '.#####...#####..',
    '#######.#######.',
    '################',
    '################',
    '.##############.',
    '..############..',
    '...##########...',
    '....########....',
    '.....######.....',
    '......####......',
    '.......##.......',
    '................',
    '................',
  ]
    .join('')
    .replace(/\./g, '0')
    .replace(/#/g, '1')

  const defaultsOf = (blocks) => {
    const found = []
    for (const category of blocks.categories) {
      for (const block of category.blocks ?? []) {
        if (block.opcode === 'showImage16x16') found.push(block.arguments.VALUE.default)
      }
    }
    return found
  }

  test('every bundled board that has the block opens with the heart', () => {
    const boards = loadBundledBoards().filter((board) => defaultsOf(board.blocks).length > 0)
    expect(boards.map((board) => board.id).sort()).toEqual([
      'spotpear-c3-minitv-144',
      'spotpear-s3-ai-dog',
      'spotpear-s3-amoled-143',
      'spotpear-s3-lcd-128-box',
    ])
    for (const board of boards) {
      for (const value of defaultsOf(board.blocks)) {
        expect(value.length, `${board.id}: a 16x16 matrix is 256 cells`).toBe(256)
        expect(value, `${board.id}: the 16x16 block should open with the heart`).toBe(HEART)
      }
    }
  })
})
