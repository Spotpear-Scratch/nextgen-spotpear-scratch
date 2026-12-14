import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import {
  loadBundledIndex,
  loadBundledParts,
  parseYaml,
  partFromSource,
  validateArt,
  validateCatalogueIndex,
  validateDiagram,
} from '../src/index'

const file = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const errors = (result) => (result.ok ? [] : result.errors.map((e) => `${e.path}: ${e.message}`))

const INDEX = `
catalogue: 1
id: acme-parts
name: Acme parts
categories: { robots: Robots }
groups:
  - { id: kit, name: Robot kit, parts: [acme-motor] }
parts:
  - { id: acme-motor, path: parts/acme-motor/part.yaml }
`

describe('index.yaml', () => {
  test('a catalogue lists its parts, groups and its own categories', () => {
    const result = validateCatalogueIndex(parseYaml(INDEX, 'index.yaml'))
    expect(errors(result)).toEqual([])
    expect(result.value).toEqual({
      catalogue: 1,
      id: 'acme-parts',
      name: 'Acme parts',
      categories: { robots: 'Robots' },
      groups: [{ id: 'kit', name: 'Robot kit', parts: ['acme-motor'] }],
      parts: [{ id: 'acme-motor', path: 'parts/acme-motor/part.yaml' }],
    })
  })
  test('a part path stays below the index', () => {
    for (const path of [
      '/etc/part.yaml',
      '../other/part.yaml',
      'a/../../b.yaml',
      'https://x.test/p.yaml',
      'p.json',
    ]) {
      const result = validateCatalogueIndex({ catalogue: 1, id: 'a', name: 'A', parts: [{ id: 'p', path }] })
      expect(errors(result)).toEqual(['index.parts[0].path: expected a path below the index ending in .yaml'])
    }
  })
  test('unknown keys, another version and duplicate parts are refused', () => {
    const result = validateCatalogueIndex({
      catalogue: 2,
      id: 'a',
      name: 'A',
      rules: {},
      parts: [
        { id: 'p', path: 'p.yaml' },
        { id: 'p', path: 'q.yaml' },
      ],
    })
    expect(errors(result)).toEqual([
      'index.rules: unknown property (allowed: catalogue, id, name, description, categories, groups, parts)',
      'index.catalogue: unsupported version (expected 1)',
      'index.parts[1].id: duplicate part "p"',
    ])
  })
  test('the bundled parts are a catalogue with groups of bundled parts', () => {
    const index = loadBundledIndex()
    const parts = loadBundledParts()
    expect(index.id).toBe('spotpear')
    expect(index.parts.map((p) => p.id).sort()).toEqual(
      Object.values(parts)
        .filter((p) => p.kind !== 'board')
        .map((p) => p.id)
        .sort(),
    )
    expect(index.groups.map((g) => g.id)).toEqual(['starter', 'sensors', 'modules'])
  })
})

describe('parts from elsewhere', () => {
  const yaml = file('parts/servo/part.yaml').replace('id: servo', 'id: acme-motor')
  const art = file('parts/servo/art.svg')
  test('a part is read from the text of its files', () => {
    const part = partFromSource({ yaml, art }, 'acme-motor')
    expect(part.id).toBe('acme-motor')
    expect(part.artSvg).toBe(art)
    expect(Object.keys(part.pins)).toEqual(Object.keys(loadBundledParts().servo.pins))
  })
  test('a part that names a picture must bring it', () => {
    expect(() => partFromSource({ yaml }, 'acme-motor')).toThrow(/"art" names art.svg, which is not there/)
  })
  test('a catalogue cannot bring a board', () => {
    const board = file('boards/spotpear-c3-minitv-144/part.yaml')
    expect(() => partFromSource({ yaml: board, art }, 'x')).toThrow(/a board comes with the editor/)
  })
  test('an invalid part is refused with its problems', () => {
    expect(() => partFromSource({ yaml: 'part: 1\nid: x\n' }, 'x/part.yaml')).toThrow(/invalid x\/part.yaml/)
    expect(() => partFromSource({ yaml: 'a: &x 1\nb: *x\n' }, 'x/part.yaml')).toThrow(/not allowed/)
  })
  test('every bundled picture passes the check a downloaded one gets', () => {
    for (const part of Object.values(loadBundledParts())) {
      if (part.artSvg) expect([part.id, validateArt(part.artSvg)]).toEqual([part.id, null])
    }
  })
  test('a picture with script, links or references to elsewhere is refused', () => {
    const svg = (inner, attrs = '') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${inner}</svg>`
    expect(validateArt(svg('<circle r="2" fill="url(#g)"/>'))).toBe(null)
    expect(validateArt('<html></html>')).toMatch(/not an SVG/)
    expect(validateArt(svg('<script>alert(1)</script>'))).toMatch(/not allowed/)
    expect(validateArt(svg('<foreignObject><p/></foreignObject>'))).toMatch(/not allowed/)
    expect(validateArt(svg('<image href="https://x.test/a.png"/>'))).toMatch(/not allowed/)
    expect(validateArt(svg('<circle r="2"/>', 'onload="x()"'))).toMatch(/event handler/)
    expect(validateArt(svg('<circle r="2" fill="url(https://x.test/a.svg#g)"/>'))).toMatch(/outside itself/)
    expect(validateArt(svg(`<circle r="2"/>${' '.repeat(140 * 1024)}`))).toMatch(/larger than/)
  })
})

describe('definitions in a project', () => {
  const base = { version: 1, parts: [], wires: [] }
  test('the text of a part travels with the diagram', () => {
    const definitions = { 'acme-motor': { yaml: 'part: 1\n', art: '<svg/>', source: 'https://x.test/index.yaml' } }
    const result = validateDiagram({ ...base, definitions })
    expect(errors(result)).toEqual([])
    expect(result.value.definitions).toEqual(definitions)
    expect(validateDiagram(base).value).not.toHaveProperty('definitions')
  })
  test('a definition needs its text and a web address as source', () => {
    const result = validateDiagram({
      ...base,
      definitions: {
        a: { art: '<svg/>' },
        b: { yaml: 'x', source: 'file:///etc/passwd' },
        c: { yaml: 'x', more: 1 },
      },
    })
    expect(errors(result)).toEqual([
      'wiring.definitions.a.yaml: required',
      'wiring.definitions.b.source: expected a web address',
      'wiring.definitions.c.more: unknown property (allowed: yaml, art, source)',
    ])
  })
})
