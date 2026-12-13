/**
 * The data-driven SpotPear C3 (boards/spotpear-c3-minitv-144/blocks.json through `defineBoardBlocks`) must produce
 * exactly what the hand-written reference handlers (blocks/spotpear.ts + blocks/event.ts) produce: on every golden
 * fixture and on a synthetic workspace that uses every C3 block at least once, with shadow inputs and with
 * expression inputs. The exception is the set of opcodes retargeted to the board's own API (TODO 37, listed in
 * tools/legacy-python-generator/intentional-changes.json): those are excluded from the equality checks and have
 * golden strings of their own below. A second bundled board (example-blink) shows the same machinery on a board
 * that has no hand-written code at all.
 */
import fs from 'node:fs'
import path from 'node:path'
import { getBundledBoard, toDeviceInfo, toScratchBlockDefinitions } from '@spotpear/boards'
import * as ScratchBlocks from 'scratch-blocks'
import { describe, test, expect } from 'vitest'
import {
  bundledSpotpearC3,
  createPythonGenerator,
  defineBoardBlocks,
  registerLegacySpotpearBlocks,
} from '../src/index.ts'
import { convertDeviceInfo, defineDeviceBlocks } from './define-device-blocks.js'
import { deviceCategories, generate, LEGACY_HARNESS_DIR, setupBlocks, xml } from './helpers.js'
import { CHANGED_OPCODES, INTENTIONAL_CHANGES, loadFixture } from './legacy-xml.js'

/**
 * The reference: core blocks plus the hand-written C3 handlers, no board data.
 * @returns {object} a generator
 */
const legacyGenerator = () => {
  const generator = createPythonGenerator({ boards: [] })
  registerLegacySpotpearBlocks(generator)
  return generator
}
/**
 * The data-driven C3 (the default of createPythonGenerator).
 * @returns {object} a generator
 */
const dataGenerator = () => createPythonGenerator()

const fixturesDir = path.join(LEGACY_HARNESS_DIR, 'fixtures')
const fixtureFiles = fs.existsSync(fixturesDir)
  ? fs
      .readdirSync(fixturesDir)
      .filter((f) => f.endsWith('.xml'))
      .sort()
  : []

describe('data-driven C3 equals the hand-written handlers', () => {
  test('the default generator installs the C3 from board data, not the legacy handlers', () => {
    const generator = dataGenerator()
    expect(generator.beginHatTypes.has('event_whenspotpearbegin')).toBe(true)
    expect(typeof generator.forBlock.spotpear_display_drawPixel).toBe('function')
    expect(typeof generator.forBlock.spotpear_pin_menu_level).toBe('function')
    // `spotpear_sensor_runningTime` only exists in the hand-written file (it has no block in getInfo()).
    expect(generator.forBlock.spotpear_sensor_runningTime).toBeUndefined()
    expect(typeof legacyGenerator().forBlock.spotpear_sensor_runningTime).toBe('function')
  })

  describe.skipIf(fixtureFiles.length === 0)('golden fixtures', () => {
    for (const file of fixtureFiles) {
      const fixture = loadFixture(fixturesDir, file)
      test(`${file}${fixture.changed ? ' (intentional changes: expected-new, no legacy comparison)' : ''}`, () => {
        const fromData = generate(dataGenerator(), fixture.xmlText)
        if (!fixture.changed) expect(fromData).toBe(generate(legacyGenerator(), fixture.xmlText))
        expect(fromData).toBe(fixture.expected)
      })
    }
  })

  test('the ff3a7402 variant keeps the hand-written display handlers', () => {
    const program = xml(
      `<block type="event_whenspotpearbegin" x="40" y="40"><next>` +
        `<block type="spotpear_display_drawPixel">` +
        `<value name="X"><shadow type="math_number"><field name="NUM">1</field></shadow>` +
        `<block type="operator_add"><value name="NUM1"><shadow type="math_number"><field name="NUM">1</field></shadow></value>` +
        `<value name="NUM2"><shadow type="math_number"><field name="NUM">2</field></shadow></value></block></value>` +
        `<value name="Y"><shadow type="math_number"><field name="NUM">2</field></shadow></value>` +
        `<value name="COLOR"><shadow type="colour_picker"><field name="COLOUR">#ff0000</field></shadow></value>` +
        `</block></next></block>`,
    )
    const ff = generate(createPythonGenerator({ legacyVariant: 'ff3a7402' }), program)
    expect(ff).toContain('draw_pixel(1 + 2, 2, 0xff0000)\n')
    expect(ff).toContain('init_display()\n\n')
    expect(ff).not.toContain('import st77xx')
    expect(generate(dataGenerator(), program)).toContain('draw_pixel((1 + 2), 2, 0xff0000)\n')
  })
})

/**
 * Builds a workspace that uses every C3 block: commands go under the begin hat, reporters into a print, booleans
 * into an if; a button hat and a timer hat get their own stacks. `expressions` replaces the shadow of each first
 * value input with an operator block so paren-stripping / hex / rgb paths run on non-literal operands.
 * @param {boolean} expressions - use operator expressions instead of shadow literals
 * @returns {string} workspace XML
 */
function everyBlockWorkspace(expressions) {
  const opAdd = (a, b) =>
    `<block type="operator_add"><value name="NUM1"><shadow type="math_number"><field name="NUM">${a}</field></shadow></value>` +
    `<value name="NUM2"><shadow type="math_number"><field name="NUM">${b}</field></shadow></value></block>`
  const joinText = () =>
    `<block type="operator_join"><value name="STRING1"><shadow type="text"><field name="TEXT">a</field></shadow></value>` +
    `<value name="STRING2"><shadow type="text"><field name="TEXT">b</field></shadow></value></block>`
  const rgb = () =>
    `<block type="spotpear_display_rgb">` +
    `<value name="RED"><shadow type="math_uint8_number"><field name="NUM">1</field></shadow>${expressions ? opAdd(1, 2) : ''}</value>` +
    `<value name="GREEN"><shadow type="math_uint8_number"><field name="NUM">2</field></shadow></value>` +
    `<value name="BLUE"><shadow type="math_uint8_number"><field name="NUM">300</field></shadow></value></block>`

  /**
   * Insert an expression block after the first shadow of the named input.
   * @param {string} blockXml - a block's XML
   * @param {string} inputName - the value input to fill
   * @param {string} expr - XML of the expression block
   * @returns {string} the block's XML with the expression plugged in
   */
  const withExpression = (blockXml, inputName, expr) =>
    blockXml.replace(
      new RegExp(`(<value name="${inputName}"><shadow type="[^"]+">(?:<field name="[^"]+">[^<]*</field>)?</shadow>)`),
      `$1${expr}`,
    )

  const commands = []
  const reporters = []
  const booleans = []
  // Blocks added since OpenBlock (the pen extras of the common set) have no hand-written handler to compare
  // against; their golden strings live in amoled-blocks.test.js ("the common block set").
  const legacyForBlock = legacyGenerator().forBlock
  for (const category of deviceCategories) {
    for (const entry of category.blocks) {
      if (entry === '---' || CHANGED_OPCODES.has(entry.json.type)) continue
      if (!legacyForBlock[entry.json.type]) continue
      // A colour_picker shadow without a field gets a random colour on creation; pin it so runs compare.
      let blockXml = entry.xml.replace(
        /<shadow type="colour_picker"><\/shadow>/g,
        '<shadow type="colour_picker"><field name="COLOUR">#ff8800</field></shadow>',
      )
      const type = entry.json.type
      if (expressions) {
        if (/drawLine$/.test(type)) blockXml = withExpression(blockXml, 'X1', opAdd(4, 5))
        else if (/drawRectangle$/.test(type)) blockXml = withExpression(blockXml, 'WIDTH', opAdd(6, 7))
        else if (/drawCircle$/.test(type)) blockXml = withExpression(blockXml, 'RADIUS', opAdd(8, 9))
        else if (/drawPixel$/.test(type)) blockXml = withExpression(blockXml, 'Y', opAdd(1, 1))
        else if (/setBackgroundColor$/.test(type)) blockXml = withExpression(blockXml, 'COLOR', rgb())
        else if (/consolePrint$/.test(type)) blockXml = withExpression(blockXml, 'TEXT', joinText())
        else if (/setTimer$/.test(type)) blockXml = withExpression(blockXml, 'VALUE', opAdd(10, 20))
      }
      if (entry.json.previousStatement === null) commands.push(blockXml)
      else if (entry.json.output === 'Boolean') booleans.push(blockXml)
      else reporters.push(blockXml)
    }
  }
  const printOf = (valueXml) =>
    `<block type="spotpear_console_consolePrint"><value name="TEXT"><shadow type="text"><field name="TEXT"></field></shadow>${valueXml}</value></block>`
  const ifOf = (condXml) =>
    `<block type="control_if"><value name="CONDITION">${condXml}</value><statement name="SUBSTACK"><block type="spotpear_display_clearDisplay"></block></statement></block>`
  const chain = (blocks) => {
    if (blocks.length === 0) return ''
    const [first, ...rest] = blocks
    const inner = chain(rest)
    return first.replace(/<\/block>$/, `${inner ? `<next>${inner}</next>` : ''}</block>`)
  }
  const forever = `<block type="control_forever"><statement name="SUBSTACK">${chain([commands[0]])}</statement></block>`
  const stack = chain([...commands, ...reporters.map(printOf), ...booleans.map(ifOf), printOf(rgb()), forever])
  return xml(
    `<variables><variable type="" id="v1">score</variable></variables>` +
      `<block type="event_whenspotpearbegin" x="40" y="40"><next>${stack}</next></block>` +
      `<block type="event_whenspotpeartimerexpires" x="40" y="1100"><field name="TIMER_OPTION">3</field><next>` +
      `<block type="data_changevariableby"><field name="VARIABLE" id="v1" variabletype="">score</field><value name="VALUE"><shadow type="math_number"><field name="NUM">1</field></shadow></value></block>` +
      `</next></block>`,
  )
}

describe('every unchanged C3 block at least once', () => {
  for (const expressions of [false, true]) {
    test(expressions ? 'with expression inputs' : 'with shadow inputs', () => {
      const program = everyBlockWorkspace(expressions)
      const fromData = generate(dataGenerator(), program)
      const fromLegacy = generate(legacyGenerator(), program)
      expect(fromData).toBe(fromLegacy)
      // Every block in the workspace generated something.
      for (const category of deviceCategories) {
        for (const entry of category.blocks) {
          if (entry === '---' || CHANGED_OPCODES.has(entry.json.type)) continue
          expect(fromData, entry.json.type).toMatch(/\S/)
        }
      }
      expect(fromData).toContain('def on_timer_trigger_timer3(timer):\n  global score\n')
      expect(fromData).toContain('draw_grid( parse_matrix(')
      expect(fromData).toContain('while True:\n')
      if (expressions) {
        expect(fromData).toContain('draw_line((4 + 5), ')
      }
    })
  }
})

/**
 * Golden strings of the retargeted blocks (TODO 37): each block with its palette defaults, then the inputs that
 * matter with reporters and other values. Every opcode listed in intentional-changes.json is covered.
 */
describe('C3 blocks retargeted to the board API (intentional changes)', () => {
  const HEADER = '# generated by OpenBlock\nfrom spotpear import *\n\n'
  const SETUP = 'import random\nimport math\nimport machine\nimport st77xx\nimport lvgl as lv\n\ninit_display()\n\n'
  const begin = (inner) => xml(`<block type="event_whenspotpearbegin" x="40" y="40"><next>${inner}</next></block>`)
  const printOf = (valueXml) =>
    `<block type="spotpear_console_consolePrint"><value name="TEXT"><shadow type="text"><field name="TEXT"></field></shadow>${valueXml}</value></block>`
  const paletteXml = (type) => {
    for (const category of deviceCategories) {
      for (const entry of category.blocks) {
        if (entry !== '---' && entry.json.type === type) {
          return entry.xml.replace(
            /<shadow type="colour_picker"><\/shadow>/g,
            '<shadow type="colour_picker"><field name="COLOUR">#ff8800</field></shadow>',
          )
        }
      }
    }
    throw new Error(`no palette entry for ${type}`)
  }
  const pin = (menu, value) =>
    `<value name="PIN"><shadow type="spotpear_pin_menu_${menu}"><field name="${menu}">${value}</field></shadow></value>`
  const GOLDEN = {
    // the pin blocks open on IO1 (id 1), not the declared "0", which is no C3 pin (design-project-upgrades 9)
    spotpear_pin_setDigitalOutput: 'set_pin(1, 1)\n',
    spotpear_pin_setPwmOutput: 'set_pwm(1, 1023)\n',
    spotpear_pin_readDigitalPin: 'print(read_pin(1))\n',
    spotpear_pin_readAnalogPin: 'print(read_analog(1))\n',
    spotpear_pin_pinTouched: 'print(pin_touched(0))\n',
    spotpear_sensor_buttonIsPressed: "print(get_button(1, 'pressed'))\n",
    spotpear_wireless_openWirelessCommunication: 'radio_on()\n',
    spotpear_wireless_closeWirelessCommunication: 'radio_off()\n',
    spotpear_wireless_resetWirelessCommunication: 'radio_off()\nradio_on()\n',
    spotpear_wireless_sendWirelessMessage: "radio_send(str('Hello OpenBlock'))\n",
    spotpear_wireless_receiveWirelessMessage: 'print(radio_receive())\n',
    spotpear_wireless_setWirelessCommunicationChannel: 'radio_set_channel(0)\n',
    spotpear_display_show: "display_text_at_position('Hello OpenBlock', 10, 10, 0xff8800, 14, 'Montserrat')\n",
    // the callback defaults to None before the hats (TODO 101)
    spotpear_timer_setTimer: {
      definitions: 'on_timer_trigger_timer1 = None\n\n',
      code: 'set_timer(1, 1023, on_timer_trigger_timer1)\n',
    },
  }

  test('every listed opcode has a golden string or a hat test', () => {
    const listed = INTENTIONAL_CHANGES.changes.map((c) => c.opcode)
    // hats have their own tests; custom blocks are not board blocks (generator.test.js 'procedures', fixture 08)
    expect(listed.filter((o) => !o.startsWith('event_') && !o.startsWith('procedures_')).sort()).toEqual(
      Object.keys(GOLDEN).sort(),
    )
    expect(listed).toContain('event_whenspotpearbuttonpressed')
    expect(INTENTIONAL_CHANGES.changes.every((c) => typeof c.reason === 'string' && c.reason.length > 10)).toBe(true)
  })

  for (const [type, code] of Object.entries(GOLDEN)) {
    test(`${type} with its palette defaults`, () => {
      const entry = paletteXml(type)
      const isValue = !/previousStatement/.test(
        JSON.stringify(
          deviceCategories.flatMap((c) => c.blocks).find((b) => b !== '---' && b.json.type === type).json,
        ),
      )
      const program = begin(isValue ? printOf(entry) : entry)
      const want =
        typeof code === 'object' ? `${HEADER}${code.definitions}${SETUP}${code.code}` : `${HEADER}${SETUP}${code}`
      expect(generate(dataGenerator(), program)).toBe(want)
      // No `import radio` line any more: the radio is part of spotpear.py.
      expect(generate(dataGenerator(), program)).not.toContain('import radio')
    })
  }

  test('the show block generates its FONT dropdown as size and family (the OLD generator always emitted 14)', () => {
    const show = (font, textXml = '') =>
      `<block type="spotpear_display_show"><value name="TEXT"><shadow type="text"><field name="TEXT">hi</field></shadow>${textXml}</value>` +
      `<value name="X"><shadow type="math_number"><field name="NUM">5</field></shadow></value>` +
      `<value name="Y"><shadow type="math_number"><field name="NUM">100</field></shadow></value>` +
      `<value name="COLOR"><shadow type="colour_picker"><field name="COLOUR">#cfcfcf</field></shadow></value>` +
      `<field name="FONT">${font}</field></block>`
    const join =
      `<block type="operator_join"><value name="STRING1"><shadow type="text"><field name="TEXT">a</field></shadow></value>` +
      `<value name="STRING2"><shadow type="text"><field name="TEXT">b</field></shadow></value></block>`
    const program = begin(
      show('Montserrat-24').replace(/<\/block>$/, `<next>${show('Unscii-16', join)}</next></block>`),
    )
    expect(generate(dataGenerator(), program)).toBe(
      `${HEADER}${SETUP}display_text_at_position('hi', 5, 100, 0xcfcfcf, 24, 'Montserrat')\n` +
        `display_text_at_position((str('a') + str('b')), 5, 100, 0xcfcfcf, 16, 'Unscii')\n`,
    )
    // The hand-written legacy handler keeps the OLD behaviour: the reference for fixtures without changes.
    expect(generate(legacyGenerator(), program)).toContain("display_text_at_position('hi', 5, 100, 0xcfcfcf, 14)\n")
  })

  test('pins are numeric inputs: a menu pick, a number or a reporter', () => {
    const program = begin(
      `<block type="spotpear_pin_setDigitalOutput">${pin('pins', '3')}<value name="LEVEL"><shadow type="spotpear_pin_menu_level"><field name="level">0</field></shadow>` +
        `<block type="spotpear_pin_readDigitalPin">${pin('pins', '1')}</block></value><next>` +
        `<block type="spotpear_pin_setPwmOutput"><value name="PIN"><shadow type="spotpear_pin_menu_pins"><field name="pins">0</field></shadow><shadow type="math_number"><field name="NUM">4</field></shadow></value>` +
        `<value name="OUT"><shadow type="math_uint10_number"><field name="NUM">512</field></shadow></value><next>` +
        `<block type="spotpear_pin_setPwmOutput"><value name="PIN"><shadow type="spotpear_pin_menu_pins"><field name="pins">2</field></shadow>` +
        `<block type="operator_add"><value name="NUM1"><shadow type="math_number"><field name="NUM">1</field></shadow></value><value name="NUM2"><shadow type="math_number"><field name="NUM">1</field></shadow></value></block></value>` +
        `<value name="OUT"><shadow type="math_uint10_number"><field name="NUM">0</field></shadow><block type="spotpear_pin_readAnalogPin">${pin('pins', '4')}</block></value>` +
        `</block></next></block></next></block>`,
    )
    expect(generate(dataGenerator(), program)).toBe(
      `${HEADER}${SETUP}set_pin(3, read_pin(1))\nset_pwm(4, 512)\nset_pwm((1 + 1), read_analog(4))\n`,
    )
  })

  test('an empty pin input falls back to pin 0, the touch menu lists only touch pins', () => {
    const program = begin(printOf(`<block type="spotpear_pin_pinTouched"><value name="PIN"></value></block>`))
    expect(generate(dataGenerator(), program)).toBe(`${HEADER}${SETUP}print(pin_touched(0))\n`)
    const touchMenu = deviceCategories
      .find((c) => c.id === 'spotpear_pin')
      .menus.find((m) => m.json.type === 'spotpear_pin_menu_touchPins')
    // The C3 has no touch pads: the menu offers only "none" (a dropdown cannot be empty)
    expect(touchMenu.json.args0[0].options).toEqual([['none', '']])
  })

  test('buttons keep their a/b values and map to the firmware button numbers; the event is a second argument', () => {
    // The first block has no EVENT field (a project saved before it existed): the default "pressed" applies.
    const program = begin(
      printOf(`<block type="spotpear_sensor_buttonIsPressed"><field name="KEY">b</field></block>`).replace(
        /<\/block>$/,
        `<next><block type="control_if"><value name="CONDITION"><block type="spotpear_sensor_buttonIsPressed"><field name="KEY">a</field><field name="EVENT">released</field></block></value>` +
          `<statement name="SUBSTACK"><block type="spotpear_wireless_setWirelessCommunicationChannel"><field name="CH">7</field></block></statement></block></next></block>`,
      ),
    )
    expect(generate(dataGenerator(), program)).toBe(
      `${HEADER}${SETUP}print(get_button(2, 'pressed'))\nif get_button(1, 'released'):\n  radio_set_channel(7)\n`,
    )
  })

  test('the button hat polls get_button, A+B both buttons, and keeps its function names', () => {
    const program = xml(
      `<block type="event_whenspotpearbuttonpressed" x="40" y="40"><field name="KEY_OPTION">a</field><next><block type="spotpear_wireless_openWirelessCommunication"></block></next></block>` +
        `<block type="event_whenspotpearbuttonpressed" x="40" y="300"><field name="KEY_OPTION">a</field></block>` +
        `<block type="event_whenspotpearbuttonpressed" x="40" y="600"><field name="KEY_OPTION">ab</field><next><block type="spotpear_wireless_sendWirelessMessage"><value name="TEXT"><shadow type="text"><field name="TEXT">hi</field></shadow><block type="spotpear_wireless_receiveWirelessMessage"></block></value></block></next></block>`,
    )
    const code = generate(dataGenerator(), program)
    expect(code).toContain('def on_button_a():\n  radio_on()\n')
    expect(code).toContain('def on_button_a1():\n  pass\n')
    expect(code).toContain('def on_button_ab():\n  radio_send(str(radio_receive()))\n')
    expect(code).toContain(
      'def repeat():\n  if get_button(1):\n    on_button_a()\n  if get_button(1):\n    on_button_a1()\n  if get_button(1) and get_button(2):\n    on_button_ab()\n',
    )
    expect(code).not.toContain('is_pressed')
  })
})

describe('a board with no hand-written code: example-blink', () => {
  const blink = getBundledBoard('example-blink')
  const deviceId = blink.manifest.deviceId

  const blinkGenerator = () =>
    createPythonGenerator({ boards: [{ deviceId, blocks: blink.blocks, python: blink.manifest.python }] })

  let defined = false
  const defineBlinkBlocks = () => {
    const SB = setupBlocks()
    if (defined) return SB
    defined = true
    defineDeviceBlocks(SB, convertDeviceInfo(toDeviceInfo(blink.manifest, blink.blocks), deviceId))
    for (const { type, json } of toScratchBlockDefinitions(blink.blocks)) {
      SB.Blocks[type] = {
        init() {
          this.jsonInit({ ...json, extensions: ['colours_event', 'shape_hat'] })
        },
      }
    }
    return SB
  }

  test('installs handlers under its own device id and registers its begin hat', () => {
    const generator = blinkGenerator()
    expect(typeof generator.forBlock.exampleblink_blink_setLED).toBe('function')
    expect(generator.isBeginHat('event_whenexampleblinkbegin')).toBe(true)
    expect(generator.isBeginHat('event_whenspotpearbegin')).toBe(true)
    expect(generator.forBlock.spotpear_display_drawPixel).toBeUndefined()
  })

  test('generates a program with a begin hat, a forever loop and a button hat', () => {
    defineBlinkBlocks()
    const program = xml(
      `<block type="event_whenexampleblinkbegin" x="40" y="40"><next>` +
        `<block type="control_forever"><statement name="SUBSTACK">` +
        `<block type="exampleblink_blink_setLED"><field name="STATE">1</field><next>` +
        `<block type="exampleblink_blink_wait"><value name="SECONDS"><shadow type="math_number"><field name="NUM">0.5</field></shadow></value><next>` +
        `<block type="control_if"><value name="CONDITION"><block type="exampleblink_blink_buttonIsPressed"><field name="KEY">b</field></block></value>` +
        `<statement name="SUBSTACK"><block type="exampleblink_blink_setLED"><field name="STATE">0</field></block></statement></block>` +
        `</next></block></next></block></statement></block></next></block>` +
        `<block type="event_whenexampleblinkbutton" x="40" y="400"><field name="KEY_OPTION">a</field><next>` +
        `<block type="exampleblink_blink_setLED"><field name="STATE">0</field></block></next></block>`,
    )
    expect(generate(blinkGenerator(), program)).toBe(
      '# generated by OpenBlock\nfrom spotpear import *\n\n' +
        // The hat body's trailing newline is indented too (legacy), leaving one whitespace-only line.
        'def on_button_a():\n  set_led(0)\n\n\n\n' +
        'def repeat():\n  if get_button(1):\n    on_button_a()\n\n' +
        'init_display()\n\n' +
        'while True:\n  set_led(1)\n  sleep(0.5 * 1000)\n  if get_button(2):\n    set_led(0)\n  repeat()\n',
    )
  })

  test('defineBoardBlocks can add a board to an existing generator and reports the types', () => {
    const generator = createPythonGenerator({ boards: [] })
    expect(generator.forBlock.exampleblink_blink_setLED).toBeUndefined()
    const registration = defineBoardBlocks(generator, blink.blocks, { deviceId, python: blink.manifest.python })
    expect(registration).toEqual({
      deviceId,
      types: [
        'exampleblink_blink_setLED',
        'exampleblink_blink_wait',
        'exampleblink_blink_buttonIsPressed',
        'event_whenexampleblinkbegin',
        'event_whenexampleblinkbutton',
      ],
    })
    expect(typeof generator.forBlock.exampleblink_blink_setLED).toBe('function')
    const c3 = bundledSpotpearC3()
    expect(defineBoardBlocks(generator, c3.blocks, { deviceId: c3.deviceId, python: c3.python }).types).toContain(
      'spotpear_pin_menu_level',
    )
  })
})

// Guard against the reference scratch-blocks namespace being replaced under the tests.
test('ScratchBlocks namespace is shared with the helpers', () => {
  expect(setupBlocks()).toBe(ScratchBlocks)
})

// OpenBlock / SpotPear: the name menus of the Sprites and Sound categories (TODO 27) quote their value; a
// reporter dropped on them generates its own code; a project saved with the older text input still works.
describe('project name menus', () => {
  const program = (inner) => xml(`<block type="event_whenspotpearbegin" x="40" y="40"><next>${inner}</next></block>`)
  const create = (nameInput, costumeInput) =>
    program(
      `<block type="spotpear_sprites_createSprite"><value name="NAME">${nameInput}</value>` +
        `<value name="COSTUME">${costumeInput}</value></block>`,
    )
  const menuShadow = (menu, value) =>
    `<shadow type="spotpear_sprites_menu_${menu}"><field name="${menu}">${value}</field></shadow>`
  const text = (value) => `<shadow type="text"><field name="TEXT">${value}</field></shadow>`

  test('the menu shadow reports a Python string literal', () => {
    const code = generate(
      dataGenerator(),
      create(menuShadow('projectSprites', 'Cat'), menuShadow('projectCostumes', 'walk')),
    )
    expect(code).toContain("\nsprite_create('Cat', 'walk')\n")
  })

  test("a quote in the name is escaped; a variable dropped on the menu is the variable's code", () => {
    const quoted = generate(
      dataGenerator(),
      create(menuShadow('projectSprites', 'it&apos;s'), menuShadow('projectCostumes', '1')),
    )
    expect(quoted).toContain("sprite_create('it\\'s', '1')\n")
    const variable = `<block type="data_variable"><field name="VARIABLE" id="v1" variabletype="">who</field></block>`
    const declared = `<variables><variable type="" id="v1" islocal="false" iscloud="false">who</variable></variables>`
    const code = generate(
      dataGenerator(),
      create(menuShadow('projectSprites', 'Cat') + variable, menuShadow('projectCostumes', '1')).replace(
        '<xml xmlns="http://www.w3.org/1999/xhtml">',
        `<xml xmlns="http://www.w3.org/1999/xhtml">${declared}`,
      ),
    )
    expect(code).toContain("sprite_create(who, '1')\n")
  })

  test('a project saved with the text input (before TODO 27) still generates the same call', () => {
    expect(generate(dataGenerator(), create(text('Cat'), text('1')))).toContain("\nsprite_create('Cat', '1')\n")
  })

  test('the sound menu quotes too; a pin menu still reports its value as written', () => {
    const sound = program(
      `<block type="spotpear_sound_startSound"><value name="NAME">` +
        `<shadow type="spotpear_sound_menu_projectSounds"><field name="projectSounds">Meow</field></shadow></value></block>`,
    )
    expect(generate(dataGenerator(), sound)).toContain("\nsound_play('Meow')\n")
    const pin = program(
      `<block type="spotpear_pin_setDigitalOutput"><value name="PIN">` +
        `<shadow type="spotpear_pin_menu_pins"><field name="pins">2</field></shadow></value>` +
        `<value name="LEVEL"><shadow type="spotpear_pin_menu_level"><field name="level">1</field></shadow></value></block>`,
    )
    expect(generate(dataGenerator(), pin)).toContain('\nset_pin(2, 1)\n')
  })
})
