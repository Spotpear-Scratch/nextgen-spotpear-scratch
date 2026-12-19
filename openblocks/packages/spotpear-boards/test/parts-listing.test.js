/**
 * The parts listing (`parts/listing.json`, written by tools/parts-survey) against its schema and
 * `validatePartsListing`: the bundled file passes both, every ready entry names a bundled part, and a set of wrong
 * documents fails.
 */
import { readFileSync } from 'node:fs'
import Ajv2020 from 'ajv/dist/2020'
import { describe, expect, test } from 'vitest'
import {
  ADAFRUIT_TIERS,
  DESCRIPTION_FIELDS,
  LISTING_BUSES,
  LISTING_CATEGORIES,
  LISTING_KINDS,
  LISTING_SOURCE_KINDS,
  LISTING_STATUSES,
  loadBundledParts,
  loadPartsListing,
  validatePartsListing,
} from '../src/index'
import { clone } from './helpers'

const here = (path) => new URL(`../${path}`, import.meta.url)
const LISTING = JSON.parse(readFileSync(here('parts/listing.json'), 'utf8'))
const SCHEMA = JSON.parse(readFileSync(here('schema/parts-listing.schema.json'), 'utf8'))
const check = new Ajv2020({ strict: true, allErrors: true }).compile(SCHEMA)

const problems = (doc) => {
  const result = validatePartsListing(doc)
  return {
    validator: result.ok ? [] : result.errors.map((e) => `${e.path}: ${e.message}`),
    schema: check(doc) ? [] : check.errors.map((e) => `${e.instancePath || '/'}: ${e.message}`),
  }
}

describe('the bundled listing', () => {
  test('passes the schema and the validator', () => {
    expect(problems(LISTING)).toEqual({ validator: [], schema: [] })
  })

  test('has unique ids, sorted', () => {
    const ids = LISTING.entries.map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toEqual([...ids].sort())
  })

  test('names a bundled part in every ready entry, and only there', () => {
    const parts = loadBundledParts()
    const ready = LISTING.entries.filter((e) => e.status === 'ready')
    expect(ready.length).toBeGreaterThan(0)
    for (const entry of ready) {
      expect(Object.hasOwn(parts, entry.part), entry.id).toBe(true)
      expect(entry.id).toBe(entry.part)
    }
    expect(LISTING.entries.filter((e) => e.status !== 'ready' && 'part' in e)).toEqual([])
  })

  test('declares every source kind its entries use', () => {
    const used = new Set(LISTING.entries.flatMap((e) => e.sources.map((s) => s.kind)))
    for (const kind of used) expect(Object.keys(LISTING.sources)).toContain(kind)
  })

  test('was generated on a date, without a time of day', () => {
    expect(LISTING.generated).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  test('says where every description came from', () => {
    for (const entry of LISTING.entries.filter((e) => e.description)) {
      const from = entry.descriptionFrom
      expect(from, entry.id).toBeDefined()
      if (from.field === 'ours') continue
      expect(entry.sources[from.source], entry.id).toBeDefined()
      expect(from.url, entry.id).toMatch(/^https:\/\/raw\.githubusercontent\.com\//)
    }
  })

  test('loads on demand', async () => {
    const listing = await loadPartsListing()
    expect(listing.entries.length).toBe(LISTING.entries.length)
  })
})

describe('the schema says what the code says', () => {
  const values = (ref) => SCHEMA.$defs[ref].enum
  test('categories, kinds, buses, statuses, source kinds, tiers and description fields', () => {
    const entry = SCHEMA.$defs.entry.properties
    expect(entry.category.enum).toEqual([...LISTING_CATEGORIES])
    expect(entry.kind.enum).toEqual([...LISTING_KINDS])
    expect(entry.bus.items.enum).toEqual([...LISTING_BUSES])
    expect(entry.status.enum).toEqual([...LISTING_STATUSES])
    expect(values('sourceKind')).toEqual([...LISTING_SOURCE_KINDS])
    expect(SCHEMA.$defs.adafruitSource.properties.tier.enum).toEqual([...ADAFRUIT_TIERS])
    expect(values('descriptionField')).toEqual([...DESCRIPTION_FIELDS])
  })
})

describe('wrong listings', () => {
  // A small listing both accept, to break one way at a time.
  const GOOD = {
    listing: 1,
    generated: '2026-12-19',
    sources: { adafruit: { name: 'Adafruit CircuitPython bundle', version: '20261219' }, spotpear: { name: 'S' } },
    entries: [
      {
        id: 'ts1234',
        name: 'TS1234',
        title: 'Temperature sensor',
        description: 'A temperature sensor.',
        descriptionFrom: {
          source: 0,
          field: 'pyproject.description',
          url: 'https://raw.githubusercontent.com/adafruit/Adafruit_CircuitPython_TS1234/1.0.0/pyproject.toml',
        },
        category: 'sensors',
        kind: 'chip',
        chips: ['TS1234'],
        bus: ['i2c'],
        i2cAddresses: ['0x48'],
        keywords: ['temperature'],
        status: 'driver',
        boards: { 'bbc-microbit': 'maybe', esp32: 'maybe' },
        reason: 'Needs the driver importer.',
        sources: [
          {
            kind: 'adafruit',
            module: 'adafruit_ts1234',
            licence: 'MIT',
            url: 'https://github.com/adafruit/Adafruit_CircuitPython_TS1234',
            tier: 'portable',
            needs: [],
            lines: 100,
          },
        ],
      },
    ],
  }

  test('the small listing is accepted', () => {
    expect(problems(GOOD)).toEqual({ validator: [], schema: [] })
  })

  const BOTH = { validator: true, schema: true }
  const VALIDATOR_ONLY = { validator: true, schema: false }
  const CHANGES = {
    'a time of day': [(d) => (d.generated = '2026-12-19T10:00:00Z'), BOTH],
    'another version': [(d) => (d.listing = 2), BOTH],
    'an unknown status': [(d) => (d.entries[0].status = 'great'), BOTH],
    'an unknown category': [(d) => (d.entries[0].category = 'gadgets'), BOTH],
    'a lower-case address': [(d) => (d.entries[0].i2cAddresses = ['0x4a']), BOTH],
    'an unknown property': [(d) => (d.entries[0].colour = 'red'), BOTH],
    'no sources': [(d) => (d.entries[0].sources = []), BOTH],
    'an unknown tier': [(d) => (d.entries[0].sources[0].tier = 'magic'), BOTH],
    'part without ready': [(d) => (d.entries[0].part = 'ts1234'), VALIDATOR_ONLY],
    'a duplicate id': [(d) => d.entries.push(clone(d.entries[0])), VALIDATOR_ONLY],
    'an undeclared source kind': [(d) => delete d.sources.adafruit, VALIDATOR_ONLY],
    'a description without its origin': [(d) => delete d.entries[0].descriptionFrom, VALIDATOR_ONLY],
    'an origin that is not a source': [(d) => (d.entries[0].descriptionFrom.source = 3), VALIDATOR_ONLY],
    'an unknown description field': [(d) => (d.entries[0].descriptionFrom.field = 'blog'), BOTH],
  }
  for (const [what, [change, expected]] of Object.entries(CHANGES)) {
    test(`refuses ${what}`, () => {
      const doc = clone(GOOD)
      change(doc)
      const found = problems(doc)
      expect({ validator: found.validator.length > 0, schema: found.schema.length > 0 }).toEqual(expected)
    })
  }
})
