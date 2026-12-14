/**
 * Texts in another language (src/l10n.ts): exact texts, sentences with values, and the texts of a device's
 * block categories.
 */
import { describe, expect, test } from 'vitest'
import {
  deviceInfoTexts,
  getBundledBoard,
  hasWords,
  makeTranslator,
  sameArguments,
  toDeviceInfo,
  translateDeviceInfo,
} from '../src/index.ts'

const PACK = {
  texts: {
    'set digital pin [PIN] out [LEVEL]': 'setze Pin [PIN] auf [LEVEL]',
    Pins: 'Pins (de)',
    high: 'an',
    none: 'keiner',
    'a Pins block': 'ein Pin-Block',
  },
  sentences: {
    '{name} (not on the diagram)': '{name} (nicht im Schaltplan)',
    '{pin} is also used by {owners}': '{pin} ist belegt: {owners}',
    '{a} and {b}': '{a} und {b}',
    'Wiring: {text}': 'Verdrahtung: {text}',
    '{x} equals {x}': '{x} gleich {x}',
    'no {what} is enabled: add an "enable {what}" block': 'kein {what} aktiv: füge „{what} einschalten“ hinzu',
  },
}

describe('makeTranslator', () => {
  const t = makeTranslator(PACK)
  test('a text of the pack is exchanged, another is left', () => {
    expect(t('high')).toBe('an')
    expect(t('low')).toBe('low')
    expect(t('')).toBe('')
  })
  test('a sentence is found by its fixed words and its values are put into the translation', () => {
    expect(t('Servo 1 (not on the diagram)')).toBe('Servo 1 (nicht im Schaltplan)')
    expect(t('no I2C #? is enabled: add an "enable I2C #?" block')).toBe(
      'kein I2C #? aktiv: füge „I2C #? einschalten“ hinzu',
    )
    expect(t('no I2C #1 is enabled: add an "enable UART #1" block')).toBe(
      'no I2C #1 is enabled: add an "enable UART #1" block',
    )
  })
  test('a value is translated in its turn: a text, or a sentence', () => {
    expect(t('IO6 is also used by a Pins block')).toBe('IO6 ist belegt: ein Pin-Block')
    expect(t('Wiring: IO6 is also used by I2C #1 SDA and a Pins block')).toBe(
      'Verdrahtung: IO6 ist belegt: I2C #1 SDA und ein Pin-Block',
    )
  })
  test('without a pack every text stays', () => {
    expect(makeTranslator(null)('high')).toBe('high')
    expect(makeTranslator({})('Servo 1 (not on the diagram)')).toBe('Servo 1 (not on the diagram)')
  })
  test('a text that only looks like an expression is matched as text', () => {
    const odd = makeTranslator({ sentences: { 'a.b (c) [{x}]': 'ok {x}' } })
    expect(odd('a.b (c) [1]')).toBe('ok 1')
    expect(odd('aXb (c) [1]')).toBe('aXb (c) [1]')
  })
})

describe('the texts of a board', () => {
  const board = getBundledBoard('spotpear-c3-minitv-144')
  const info = () => toDeviceInfo(board.manifest, board.blocks)
  test('category names, block texts and menu words are what a pack covers; pin names are not', () => {
    const texts = deviceInfoTexts(info())
    expect(texts).toContain('Pins')
    expect(texts).toContain('set digital pin [PIN] out [LEVEL]')
    expect(texts).toContain('high')
    expect(texts).not.toContain('IO6')
    expect(texts.every(hasWords)).toBe(true)
    expect(new Set(texts).size).toBe(texts.length)
  })
  test("they are said in the pack's language; values and pin names stay", () => {
    const translated = translateDeviceInfo(info(), makeTranslator(PACK))
    const pins = translated.find((category) => category.id === 'pin')
    expect(pins.name).toBe('Pins (de)')
    expect(pins.blocks[0]).toMatchObject({ opcode: 'setDigitalOutput', text: 'setze Pin [PIN] auf [LEVEL]' })
    expect(pins.menus.level.items).toEqual([
      { text: 'an', value: '1' },
      { text: 'low', value: '0' },
    ])
    expect(pins.menus.pins.items[1]).toEqual({ text: 'IO6', value: '2' })
    expect(pins.blocks[1].text).toBe('set pwm pin [PIN] out [OUT]')
  })
  test('a block text keeps its arguments', () => {
    expect(sameArguments('set [PIN] out [LEVEL]', '[LEVEL] auf [PIN]')).toBe(true)
    expect(sameArguments('set [PIN] out [LEVEL]', 'setze [PIN]')).toBe(false)
    expect(sameArguments('set [PIN] out [LEVEL]', 'setze [PIN] auf [PEGEL]')).toBe(false)
  })
})
