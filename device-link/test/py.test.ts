import { describe, expect, test } from 'vitest'
import { base64ToBytes, bytesToBase64, parsePyArgs, pyBytes, pyStr, unescapePy } from '../src/index'

describe('Python literals', () => {
  test('pyBytes round-trips every byte value through parsePyArgs', () => {
    const all = new Uint8Array(256).map((_, i) => i)
    const literal = pyBytes(all)
    expect(literal.startsWith("b'")).toBe(true)
    expect(literal).not.toMatch(/[^\x20-\x7e]/)
    const [parsed] = parsePyArgs(literal)
    expect(parsed).toEqual(all)
  })

  test('pyStr escapes quotes, backslashes and controls and keeps UTF-8', () => {
    expect(pyStr("it's\\a\n\tz")).toBe("'it\\'s\\\\a\\n\\tz'")
    expect(pyStr('héllo/你好')).toBe("'héllo/你好'")
    expect(unescapePy("it\\'s\\\\a\\n\\tz\\x41")).toBe("it's\\a\n\tzA")
  })

  test('parsePyArgs handles several arguments', () => {
    expect(parsePyArgs("'a/b', 'c', 12")).toEqual(['a/b', 'c', 12])
    expect(parsePyArgs('')).toEqual([])
    expect(parsePyArgs("b'\\x00\\xff'")).toEqual([new Uint8Array([0, 255])])
  })

  test('base64 helpers round-trip', () => {
    for (const length of [0, 1, 2, 3, 4, 5, 100]) {
      const bytes = new Uint8Array(length).map((_, i) => (i * 37) & 0xff)
      const encoded = bytesToBase64(bytes)
      expect(encoded).toBe(Buffer.from(bytes).toString('base64'))
      expect(base64ToBytes(encoded)).toEqual(bytes)
    }
  })
})
