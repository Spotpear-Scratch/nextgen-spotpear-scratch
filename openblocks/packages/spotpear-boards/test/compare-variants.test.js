/**
 * `compareVariants`: what differs between the versions of a board or a part for what a kit uses of it
 * (docs/design-kits.md decision 2), with the micro:bit V1 and V2 as the board and a made-up part in two versions.
 */
import { describe, expect, test } from 'vitest'
import {
  BOARD_USE_TAG,
  COMPARE_SENTENCES,
  compareVariants,
  formatBytes,
  getBundledBoard,
  makeTranslator,
  parseYaml,
  validatePart,
  withPartVariant,
} from '../src/index.ts'

const microbit = getBundledBoard('bbc-microbit').manifest
const REMEDY = 'Turn the LED display off with display.off() to use this pin.'
const NOTE = 'The IR receiver shares P9 with the LED display: turn the display off to use it.'

describe('the micro:bit V2 and V1 for a robot car', () => {
  const uses = {
    pins: [
      { pin: 'P9', what: 'IR receiver' },
      { pin: 'P8', what: 'NeoPixels' },
      { pin: 'P14', what: 'Line sensor' },
    ],
    calls: ['microphone'],
    notes: { v1: NOTE },
  }
  const result = compareVariants(microbit, uses)

  test('the versions in the order of the manifest', () => {
    expect(result.variants).toEqual([
      { id: 'v2', name: 'V2' },
      { id: 'v1', name: 'V1' },
    ])
  })

  test('P9 is a column of the V1 display: a warning with the way to free it', () => {
    expect(result.rows.filter((row) => row.kind === 'pin')).toEqual([
      {
        kind: 'pin',
        id: 'P9',
        label: 'P9: IR receiver',
        cells: { v2: { status: 'ok', text: 'Free' }, v1: { status: 'warn', text: 'LED Col 7' } },
        remedy: REMEDY,
      },
    ])
  })

  test('the pins no version uses itself are the same on both', () => {
    expect(result.same).toEqual([
      { pin: 'P8', what: 'NeoPixels' },
      { pin: 'P14', what: 'Line sensor' },
    ])
  })

  test('what V1 lacks is one row under its label; the microphone the kit uses makes it missing', () => {
    const features = result.rows.filter((row) => row.kind === 'feature')
    expect(features.map((row) => [row.id, row.label, row.cells.v2, row.cells.v1])).toEqual([
      [
        'microphone speaker pin_logo microbit.set_volume',
        'Speaker, microphone and touch logo',
        { status: 'ok', text: 'Yes' },
        { status: 'missing', text: 'Missing: the kit uses it' },
      ],
    ])
    expect(compareVariants(microbit, {}).rows.find((row) => row.kind === 'feature').cells.v1).toEqual({
      status: 'info',
      text: 'Not on this version',
    })
  })

  test('an entry of without in no group of lacks is a row of its own, by its API name', () => {
    const bare = JSON.parse(JSON.stringify(microbit))
    delete bare.variants[1].lacks
    const features = compareVariants(bare, { calls: ['microphone'] }).rows.filter((row) => row.kind === 'feature')
    expect(features.map((row) => [row.label, row.cells.v1.status])).toEqual([
      ['microphone', 'missing'],
      ['speaker', 'info'],
      ['pin_logo', 'info'],
      ['microbit.set_volume', 'info'],
    ])
  })

  test('a function of a module the version lacks counts as using it', () => {
    const row = compareVariants(microbit, { calls: ['microphone.sound_level'] }).rows.find(
      (r) => r.kind === 'feature',
    )
    expect(row.cells.v1.status).toBe('missing')
    const volume = compareVariants(microbit, { calls: ['microbit'] }).rows.find((r) => r.kind === 'feature')
    expect(volume.cells.v1.status).toBe('info')
  })

  test('RAM and flash side by side, never a warning', () => {
    expect(result.rows.filter((row) => row.kind === 'fact')).toEqual([
      {
        kind: 'fact',
        id: 'ram',
        label: 'RAM',
        cells: { v2: { status: 'info', text: '128 KB' }, v1: { status: 'info', text: '16 KB' } },
      },
      {
        kind: 'fact',
        id: 'flash',
        label: 'Flash',
        cells: { v2: { status: 'info', text: '512 KB' }, v1: { status: 'info', text: '256 KB' } },
      },
    ])
  })

  test("the kit's note on V1", () => {
    expect(result.rows.filter((row) => row.kind === 'note')).toEqual([
      {
        kind: 'note',
        id: 'note',
        label: 'Note',
        cells: { v2: { status: 'info', text: '' }, v1: { status: 'info', text: NOTE } },
      },
    ])
  })

  test('pins, then features, facts and the note', () => {
    expect(result.rows.map((row) => row.kind)).toEqual(['pin', 'feature', 'fact', 'fact', 'note'])
  })
})

describe('no rows for what is the same', () => {
  test('a pin both versions use alike, or neither, is no row', () => {
    const { rows, same } = compareVariants(microbit, {
      pins: [
        { pin: 'P5', what: 'Bumper' },
        { pin: 'P0', what: 'Buzzer' },
      ],
    })
    expect(rows.filter((row) => row.kind === 'pin')).toEqual([])
    expect(same).toEqual([{ pin: 'P0', what: 'Buzzer' }])
  })
  test('one version compared with itself differs in nothing', () => {
    const one = compareVariants(
      microbit,
      { pins: [{ pin: 'P9', what: 'IR' }], calls: ['microphone'] },
      { variants: ['v1'] },
    )
    expect(one).toEqual({ variants: [{ id: 'v1', name: 'V1' }], rows: [], same: [] })
  })
  test('the versions asked for, in that order; an id the board does not have is left out', () => {
    const { variants } = compareVariants(microbit, {}, { variants: ['v1', 'v3', 'v2'] })
    expect(variants.map((v) => v.id)).toEqual(['v1', 'v2'])
  })
  test('a note on no compared version is no row', () => {
    const { rows } = compareVariants(microbit, { notes: { v1: NOTE } }, { variants: ['v2'] })
    expect(rows).toEqual([])
  })
  test('a board without versions compares nothing', () => {
    const c3 = getBundledBoard('spotpear-c3-minitv-144').manifest
    expect(compareVariants(c3, { pins: [{ pin: 'IO6', what: 'Servo' }] })).toEqual({
      variants: [],
      rows: [],
      same: [{ pin: 'IO6', what: 'Servo' }],
    })
  })
})

// A part in two versions: V2 has a sensor of its own on SIG and lacks a function of its driver.
const PART = validatePart(
  parseYaml(
    `
part: 1
id: test-module
name: Test module
kind: module
headers:
  - { id: J1, side: left, pins: [VCC, GND, SIG, OUT] }
pins:
  VCC: { type: power-in, needs: [3, 5.5] }
  GND: { type: ground }
  SIG: { type: io, volts: 3.3 }
  OUT: { type: out }
variants:
  v1:
    name: V1
    facts: { ram: 2048, flash: 32768 }
  v2:
    name: V2
    looks: A blue board.
    facts: { ram: 2048, flash: 65536 }
    pins:
      SIG: { note: Light sensor, tags: [${BOARD_USE_TAG}], volts: 5 }
    features: [light]
    without: [module.fast]
`,
    'part.yaml',
  ),
)

describe('the versions of a part', () => {
  test('a part that is no board writes its versions in full', () => {
    expect(PART.errors).toEqual([])
    expect(PART.value.variants.v2).toEqual({
      name: 'V2',
      looks: 'A blue board.',
      facts: { ram: 2048, flash: 65536 },
      pins: { SIG: { note: 'Light sensor', tags: [BOARD_USE_TAG], volts: 5 } },
      features: ['light'],
      without: ['module.fast'],
    })
  })
  test("withPartVariant lays a version's pin facts over the part's", () => {
    const part = PART.value
    expect(withPartVariant(part, 'v2').pins.SIG).toEqual({
      ...part.pins.SIG,
      note: 'Light sensor',
      tags: [BOARD_USE_TAG],
      volts: 5,
    })
    expect(withPartVariant(part, 'v1').pins).toBe(part.pins)
    expect(withPartVariant(part, 'v3')).toBe(part)
  })
  test('compared: the pin a version uses itself, what it lacks, the fact that differs', () => {
    const { variants, rows, same } = compareVariants(PART.value, {
      pins: [
        { pin: 'SIG', what: 'Button' },
        { pin: 'OUT', what: 'LED' },
      ],
      calls: ['module.fast'],
    })
    expect(variants).toEqual([
      { id: 'v1', name: 'V1' },
      { id: 'v2', name: 'V2' },
    ])
    expect(rows).toEqual([
      {
        kind: 'pin',
        id: 'SIG',
        label: 'SIG: Button',
        cells: { v1: { status: 'ok', text: 'Free' }, v2: { status: 'warn', text: 'Light sensor' } },
      },
      {
        kind: 'feature',
        id: 'module.fast',
        label: 'module.fast',
        cells: { v1: { status: 'ok', text: 'Yes' }, v2: { status: 'missing', text: 'Missing: the kit uses it' } },
      },
      {
        kind: 'fact',
        id: 'flash',
        label: 'Flash',
        cells: { v1: { status: 'info', text: '32 KB' }, v2: { status: 'info', text: '64 KB' } },
      },
    ])
    expect(same).toEqual([{ pin: 'OUT', what: 'LED' }])
  })
  test('a fact one version does not state is shown as not stated', () => {
    const part = structuredClone(PART.value)
    delete part.variants.v1.facts
    const ram = compareVariants(part, {}).rows.find((row) => row.id === 'ram')
    expect(ram.cells).toEqual({ v1: { status: 'info', text: 'Not stated' }, v2: { status: 'info', text: '2 KB' } })
  })
})

describe('the texts', () => {
  test('sizes', () => {
    expect([512, 1024, 1536, 131072, 1 << 20, 4 << 20, 1536 << 10].map(formatBytes)).toEqual([
      '512 bytes',
      '1 KB',
      '1.5 KB',
      '128 KB',
      '1 MB',
      '4 MB',
      '1536 KB',
    ])
  })
  test('every text the engine makes is one of its sentences, so a language pack translates it', () => {
    const pack = { sentences: Object.fromEntries(COMPARE_SENTENCES.map((s) => [s, `[${s}]`])) }
    const translate = makeTranslator(pack)
    const { rows } = compareVariants(microbit, {
      pins: [{ pin: 'P9', what: 'IR receiver' }],
      calls: ['microphone'],
      notes: { v1: NOTE },
    })
    const made = rows.flatMap((row) => [
      ...(row.kind === 'feature' ? [] : [row.label]),
      ...Object.values(row.cells)
        // a pin's use is the manifest's text, a note the kit's, an empty cell says nothing
        .filter((cell) => !(row.kind === 'pin' && cell.status === 'warn') && row.kind !== 'note')
        .map((cell) => cell.text),
    ])
    expect(made.length).toBeGreaterThan(10)
    for (const text of made) expect(translate(text), text).not.toBe(text)
  })
})
