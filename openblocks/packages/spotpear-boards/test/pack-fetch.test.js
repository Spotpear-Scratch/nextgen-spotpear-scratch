/**
 * Packs whose driver is fetched from its own repository at a pinned version (docs/design-driver-import.md):
 * `pack.fetch` validation, the bundled compatibility layer and the bundled `drv-*` packs.
 */
import fs from 'node:fs'
import path from 'node:path'
import Ajv2020 from 'ajv/dist/2020'
import { describe, expect, test } from 'vitest'
import {
  compatModules,
  fetchedModuleNames,
  loadBundledPacks,
  validatePack,
  COMPAT_MODULES,
  COMPAT_NEEDS,
} from '../src/index.ts'
import { BOARDS_DIR, clone, setAt } from './helpers.js'

const packSchema = new Ajv2020({ strict: false, allErrors: true }).compile(
  JSON.parse(fs.readFileSync(path.join(BOARDS_DIR, '../schema/pack.schema.json'), 'utf8')),
)

const SHA = 'a'.repeat(64)
const RAW = 'https://raw.githubusercontent.com/adafruit/Adafruit_CircuitPython_BME280/2.6.32/'
const fetchPack = () => ({
  packVersion: 2,
  id: 'drv-bme280',
  name: 'BME280',
  boards: ['spotpear-c3-minitv-144'],
  blocks: 'blocks.json',
  fetch: {
    module: 'adafruit_bme280',
    sources: [
      {
        name: 'Adafruit CircuitPython BME280',
        repo: 'https://github.com/adafruit/Adafruit_CircuitPython_BME280',
        version: '2.6.32',
        licence: 'MIT',
        files: [
          { url: `${RAW}adafruit_bme280/__init__.py`, sha256: SHA, as: 'adafruit_bme280/__init__.py' },
          { url: `${RAW}adafruit_bme280/basic.py`, sha256: 'b'.repeat(64), as: 'adafruit_bme280/basic.py' },
        ],
      },
    ],
    compat: ['spotpear_time', 'spotpear_parts', 'busio'],
  },
})

const errorsOf = (pack) => validatePack(pack).errors.map((e) => `${e.path}: ${e.message}`)

describe('pack.fetch', () => {
  test('a pinned fetch list is valid without a driver of its own', () => {
    expect(errorsOf(fetchPack())).toEqual([])
    expect(packSchema(fetchPack()), JSON.stringify(packSchema.errors)).toBe(true)
  })

  test('a single-file module and a commit as the version', () => {
    const pack = fetchPack()
    const commit = '0fe96b4d29c5efcc6044a6b0d6aa1fc530b7ce9a'
    pack.fetch = {
      module: 'ssd1306',
      sources: [
        {
          name: 'micropython-lib',
          repo: 'https://github.com/micropython/micropython-lib',
          version: commit,
          licence: 'MIT',
          files: [
            {
              url: `https://raw.githubusercontent.com/micropython/micropython-lib/${commit}/micropython/drivers/display/ssd1306/ssd1306.py`,
              sha256: SHA,
              as: 'ssd1306.py',
            },
          ],
        },
      ],
    }
    expect(errorsOf(pack)).toEqual([])
  })

  test.each([
    ['fetch.module', 'adafruit-bme280', 'expected a Python module name'],
    ['fetch.module', 'adafruit_bmp280', 'no file of fetch is the module'],
    ['fetch.sources[0].version', 'main', 'the version in the URL'],
    ['fetch.sources[0].licence', '', 'must not be empty'],
    ['fetch.sources[0].files[0].sha256', 'abc', 'sha256'],
    ['fetch.sources[0].files[0].url', `http://example.com/a.py`, 'https'],
    ['fetch.sources[0].files[0].as', '../boot.py', 'path'],
    ['fetch.sources[0].files[1].as', 'adafruit_bme280/__init__.py', 'twice'],
    ['fetch.compat', ['busio', 'os'], 'unknown compatibility module'],
    ['fetch.compat', ['spotpear_parts', 'busio'], 'spotpear_parts needs spotpear_time'],
  ])('%s = %j is refused', (path, value, message) => {
    const errors = errorsOf(setAt(clone(fetchPack()), path, value))
    expect(errors.join('\n')).toContain(message)
  })

  test('a GitHub raw URL at a branch is refused even with a matching version', () => {
    const pack = fetchPack()
    pack.fetch.sources[0].version = 'main'
    for (const file of pack.fetch.sources[0].files) file.url = file.url.replace('/2.6.32/', '/main/')
    expect(errorsOf(pack).join('\n')).toContain('a tag or a commit')
  })

  test('needs packVersion 2', () => {
    expect(errorsOf({ ...fetchPack(), packVersion: 1 }).join('\n')).toContain('needs packVersion 2')
  })

  test('the top-level module names of a fetch list', () => {
    expect(fetchedModuleNames(fetchPack())).toEqual(['adafruit_bme280'])
    expect(fetchedModuleNames({ ...fetchPack(), fetch: undefined })).toEqual([])
  })
})

describe('the compatibility layer', () => {
  test('every module is bundled with an SPDX MIT line', () => {
    const modules = compatModules()
    expect(Object.keys(modules).sort()).toEqual([...COMPAT_MODULES].sort())
    for (const text of Object.values(modules)) expect(text).toMatch(/^# SPDX-License-Identifier: MIT$/m)
  })

  test('COMPAT_NEEDS names every compatibility module another one imports', () => {
    for (const [name, text] of Object.entries(compatModules())) {
      const imported = [...text.matchAll(/^\s*import (\w+)/gm)].map((m) => m[1])
      const needs = imported.filter((m) => m !== name && COMPAT_MODULES.includes(m)).sort()
      expect([...(COMPAT_NEEDS[name] ?? [])].sort(), name).toEqual(needs)
    }
  })
})

describe('bundled fetch packs', () => {
  const packs = loadBundledPacks().filter((pack) => pack.pack.fetch)
  test('match the schema', () => {
    for (const pack of packs) expect(packSchema(pack.pack), JSON.stringify(packSchema.errors)).toBe(true)
  })

  test('carry no third-party driver source', () => {
    for (const pack of packs) {
      const fetched = fetchedModuleNames(pack.pack)
      if (pack.driver) for (const name of fetched) expect(pack.pack.driver).not.toBe(`${name}.py`)
    }
  })
})
