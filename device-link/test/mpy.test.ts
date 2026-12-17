import { describe, expect, test } from 'vitest'
import { MPY_FORMAT_PROGRAM, parseMicroPythonVersion, parseMpyFormat, readMpyFormat } from '../src/index'
import { createRig } from './helpers'

const MICROBIT_VERSION = 'micro:bit v2.1.2+0697c6d on 2023-10-30; MicroPython v1.18 on 2023-10-30'

describe('mpy format', () => {
  // The values our boards report (measured 2026-12-17).
  test('unpacks the micro:bit SpotPear firmware, the C3 and the S3', () => {
    expect(parseMpyFormat(6661, [1, 18, 0])).toEqual({
      version: 5,
      feature: 2,
      arch: 6,
      archName: 'armv7em',
      value: 6661,
      micropython: [1, 18, 0],
    })
    expect(parseMpyFormat(12038)).toEqual({
      version: 6,
      feature: 3,
      arch: 11,
      archName: 'rv32imc',
      value: 12038,
      micropython: null,
    })
    expect(parseMpyFormat(11014, [1, 29, 0])).toEqual({
      version: 6,
      feature: 3,
      arch: 10,
      archName: 'xtensawin',
      value: 11014,
      micropython: [1, 29, 0],
    })
  })

  test('a firmware without native code, an unknown architecture, none at all', () => {
    expect(parseMpyFormat(6)).toMatchObject({ version: 6, arch: 0, archName: null })
    expect(parseMpyFormat(6 | (40 << 10))).toMatchObject({ arch: 40, archName: null })
    expect(parseMpyFormat(null)).toBeNull()
    expect(parseMpyFormat(0)).toBeNull()
    expect(parseMpyFormat(null, [1, 18, 0])).toBeNull()
  })

  test('reads sys.implementation.version as MicroPython prints it', () => {
    expect(parseMicroPythonVersion('(1, 18, 0)')).toEqual([1, 18, 0])
    expect(parseMicroPythonVersion("(1, 29, 0, '')")).toEqual([1, 29, 0])
    expect(parseMicroPythonVersion("(1, 30, 0, 'preview')")).toEqual([1, 30, 0])
    expect(parseMicroPythonVersion('None')).toBeNull()
    expect(parseMicroPythonVersion('12038')).toBeNull()
  })

  test('one exchange asks for both', () => {
    expect(MPY_FORMAT_PROGRAM.match(/print\(/g)).toHaveLength(2)
  })

  test('asks the board, which may load no .mpy files at all', async () => {
    const { repl } = await createRig({ mpy: 12038 })
    expect(await readMpyFormat(repl)).toMatchObject({ version: 6, archName: 'rv32imc', micropython: [1, 24, 1] })
    const official = await createRig({ flat: true, version: MICROBIT_VERSION })
    expect(await readMpyFormat(official.repl)).toBeNull()
  })

  test('tells MicroPython 1.29 from 1.24, both loading .mpy version 6', async () => {
    const c3 = await createRig({ mpy: 12038, release: '1.29.0', version: 'v1.29.0 on 2026-08-24' })
    expect(await readMpyFormat(c3.repl)).toMatchObject({ version: 6, archName: 'rv32imc', micropython: [1, 29, 0] })
    const microbit = await createRig({ flat: true, mpy: 6661, version: MICROBIT_VERSION })
    expect(await readMpyFormat(microbit.repl)).toMatchObject({ version: 5, micropython: [1, 18, 0] })
    const unknown = await createRig({ mpy: 11014, micropythonVersion: null })
    expect(await readMpyFormat(unknown.repl)).toMatchObject({ version: 6, archName: 'xtensawin', micropython: null })
  })
})
