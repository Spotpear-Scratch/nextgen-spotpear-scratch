/**
 * The bundled block packs (packs/c3-header-*, packs/drv-*, example-led-strip) on the C3: every pack's blocks get a
 * generator handler, a fixture program per pack (test/fixtures/packs/<id>.xml, built from the palette defaults of
 * every block of the pack) produces the checked-in Python (<id>.expected.py) byte for byte, and the driver module
 * each block imports is the pack's: its own driver.py, or the module it fetches (`fetch.module`), which it may
 * reach through our compatibility layer (`fetch.compat`). Set WRITE_PACK_FIXTURES=1 to (re)write the fixtures, then review the diff by eye.
 *
 * The `require_api("<major.minor>")` line (docs section 1) is covered here too: the C3's api.json has
 * `require_api`, so the GUI asks for it; a board API without it gets nothing.
 */
import fs from 'node:fs'
import path from 'node:path'
import { getBundledBoard, loadBundledPacks, packAppliesToBoard, toDeviceInfo } from '@spotpear/boards'
import { describe, expect, test } from 'vitest'
import { bundledSpotpearC3, createPythonGenerator, defineBoardBlocks, requireApiVersion } from '../src/index.ts'
import { convertDeviceInfo, defineDeviceBlocks } from './define-device-blocks.js'
import { generate, HERE, setupBlocks, xml } from './helpers.js'

const c3 = getBundledBoard('spotpear-c3-minitv-144')
const DEVICE = c3.manifest.deviceId
const FIXTURES = path.join(HERE, 'fixtures', 'packs')
const packs = loadBundledPacks().filter((pack) => packAppliesToBoard(pack.pack, c3.id))

let defined = false
/**
 * Define every pack's blocks on scratch-blocks (once) and return the per-pack device categories.
 * @returns {Map<string, Array<object>>} pack id -> converted categories (with each block's default XML)
 */
const definePacks = () => {
  const SB = setupBlocks()
  const categories = new Map()
  for (const pack of packs) {
    const converted = convertDeviceInfo(toDeviceInfo(c3.manifest, pack.blocks), DEVICE)
    if (!defined) defineDeviceBlocks(SB, converted)
    categories.set(pack.id, converted)
  }
  defined = true
  return categories
}

const packGenerator = () => {
  const generator = createPythonGenerator({ boards: [bundledSpotpearC3()] })
  for (const pack of packs)
    defineBoardBlocks(generator, pack.blocks, { deviceId: DEVICE, python: c3.manifest.python })
  return generator
}

/**
 * A program that uses every block of a pack once with its palette defaults: commands chained under the begin
 * hat, reporters and booleans printed.
 * @param {Array<object>} categories - the pack's converted categories
 * @returns {string} workspace XML
 */
const programOf = (categories) => {
  const pin = (blockXml) =>
    blockXml.replace(
      /<shadow type="colour_picker"><\/shadow>/g,
      '<shadow type="colour_picker"><field name="COLOUR">#ff8800</field></shadow>',
    )
  const printOf = (valueXml) =>
    `<block type="${DEVICE}_console_consolePrint"><value name="TEXT"><shadow type="text"><field name="TEXT"></field></shadow>${valueXml}</value></block>`
  const items = []
  for (const category of categories) {
    for (const entry of category.blocks) {
      if (entry === '---') continue
      const blockXml = pin(entry.xml)
      items.push(entry.json.previousStatement === null ? blockXml : printOf(blockXml))
    }
  }
  const chain = (blocks) => {
    if (blocks.length === 0) return ''
    const [first, ...rest] = blocks
    const inner = chain(rest)
    return first.replace(/<\/block>$/, `${inner ? `<next>${inner}</next>` : ''}</block>`)
  }
  return xml(`<block type="event_when${DEVICE}begin" x="40" y="40"><next>${chain(items)}</next></block>`)
}

describe('bundled packs on the C3', () => {
  test('the six header packs, the five fetched-driver packs and the example are bundled', () => {
    expect(packs.map((pack) => pack.id)).toEqual([
      'c3-header-bmp280-aht20',
      'c3-header-buzzer',
      'c3-header-ds18b20',
      'c3-header-gpio',
      'c3-header-neopixel',
      'c3-header-servo',
      'drv-bme280',
      'drv-dht',
      'drv-sht3x',
      'drv-ssd1306',
      'drv-vl53l0x',
      'example-led-strip',
    ])
  })

  for (const pack of packs) {
    test(`${pack.id}: every block generates through its driver; the fixture program matches`, () => {
      const categories = definePacks().get(pack.id)
      const generator = packGenerator()
      const module = pack.pack.driver ? pack.pack.driver.replace(/\.py$/, '') : pack.pack.fetch.module
      const compat = pack.pack.fetch?.compat ?? []
      for (const category of categories) {
        for (const entry of category.blocks) {
          if (entry === '---') continue
          expect(typeof generator.forBlock[entry.json.type]).toBe('function')
        }
      }
      const xmlFile = path.join(FIXTURES, `${pack.id}.xml`)
      const expectedFile = path.join(FIXTURES, `${pack.id}.expected.py`)
      if (process.env.WRITE_PACK_FIXTURES) {
        fs.mkdirSync(FIXTURES, { recursive: true })
        fs.writeFileSync(xmlFile, `${programOf(categories)}\n`)
        fs.writeFileSync(expectedFile, generate(generator, programOf(categories)))
      }
      expect(fs.existsSync(xmlFile), `${xmlFile} is missing (WRITE_PACK_FIXTURES=1 writes it)`).toBe(true)
      const code = generate(generator, fs.readFileSync(xmlFile, 'utf8'))
      expect(code).toBe(fs.readFileSync(expectedFile, 'utf8'))
      expect(code).toMatch(new RegExp(`\\nimport ${module}(\\.\\w+)*\\n`))
      expect(code).toContain(`${module}.`)
      // One line per block of the pack at least (the print wrappers count as the reporters' lines). Blocks bound
      // to an engine call their driver object (`_env_1.`), constructed once from the module in setup.
      const instanceNames = new Set()
      for (const category of pack.blocks.categories) {
        for (const block of category.blocks) {
          if (block !== '---' && block.python.instance) instanceNames.add(`_${block.python.instance.name}`)
        }
      }
      const blockCount = categories.reduce((n, c) => n + c.blocks.filter((b) => b !== '---').length, 0)
      const usesDriver = (line) =>
        (line.includes(`${module}.`) && !line.startsWith('import ')) ||
        compat.some((name) => line.includes(`${name}.`)) ||
        [...instanceNames].some((name) => line.includes(`${name}_`) || line.includes(`${name}.`))
      const lines = code.split('\n')
      // the driver objects constructed in setup: `_env_1 = envsensor.EnvSensor(i2c(1))`
      const constructions = lines.filter((l) =>
        [...instanceNames].some((name) => new RegExp(`^${name}_\\w+ = `).test(l)),
      ).length
      expect(lines.filter(usesDriver).length).toBe(blockCount + constructions)
    })
  }
})

describe('a wired project', () => {
  const servo = (value) =>
    xml(
      `<block type="event_when${DEVICE}begin" x="40" y="40"><next><block type="${DEVICE}_servo_angle">` +
        `<value name="PIN"><shadow type="${DEVICE}_servo_menu_pins"><field name="pins">${value}</field></shadow></value>` +
        `<value name="ANGLE"><shadow type="math_angle"><field name="NUM">90</field></shadow></value>` +
        `</block></next></block>`,
    )

  test('a block that names a part gets the pin the part is wired to, and follows the wire', () => {
    definePacks()
    const generator = packGenerator()
    generator.wiring = { pins: { '@servo-1:SIG': '2' }, engines: [] }
    expect(generate(generator, servo('@servo-1:SIG'))).toContain('servo.servo_angle(2, 90)\n')
    generator.wiring = { pins: { '@servo-1:SIG': '4' }, engines: [] }
    expect(generate(generator, servo('@servo-1:SIG'))).toContain('servo.servo_angle(4, 90)\n')
    expect(generate(generator, servo('5'))).toContain('servo.servo_angle(5, 90)\n')
  })

  test('a part that is not wired, or a project without a diagram, never falls back to a default pin', () => {
    definePacks()
    const generator = packGenerator()
    generator.wiring = { pins: { '@servo-1:SIG': null }, engines: [] }
    expect(generate(generator, servo('@servo-1:SIG'))).toContain('servo.servo_angle(None, 90)\n')
    generator.wiring = null
    expect(generate(generator, servo('@servo-1:SIG'))).toContain('servo.servo_angle(None, 90)\n')
  })

  test('a bus the wires imply is enabled in setup without an enable block', () => {
    definePacks()
    const generator = packGenerator()
    const begin = xml(`<block type="event_when${DEVICE}begin" x="40" y="40"></block>`)
    generator.wiring = {
      pins: {},
      engines: [{ type: `${DEVICE}_engines_enableI2c`, fields: { N: '2', SDA: '1', SCL: '4' } }],
    }
    expect(generate(generator, begin)).toContain('enable_i2c(2, 1, 4, 100)\n')
    generator.wiring = null
    expect(generate(generator, begin)).not.toContain('enable_i2c')
  })

  test('an SPI bus the wires imply is enabled too, without a line back when no part has one', () => {
    definePacks()
    const generator = packGenerator()
    const begin = xml(`<block type="event_when${DEVICE}begin" x="40" y="40"></block>`)
    const spi = (miso) => ({
      type: `${DEVICE}_engines_enableSpi`,
      fields: { N: '1', CLK: '2', MOSI: '5', MISO: miso },
    })
    generator.wiring = { pins: {}, engines: [spi('4')] }
    expect(generate(generator, begin)).toContain('enable_spi(1, 2, 5, 4, 1000000)\n')
    generator.wiring = { pins: {}, engines: [spi('None')] }
    expect(generate(generator, begin)).toContain('enable_spi(1, 2, 5, None, 1000000)\n')
  })
})

describe('require_api', () => {
  test('the C3 api.json has require_api, so the program should require major.minor of the manifest', () => {
    // major.minor of whatever API the staged C3 image carries (a hard-coded '1.8' went stale at 1.9.0)
    const [major, minor] = c3.manifest.firmware.apiVersion.split('.')
    expect(requireApiVersion(c3.api, c3.manifest.firmware.apiVersion)).toBe(`${major}.${minor}`)
    expect(requireApiVersion(c3.api, '2.7.3')).toBe('2.7')
    expect(requireApiVersion(null, '1.0.0')).toBeNull()
    expect(requireApiVersion(c3.api, null)).toBeNull()
    const without = {
      ...c3.api,
      modules: { spotpear: { functions: { set_pin: c3.api.modules.spotpear.functions.set_pin } } },
    }
    expect(requireApiVersion(without, '1.0.0')).toBeNull()
    expect(requireApiVersion(c3.api, '1.0.0', 'other')).toBeNull()
  })

  test('the begin hat opens with require_api when asked, before the manifest setup', () => {
    setupBlocks()
    const board = bundledSpotpearC3()
    const generator = createPythonGenerator({ boards: [] })
    defineBoardBlocks(generator, board.blocks, { deviceId: board.deviceId, python: board.python, requireApi: '1.0' })
    const program = xml(
      `<block type="event_whenspotpearbegin" x="40" y="40"><next><block type="spotpear_display_clearDisplay"></block></next></block>`,
    )
    expect(generate(generator, program)).toBe(
      '# generated by OpenBlock\nfrom spotpear import *\n\n' +
        'require_api("1.0")\n' +
        'import random\nimport math\nimport machine\nimport st77xx\nimport lvgl as lv\n\ninit_display()\n\n' +
        'clear_screen()\n',
    )
    const plain = createPythonGenerator({ boards: [] })
    defineBoardBlocks(plain, board.blocks, { deviceId: board.deviceId, python: board.python, requireApi: null })
    expect(generate(plain, program)).not.toContain('require_api')
  })
})
