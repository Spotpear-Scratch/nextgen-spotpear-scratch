// The WebAssembly builds against the native mpy-cross of the same MicroPython version: every case in
// fixtures/cases.json, compiled by scripts/make-fixtures.mjs, must come out byte for byte the same,
// and a source that does not compile must give the same message.
import fs from 'node:fs'
import { describe, expect, test } from 'vitest'
import { MpyCrossError, compile } from '../src/index.ts'

const fixtures = new URL('fixtures/', import.meta.url)
const cases = JSON.parse(fs.readFileSync(new URL('cases.json', fixtures), 'utf8'))
const expected = (name, ext) => new URL(`expected/${name}.${ext}`, fixtures)

describe('byte-identical to the native mpy-cross', () => {
  test.each(cases.filter((c) => fs.existsSync(expected(c.name, 'mpy'))).map((c) => [c.name, c]))(
    '%s',
    async (_name, { name, src, options }) => {
      const source = fs.readFileSync(new URL(`src/${src}`, fixtures))
      const { mpy, stderr } = await compile(source, options)
      expect(stderr).toBe('')
      expect(Buffer.from(mpy).equals(fs.readFileSync(expected(name, 'mpy')))).toBe(true)
    },
  )
})

describe('same errors as the native mpy-cross', () => {
  test.each(cases.filter((c) => fs.existsSync(expected(c.name, 'err'))).map((c) => [c.name, c]))(
    '%s',
    async (_name, { name, src, options }) => {
      const source = fs.readFileSync(new URL(`src/${src}`, fixtures), 'utf8')
      const error = await compile(source, options).catch((e) => e)
      expect(error).toBeInstanceOf(MpyCrossError)
      expect(error.stderr).toBe(fs.readFileSync(expected(name, 'err'), 'utf8'))
    },
  )
})
