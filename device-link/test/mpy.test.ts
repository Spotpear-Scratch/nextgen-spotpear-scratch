import { describe, expect, test } from 'vitest'
import { parseMpyFormat, readMpyFormat } from '../src/index'
import { createRig } from './helpers'

describe('mpy format', () => {
  // The values our boards report (measured 2026-12-17).
  test('unpacks the micro:bit SpotPear firmware, the C3 and the S3', () => {
    expect(parseMpyFormat(6661)).toEqual({ version: 5, feature: 2, arch: 6, archName: 'armv7em', value: 6661 })
    expect(parseMpyFormat(12038)).toEqual({ version: 6, feature: 3, arch: 11, archName: 'rv32imc', value: 12038 })
    expect(parseMpyFormat(11014)).toEqual({ version: 6, feature: 3, arch: 10, archName: 'xtensawin', value: 11014 })
  })

  test('a firmware without native code, an unknown architecture, none at all', () => {
    expect(parseMpyFormat(6)).toMatchObject({ version: 6, arch: 0, archName: null })
    expect(parseMpyFormat(6 | (40 << 10))).toMatchObject({ arch: 40, archName: null })
    expect(parseMpyFormat(null)).toBeNull()
    expect(parseMpyFormat(0)).toBeNull()
  })

  test('asks the board, which may load no .mpy files at all', async () => {
    const { repl } = await createRig({ mpy: 12038 })
    expect(await readMpyFormat(repl)).toMatchObject({ version: 6, archName: 'rv32imc' })
    const official = await createRig({ flat: true })
    expect(await readMpyFormat(official.repl)).toBeNull()
  })
})
