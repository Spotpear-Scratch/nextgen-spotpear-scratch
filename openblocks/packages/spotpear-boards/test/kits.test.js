/**
 * Kits (`kits/<id>/kit.yaml`, docs/design-kits.md): the validator against the JSON schema, what a kit names
 * against the catalogue, `kitUses` on a made-up car, and the bundled kits.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import Ajv2020 from 'ajv/dist/2020'
import { describe, expect, test } from 'vitest'
import {
  compareVariants,
  getBundledBoard,
  getBundledKit,
  KIT_VERSION,
  kitDiagram,
  kitReferenceProblems,
  kitUses,
  loadBundledKits,
  loadBundledPacks,
  loadBundledParts,
  localizeKit,
  parseYaml,
  validateDiagram,
  validateKit,
  validatePart,
} from '../src/index.ts'
import { clone } from './helpers.js'

const here = (path) => new URL(`../${path}`, import.meta.url)
const file = (path) => readFileSync(here(path), 'utf8')
const SCHEMA = JSON.parse(file('schema/kit.schema.json'))
const check = new Ajv2020({ strict: true, allErrors: true }).compile(SCHEMA)
const KIT_FILES = readdirSync(here('kits'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => `kits/${entry.name}/kit.yaml`)

const microbit = getBundledBoard('bbc-microbit').manifest
const LANGUAGES = ['de', 'es', 'ja', 'ko', 'zh-cn', 'zh-tw']

// A kit that says everything a kit can say.
const KIT = {
  kit: 1,
  id: 'test-car',
  name: 'Test car',
  description: 'A car.',
  vendor: 'Acme',
  icon: 'icon.svg',
  learnMoreUrl: 'https://example.com/car',
  board: { id: 'bbc-microbit', variants: ['v2', 'v1'], recommended: 'v2' },
  parts: [
    { id: 'car', part: 'test-car', name: 'Car', plug: { header: 'socket', into: 'edge' } },
    { id: 'led-1', part: 'led', name: 'LED', variants: ['red', 'green'], recommended: 'red' },
  ],
  packs: ['test-car', 'c3-header-gpio'],
  notes: { v1: 'Turn the display off.' },
  i18n: { de: { name: 'Testauto', description: 'Ein Auto.', notes: { v1: 'Schalte die Anzeige aus.' } } },
}

const problems = (doc) => {
  const result = validateKit(doc)
  return {
    validator: result.ok ? [] : result.errors.map((e) => `${e.path}: ${e.message}`),
    schema: check(doc) ? [] : check.errors.map((e) => `${e.instancePath || '/'}: ${e.message}`),
  }
}
const refusals = (changes) =>
  Object.fromEntries(
    Object.entries(changes).map(([what, change]) => {
      const doc = clone(KIT)
      change(doc)
      const found = problems(doc)
      return [what, { validator: found.validator.length > 0, schema: found.schema.length > 0 }]
    }),
  )
const everyOne = (changes, verdict) => Object.fromEntries(Object.keys(changes).map((what) => [what, verdict]))

describe('kit.yaml: the validator and the schema', () => {
  test('the schema is a draft 2020-12 schema that compiles in strict mode', () => {
    expect(SCHEMA.$schema).toBe('https://json-schema.org/draft/2020-12/schema')
    expect(SCHEMA.properties.kit.const).toBe(KIT_VERSION)
  })

  test('both accept every bundled kit, a full kit and the smallest one', () => {
    expect(KIT_FILES).toContain('kits/microbit-pybit/kit.yaml')
    for (const path of KIT_FILES)
      expect([path, problems(parseYaml(file(path), path))]).toEqual([path, { validator: [], schema: [] }])
    expect(problems(KIT)).toEqual({ validator: [], schema: [] })
    expect(problems({ kit: 1, id: 'a', name: 'A', board: { id: 'b' } })).toEqual({ validator: [], schema: [] })
  })

  test('the validator returns the kit as written', () => {
    expect(validateKit(KIT).value).toEqual(KIT)
  })

  test('both refuse what is wrong in one place', () => {
    const changes = {
      'another version': (d) => (d.kit = 2),
      'no id': (d) => delete d.id,
      'an id in capitals': (d) => (d.id = 'Car'),
      'no name': (d) => delete d.name,
      'an empty name': (d) => (d.name = ''),
      'an unknown property': (d) => (d.colour = 'red'),
      'an icon that is no SVG file': (d) => (d.icon = 'icon.png'),
      'a link that is no web address': (d) => (d.learnMoreUrl = 'github.com/x'),
      'no board': (d) => delete d.board,
      'a board without an id': (d) => delete d.board.id,
      'an unknown property of the board': (d) => (d.board.version = 'v2'),
      'no versions in the list': (d) => (d.board.variants = []),
      'a version listed twice': (d) => (d.board.variants = ['v2', 'v2']),
      'parts as an object': (d) => (d.parts = { car: d.parts[0] }),
      'a part without its part id': (d) => delete d.parts[0].part,
      'a part without a name': (d) => delete d.parts[0].name,
      'an instance id with a space': (d) => (d.parts[0].id = 'my car'),
      'an unknown property of a part': (d) => (d.parts[0].x = 3),
      'a plug without the board header': (d) => delete d.parts[0].plug.into,
      'an unknown property of a plug': (d) => (d.parts[0].plug.pins = 21),
      'a pack listed twice': (d) => d.packs.push('test-car'),
      'a pack id in capitals': (d) => (d.packs = ['Car']),
      'a note that is no text': (d) => (d.notes.v1 = 1),
      'an empty note': (d) => (d.notes.v1 = ''),
      'a locale in capitals': (d) => (d.i18n.DE = d.i18n.de),
      'an unknown property of a language': (d) => (d.i18n.de.vendor = 'Acme'),
    }
    expect(refusals(changes)).toEqual(everyOne(changes, { validator: true, schema: true }))
  })

  test('only the validator checks what holds between two places of the file', () => {
    const changes = {
      'a recommended version that is not listed': (d) => (d.board.recommended = 'v3'),
      'a recommended version without a list': (d) => delete d.board.variants,
      'a note on a version the kit does not list': (d) => (d.notes.v3 = 'No.'),
      'a translated note the English has not': (d) => (d.i18n.de.notes.v2 = 'Nein.'),
      'two parts with one instance id': (d) => (d.parts[1].id = 'car'),
      "a part named as the board's instance": (d) => (d.parts[0].id = 'board'),
    }
    expect(refusals(changes)).toEqual(everyOne(changes, { validator: true, schema: false }))
  })

  test('the same property names at every level', () => {
    const allowedAt = (doc, at) => {
      const error = validateKit(doc).errors.find((e) => e.path === `${at}.zzz`)
      return error.message
        .replace(/^unknown property \(allowed: |\)$/g, '')
        .split(', ')
        .sort()
    }
    const described = (schema) => Object.keys(schema.properties).sort()
    const zzz = { zzz: 1 }
    const p = SCHEMA.properties
    expect(described(SCHEMA)).toEqual(allowedAt(zzz, 'kit'))
    expect(described(p.board)).toEqual(allowedAt({ board: zzz }, 'kit.board'))
    expect(described(p.parts.items)).toEqual(allowedAt({ parts: [zzz] }, 'kit.parts[0]'))
    expect(described(p.parts.items.properties.plug)).toEqual(
      allowedAt({ parts: [{ plug: zzz }] }, 'kit.parts[0].plug'),
    )
    expect(described(p.i18n.additionalProperties)).toEqual(allowedAt({ i18n: { de: zzz } }, 'kit.i18n.de'))
  })
})

// A car the micro:bit plugs into: its socket takes the micro:bit's edge pad for pad, so S9 is P9.
const CAR = validatePart(
  parseYaml(
    `
part: 1
id: test-car
name: Test car
kind: module
headers:
  - { id: socket, side: top, pins: [S3, S0, S4, S5, S6, S7, S1, S8, S9, S10] }
pins:
  S3: { type: passive }
  S0: { type: passive, note: Buzzer }
  S4: { type: passive }
  S5: { type: passive }
  S6: { type: passive }
  S7: { type: passive }
  S1: { type: passive }
  S8: { type: passive, note: NeoPixels }
  S9: { type: passive, note: IR receiver }
  S10: { type: passive }
`,
    'part.yaml',
  ),
).value
const PACK = {
  pack: { id: 'test-car' },
  blocks: {
    categories: [
      {
        id: 'car',
        name: 'Car',
        color1: '#000000',
        color2: '#000000',
        color3: '#000000',
        blocks: [
          { opcode: 'loud', blockType: 'reporter', text: 'loudness', python: { code: 'microphone.sound_level()' } },
          '---',
          { opcode: 'vol', blockType: 'command', text: 'volume [V]', python: { code: 'set_volume(${V})' } },
        ],
      },
    ],
  },
  driver: 'from microbit import pin9\n\ndef ir():\n    return pin9.read_digital()\n',
}
const OTHER_PACK = { ...PACK, pack: { id: 'other' }, driver: 'speaker.off()\n' }

describe('kitUses: what the kit uses of its board', () => {
  const parts = { ...loadBundledParts(), 'test-car': CAR }
  const uses = kitUses(KIT, parts, [PACK, OTHER_PACK], microbit)

  test("the plugged part's pins with a note, at the board pins they reach", () => {
    expect(uses.pins).toEqual([
      { pin: 'P0', what: 'Buzzer' },
      { pin: 'P8', what: 'NeoPixels' },
      { pin: 'P9', what: 'IR receiver' },
    ])
  })
  test("what the kit's packs call of what a version lacks; packs the kit does not load are not read", () => {
    expect(uses.calls).toEqual(['microphone', 'microbit.set_volume'])
  })
  test("the kit's notes", () => {
    expect(uses.notes).toEqual(KIT.notes)
  })
  test('a part that is not plugged, or not in the catalogue, uses no pins', () => {
    const loose = clone(KIT)
    delete loose.parts[0].plug
    expect(kitUses(loose, parts, [], microbit).pins).toEqual([])
    expect(kitUses(KIT, loadBundledParts(), [], microbit)).toEqual({ pins: [], calls: [], notes: KIT.notes })
  })
  test('fed to compareVariants', () => {
    const { rows, same } = compareVariants(microbit, uses, { variants: KIT.board.variants })
    expect(rows.find((row) => row.kind === 'pin')).toMatchObject({ id: 'P9', cells: { v1: { status: 'warn' } } })
    expect(rows.find((row) => row.kind === 'feature').cells.v1.status).toBe('missing')
    expect(same.map((use) => use.pin)).toEqual(['P0', 'P8'])
  })
})

describe('kitReferenceProblems: what a kit names is in the catalogue', () => {
  const catalogue = {
    manifest: microbit,
    parts: { ...loadBundledParts(), 'test-car': CAR },
    packs: ['test-car', 'c3-header-gpio'],
  }
  test('everything is there', () => {
    const kit = clone(KIT)
    kit.parts.pop()
    expect(kitReferenceProblems(kit, catalogue)).toEqual([])
  })
  test('what is not', () => {
    const kit = clone(KIT)
    kit.board.variants.push('v3')
    kit.parts[0].plug = { header: 'edge', into: 'socket' }
    kit.packs.push('nope')
    expect(kitReferenceProblems(kit, catalogue)).toEqual([
      { path: 'kit.board.variants[2]', message: 'the board has no version "v3"' },
      { path: 'kit.parts[0].plug.header', message: 'the part has no header "edge"' },
      { path: 'kit.parts[0].plug.into', message: 'the board has no header "socket"' },
      { path: 'kit.parts[1].variants[0]', message: 'the part has no version "red"' },
      { path: 'kit.parts[1].variants[1]', message: 'the part has no version "green"' },
      { path: 'kit.packs[2]', message: 'no pack "nope"' },
    ])
    expect(
      kitReferenceProblems({ ...KIT, parts: [{ id: 'x', part: 'nope', name: 'X' }], packs: [] }, catalogue),
    ).toEqual([{ path: 'kit.parts[0].part', message: 'no part "nope"' }])
    expect(kitReferenceProblems(KIT, { ...catalogue, manifest: null })[0]).toEqual({
      path: 'kit.board.id',
      message: 'no board "bbc-microbit"',
    })
  })
})

describe('localizeKit', () => {
  test("a language's texts, its base language's, or the English", () => {
    expect(localizeKit(KIT, 'de-AT')).toMatchObject({
      name: 'Testauto',
      description: 'Ein Auto.',
      notes: { v1: 'Schalte die Anzeige aus.' },
    })
    expect(localizeKit(KIT, 'ja')).toBe(KIT)
  })
})

describe('the bundled kits', () => {
  test('one per folder, with its icon', () => {
    expect(loadBundledKits().map((kit) => kit.id)).toEqual(KIT_FILES.map((path) => path.split('/')[1]).sort())
    for (const { id, icon } of loadBundledKits()) {
      expect([id, file(`kits/${id}/kit.yaml`).split('\n')[0]]).toEqual([
        id,
        '# yaml-language-server: $schema=../../schema/kit.schema.json',
      ])
      // drawn on the canvas of the boards' icons, small
      expect(icon).toMatch(/<svg [^>]*width="300" height="186" viewBox="0 0 300 186"/)
      expect(icon.length).toBeLessThan(2048)
    }
  })

  const { kit } = getBundledKit('microbit-pybit')
  test('the micro:bit Pybit robot car', () => {
    expect(kit).toMatchObject({
      name: 'micro:bit Pybit robot car',
      vendor: 'Siyeenove',
      learnMoreUrl: 'https://github.com/siyeenove/M1C0001',
      board: { id: 'bbc-microbit', variants: ['v2', 'v1'], recommended: 'v2' },
      parts: [{ id: 'pybit', part: 'siyeenove-pybit', name: 'Pybit', plug: { header: 'socket', into: 'edge' } }],
      packs: ['pybit'],
    })
    expect(Object.keys(kit.notes)).toEqual(['v1'])
  })
  test('in every language of the editor', () => {
    expect(Object.keys(kit.i18n).sort()).toEqual(LANGUAGES)
    for (const language of LANGUAGES) {
      const texts = kit.i18n[language]
      expect([language, Object.keys(texts)]).toEqual([language, ['name', 'description', 'notes']])
      expect(Object.keys(texts.notes)).toEqual(Object.keys(kit.notes))
    }
  })

  // The Pybit's part (parts/siyeenove-pybit) and pack (packs/pybit) are written beside this kit. Until both are
  // there, only what they would answer may be missing; once they are, everything the kit names must be found
  // and the kit must use P9 for its IR receiver.
  const pybitReady = existsSync(here('parts/siyeenove-pybit/part.yaml')) && existsSync(here('packs/pybit/pack.json'))
  const bundledCatalogue = () => ({
    manifest: microbit,
    parts: loadBundledParts(),
    packs: loadBundledPacks().map((pack) => pack.id),
  })
  test('what it names is bundled, but for the Pybit part and pack while they are not', () => {
    const found = kitReferenceProblems(kit, bundledCatalogue()).map((p) => p.path)
    if (pybitReady) expect(found).toEqual([])
    else expect(found.every((path) => path === 'kit.parts[0].part' || path === 'kit.packs[0]')).toBe(true)
  })
  test.runIf(pybitReady)('with the Pybit: P9 is the IR receiver, a warning on V1 only', () => {
    const uses = kitUses(kit, loadBundledParts(), loadBundledPacks(), microbit)
    expect(uses.pins).toContainEqual({ pin: 'P9', what: expect.stringMatching(/IR/) })
    const { rows } = compareVariants(microbit, uses, { variants: kit.board.variants })
    expect(rows.find((row) => row.id === 'P9').cells).toMatchObject({ v2: { status: 'ok' }, v1: { status: 'warn' } })
  })
})

describe('kitDiagram', () => {
  const kit = () => getBundledKit('microbit-pybit').kit
  const parts = () => loadBundledParts()

  test('lays the board and the Pybit out, the board plugged into the socket', () => {
    const diagram = kitDiagram(kit(), parts())
    expect(diagram.parts.map((p) => [p.id, p.part])).toEqual([
      ['board', 'bbc-microbit'],
      ['pybit', 'siyeenove-pybit'],
    ])
    expect(diagram.plugs).toEqual([{ part: 'board', header: 'edge', into: { part: 'pybit', header: 'socket' } }])
    expect(diagram.wires).toEqual([])
    expect(validateDiagram(diagram).ok).toBe(true)
    const [board, pybit] = diagram.parts
    // placePlugged moved the board onto the socket: it no longer sits where the car does
    expect([board.x, board.y]).not.toEqual([pybit.x, pybit.y])
  })

  test('keeps what the diagram has and is idempotent', () => {
    const start = {
      version: 1,
      parts: [
        { id: 'board', part: 'bbc-microbit', name: 'BBC micro:bit', x: 4, y: 3 },
        { id: 'led-1', part: 'led', name: 'LED 1', x: 40, y: 3 },
      ],
      wires: [{ id: 'w1', from: 'board:P0', to: 'led-1:A', color: '#f5b700' }],
    }
    const once = kitDiagram(kit(), parts(), start)
    expect(once.parts.map((p) => p.id)).toEqual(['board', 'led-1', 'pybit'])
    expect(once.wires).toEqual(start.wires)
    const twice = kitDiagram(kit(), parts(), once)
    expect(twice.parts).toEqual(once.parts)
    expect(twice.plugs).toEqual(once.plugs)
  })

  test('null without the board in the catalogue', () => {
    expect(kitDiagram(kit(), {})).toBe(null)
  })
})
