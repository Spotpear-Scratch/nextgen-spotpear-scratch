import { describe, expect, test } from 'vitest'
import {
  BADGE_FIELD,
  badgeStateOf,
  getBundledBoard,
  toHatToolboxXml,
  toScratchBlockDefinitions,
} from '../src/index.ts'
import { c3Blocks } from './helpers.js'

describe('toScratchBlockDefinitions', () => {
  test('C3: three hats, then the shadows in first-use order', () => {
    const defs = toScratchBlockDefinitions(c3Blocks(), { badge: false })
    expect(defs.map((d) => d.type)).toEqual([
      'event_whenspotpearbegin',
      'event_whenspotpearbuttonpressed',
      'event_whenspotpeartimerexpires',
      'math_uint10_number',
      'matrix16x16',
      'math_uint8_number',
    ])
    expect(defs[0].json).toEqual({ message0: 'when spotpear begin', extensions: ['colours_event', 'shape_hat'] })
    expect(defs[1].json).toEqual({
      message0: 'when button %1 pressed',
      args0: [
        {
          type: 'field_dropdown',
          name: 'KEY_OPTION',
          options: [
            ['K1', 'a'],
            ['K2', 'b'],
            ['K1+K2', 'ab'],
          ],
        },
      ],
      extensions: ['colours_event', 'shape_hat'],
    })
    expect(defs[2].json.args0[0].options).toEqual([
      ['A', '1'],
      ['B', '2'],
      ['C', '3'],
      ['D', '4'],
      ['E', '5'],
    ])
    expect(defs[3].json).toEqual({
      message0: '%1',
      args0: [{ type: 'field_number', name: 'NUM', value: '0', min: 0, max: 1023, precision: 1 }],
      output: 'Number',
      outputShape: 2,
      extensions: ['colours_textfield'],
    })
    expect(defs[5].json.args0[0]).toMatchObject({ min: 0, max: 255 })
    expect(defs[4].json.args0[0]).toEqual({ type: 'field_matrix_nxn', name: 'MATRIX', width: 16, height: 16 })
  })

  test('hats lead with the capability badge field by default (unknown until a report arrives)', () => {
    const [begin, button] = toScratchBlockDefinitions(c3Blocks())
    expect(begin.json.message0).toBe('%1 when spotpear begin')
    expect(begin.json.args0).toHaveLength(1)
    expect(begin.json.args0[0]).toMatchObject({ type: 'field_image', name: BADGE_FIELD, width: 14, height: 14 })
    expect(badgeStateOf(begin.json.args0[0].src)).toBe('unknown')
    expect(button.json.message0).toBe('%1 when button %2 pressed')
    expect(button.json.args0.map((a) => a.name)).toEqual([BADGE_FIELD, 'KEY_OPTION'])
    const [withGlyphs] = toScratchBlockDefinitions(c3Blocks(), { requirements: ['i2c', 'onewire'] })
    expect(withGlyphs.json.message0).toBe('%1 %2 %3 when spotpear begin')
    expect(withGlyphs.json.args0.map((a) => a.name)).toEqual([
      BADGE_FIELD,
      'SPOTPEAR_REQ_i2c',
      'SPOTPEAR_REQ_onewire',
    ])
  })

  test('example-blink needs only its hats', () => {
    const blink = getBundledBoard('example-blink')
    expect(toScratchBlockDefinitions(blink.blocks).map((d) => d.type)).toEqual([
      'event_whenexampleblinkbegin',
      'event_whenexampleblinkbutton',
    ])
  })

  test('toHatToolboxXml', () => {
    expect(toHatToolboxXml(c3Blocks())).toBe(
      '<block type="event_whenspotpearbegin"/>\n<block type="event_whenspotpearbuttonpressed"/>\n<block type="event_whenspotpeartimerexpires"/>',
    )
    expect(toHatToolboxXml({ categories: [] })).toBe('')
  })
})
