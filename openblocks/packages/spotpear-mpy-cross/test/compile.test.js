import { describe, expect, test } from 'vitest'
import { MPY_VERSIONS, MpyCrossError, compile, preload } from '../src/index.ts'

// Header byte 2: feature flags in bits 0-1, native architecture in bits 2-7 (MP_NATIVE_ARCH_*).
const ARCH_ARMV7EM = 6
const ARCH_XTENSAWIN = 10
const ARCH_RV32IMC = 11

describe('compile', () => {
  test('writes .mpy version 5 for MicroPython 1.18 and 6 for 1.24 and 1.29', async () => {
    for (const micropython of ['1.18', '1.24', '1.29']) {
      const { mpy, stderr } = await compile('print("hello")\n', { micropython })
      expect(mpy[0]).toBe('M'.charCodeAt(0))
      expect(mpy[1]).toBe(MPY_VERSIONS[micropython])
      expect(stderr).toBe('')
    }
  })

  test('puts the native architecture in the header of native code', async () => {
    const source = '@micropython.viper\ndef f(x: int) -> int:\n    return x + 1\n'
    const arch = async (micropython, march) => (await compile(source, { micropython, march })).mpy[2] >> 2
    expect(await arch('1.18', 'armv7em')).toBe(ARCH_ARMV7EM)
    expect(await arch('1.24', 'rv32imc')).toBe(ARCH_RV32IMC)
    expect(await arch('1.24', 'xtensawin')).toBe(ARCH_XTENSAWIN)
    expect(await arch('1.29', 'rv32imc')).toBe(ARCH_RV32IMC)
    expect(await arch('1.29', 'xtensawin')).toBe(ARCH_XTENSAWIN)
  })

  test('takes text and UTF-8 bytes alike', async () => {
    const source = 's = "斯波特梨 é"\n'
    const fromText = await compile(source, { micropython: '1.24' })
    const fromBytes = await compile(new TextEncoder().encode(source), { micropython: '1.24' })
    expect(fromBytes.mpy).toEqual(fromText.mpy)
  })

  test('stores the file name', async () => {
    const { mpy } = await compile('x = 1\n', { micropython: '1.24', file: 'lib/pybit.py' })
    expect(new TextDecoder().decode(mpy)).toContain('lib/pybit.py')
  })

  test('compiles in parallel, both versions', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => compile(`x = ${i}\n`, { micropython: i % 2 ? '1.18' : '1.24' })),
    )
    results.forEach(({ mpy }, i) => expect(mpy[1]).toBe(i % 2 ? 5 : 6))
  })

  test('has heap enough for a large source', async () => {
    const lines = Array.from({ length: 5000 }, (_, i) => `def f${i}(a, b=${i}):\n    return [a, b, "s${i}"]\n`)
    const { mpy } = await compile(lines.join(''), { micropython: '1.18' })
    expect(mpy.length).toBeGreaterThan(25000)
  })

  test('preload loads a version without compiling', async () => {
    await expect(preload('1.24')).resolves.toBeUndefined()
  })
})

describe('errors', () => {
  test('a syntax error has its kind and line', async () => {
    const error = await compile('x = 1\ny = (\n', { micropython: '1.18' }).catch((e) => e)
    expect(error).toBeInstanceOf(MpyCrossError)
    expect(error.kind).toBe('SyntaxError')
    expect(error.line).toBe(3)
    expect(error.message).toBe('SyntaxError on line 3: invalid syntax')
  })

  test('a viper type error has the line in the function', async () => {
    const source = 'import micropython\n\n@micropython.viper\ndef f(x):\n    return x + 1\n'
    const error = await compile(source, { micropython: '1.24', march: 'xtensawin' }).catch((e) => e)
    expect(error.kind).toBe('ViperTypeError')
    expect(error.line).toBe(4)
  })

  test('native code needs a march, also in 1.18 (whose native mpy-cross defaults to its host)', async () => {
    const source = '@micropython.native\ndef f():\n    pass\n'
    for (const micropython of ['1.18', '1.24', '1.29']) {
      const error = await compile(source, { micropython }).catch((e) => e)
      expect(error).toBeInstanceOf(MpyCrossError)
      expect(error.message).toBe('SyntaxError on line 1: invalid arch')
    }
  })

  test('options are checked before mpy-cross runs', async () => {
    await expect(compile('', { micropython: '1.18', march: 'rv32imc' })).rejects.toThrow(
      'MicroPython 1.18 has no native emitter for rv32imc',
    )
    await expect(compile('', { micropython: '1.24', emit: 'viper' })).rejects.toThrow("emit 'viper' needs a march")
    await expect(compile('', { micropython: '1.20' })).rejects.toThrow('unknown MicroPython version 1.20')
  })
})
