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
  LISTING_ROUTE_KINDS,
  LISTING_SOURCE_KINDS,
  LISTING_STATUSES,
  loadBundledParts,
  loadPartsListing,
  validatePartsListing,
} from '../src/index'
import { clone } from './helpers'

const here = (path) => new URL(`../${path}`, import.meta.url)
const LISTING = JSON.parse(readFileSync(here('parts/listing.json'), 'utf8'))
const PINS_FIXTURE = JSON.parse(readFileSync(here('test/fixtures/parts-listing-pins.json'), 'utf8'))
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

  test('gives every entry its routes, each to a source of the kind that route takes', () => {
    const takes = { part: 'spotpear', makecode: 'makecode' }
    for (const entry of LISTING.entries) {
      expect(Array.isArray(entry.routes), entry.id).toBe(true)
      for (const route of entry.routes) {
        expect(entry.sources[route.source].kind, entry.id).toBe(takes[route.kind])
        for (const t of route.targets) expect(entry.boards[t], `${entry.id} ${t}`).not.toBe('no')
      }
    }
    // An entry whose status is driver may still be imported as a MakeCode extension today.
    const hcsr04 = LISTING.entries.find((e) => e.id === 'hcsr04')
    expect(hcsr04.status).toBe('driver')
    expect(hcsr04.routes.some((r) => r.kind === 'makecode')).toBe(true)
    // A bundled part whose pack fetches its driver is ready, and keeps its MakeCode routes after its own.
    const ssd1306 = LISTING.entries.find((e) => e.id === 'ssd1306')
    expect(ssd1306.status).toBe('ready')
    expect(ssd1306.part).toBe('ssd1306')
    expect(ssd1306.routes[0].kind).toBe('part')
    expect(ssd1306.routes.some((r) => r.kind === 'makecode')).toBe(true)
    expect(ssd1306.reason).toMatch(
      /fetched from https:\/\/github\.com\/micropython\/micropython-lib at [0-9a-f]{7} \(MIT\)/,
    )
  })

  test('lists the parts no source covers as unsupported or pins, with a reason', () => {
    const unsourced = LISTING.entries.filter((e) => e.sources.length === 0)
    expect(unsourced.map((e) => e.id)).toEqual(expect.arrayContaining(['max30102', 'paj7620']))
    for (const entry of unsourced) {
      expect(['unsupported', 'pins'], entry.id).toContain(entry.status)
      expect(entry.reason, entry.id).toBeTruthy()
      expect(entry.routes, entry.id).toEqual([])
      expect(entry.descriptionFrom, entry.id).toEqual({ field: 'ours' })
    }
  })

  test('marks the bundled parts the pin blocks drive, the fourteen pin-level parts among them', () => {
    const byId = Object.fromEntries(LISTING.entries.map((e) => [e.id, e]))
    const pinLevel = [
      'relay',
      'pir-motion-sensor',
      'flame-sensor',
      'mq-gas-sensor',
      'raindrop-sensor',
      'ttp223-touch',
      'tcrt5000',
      'sound-sensor',
      'photoresistor',
      'tilt-switch',
      'water-level-sensor',
      'lm35-tmp36',
      'hc-05-bluetooth',
      'joystick-module',
    ]
    for (const id of pinLevel)
      expect([byId[id].status, byId[id].part, byId[id].pinLevel], id).toEqual(['ready', id, true])
    const parts = loadBundledParts()
    for (const entry of LISTING.entries.filter((e) => e.pinLevel && e.status === 'ready')) {
      expect(parts[entry.part].pack, entry.id).toBeUndefined()
    }
    // The micro:bit has no UART pins in the editor.
    expect(byId['hc-05-bluetooth'].boards['bbc-microbit']).toBe('no')
  })

  test('loads on demand', async () => {
    const listing = await loadPartsListing()
    expect(listing.entries.length).toBe(LISTING.entries.length)
  })
})

describe('the pins status and the pinLevel flag', () => {
  test('sit second in the order of statuses, after ready', () => {
    expect([...LISTING_STATUSES]).toEqual(['ready', 'pins', 'driver', 'makecode', 'unsupported'])
  })

  test('a fixture with pins entries (with and without sources) and a ready entry that uses the pin blocks passes', () => {
    expect(problems(PINS_FIXTURE)).toEqual({ validator: [], schema: [] })
    expect(PINS_FIXTURE.entries.map((e) => [e.status, e.pinLevel])).toEqual([
      ['pins', true],
      ['pins', true],
      ['ready', true],
    ])
  })

  const BOTH = { validator: true, schema: true }
  const PINS_CHANGES = {
    'a pins entry without a reason': [(d) => delete d.entries[0].reason, BOTH],
    'a pins entry with an empty reason': [(d) => (d.entries[0].reason = ''), BOTH],
    'a pins entry without pinLevel': [(d) => delete d.entries[0].pinLevel, BOTH],
    'a pins entry that names a part': [
      (d) => (d.entries[0].part = 'reed-switch'),
      { validator: true, schema: false },
    ],
    'pinLevel false': [(d) => (d.entries[2].pinLevel = false), BOTH],
    'pinLevel on a driver entry': [(d) => Object.assign(d.entries[1], { status: 'driver' }), BOTH],
    'pinLevel on an unsupported entry': [(d) => Object.assign(d.entries[0], { status: 'unsupported' }), BOTH],
  }
  for (const [what, [change, expected]] of Object.entries(PINS_CHANGES)) {
    test(`refuses ${what}`, () => {
      const doc = clone(PINS_FIXTURE)
      change(doc)
      const found = problems(doc)
      expect({ validator: found.validator.length > 0, schema: found.schema.length > 0 }).toEqual(expected)
    })
  }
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
    expect(SCHEMA.$defs.route.properties.kind.enum).toEqual([...LISTING_ROUTE_KINDS])
  })
})

describe('wrong listings', () => {
  // A small listing both accept, to break one way at a time.
  const GOOD = {
    listing: 1,
    generated: '2026-12-19',
    sources: {
      adafruit: { name: 'Adafruit CircuitPython bundle', version: '20261219' },
      makecode: { name: 'MakeCode extensions' },
      spotpear: { name: 'S' },
    },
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
          {
            kind: 'makecode',
            repo: 'acme/pxt-ts1234',
            licence: 'MIT',
            url: 'https://github.com/acme/pxt-ts1234',
            approved: true,
            import: { outcome: 'valid', blocks: 5, 'bbc-microbit': 'all', esp32: 'none' },
          },
        ],
        routes: [{ kind: 'makecode', source: 1, targets: ['bbc-microbit'] }],
      },
    ],
  }

  test('the small listing is accepted', () => {
    expect(problems(GOOD)).toEqual({ validator: [], schema: [] })
  })

  test('an unsupported entry no source covers is accepted, with its reason', () => {
    const doc = clone(GOOD)
    Object.assign(doc.entries[0], { status: 'unsupported', sources: [], routes: [] })
    doc.entries[0].descriptionFrom = { field: 'ours' }
    expect(problems(doc)).toEqual({ validator: [], schema: [] })
  })

  test('an entry without routes is accepted (the field is optional for readers)', () => {
    const doc = clone(GOOD)
    delete doc.entries[0].routes
    expect(problems(doc)).toEqual({ validator: [], schema: [] })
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
    'no sources and no reason': [
      (d) => {
        Object.assign(d.entries[0], { status: 'unsupported', sources: [], routes: [] })
        d.entries[0].descriptionFrom = { field: 'ours' }
        delete d.entries[0].reason
      },
      VALIDATOR_ONLY,
    ],
    'an unknown route kind': [(d) => (d.entries[0].routes[0].kind = 'magic'), BOTH],
    'an unknown target in a route': [(d) => (d.entries[0].routes[0].targets = ['arduino']), BOTH],
    'a route with no target': [(d) => (d.entries[0].routes[0].targets = []), BOTH],
    'a route to a source that is not there': [(d) => (d.entries[0].routes[0].source = 5), VALIDATOR_ONLY],
    'a route of the wrong kind for its source': [(d) => (d.entries[0].routes[0].source = 0), VALIDATOR_ONLY],
    'a route to an extension that did not import': [
      (d) => (d.entries[0].sources[1].import.outcome = 'not imported'),
      VALIDATOR_ONLY,
    ],
    'a route on a target answered no': [(d) => (d.entries[0].boards['bbc-microbit'] = 'no'), VALIDATOR_ONLY],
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
