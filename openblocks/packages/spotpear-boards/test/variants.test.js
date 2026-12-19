import fs from 'node:fs'
import path from 'node:path'
import Ajv2020 from 'ajv/dist/2020'
import { describe, expect, test } from 'vitest'
import {
  blockTooltip,
  boardVariant,
  boardVariants,
  bundledPartsFor,
  bundledRules,
  checkCapabilities,
  checkDiagram,
  getBundledBoard,
  layoutPart,
  loadBundledParts,
  resolveMenuItems,
  toFirmwareDescriptor,
  toLinkDescriptor,
  validateManifest,
  variantOfBanner,
  withVariant,
  withVariantApi,
  withPartVariant,
} from '../src/index.ts'
import { BOARDS_DIR, c3Manifest, clone } from './helpers.js'

const microbit = getBundledBoard('bbc-microbit')
const functionOf = (manifest, name) => manifest.pins.find((pin) => pin.name === name).function

describe('board variants', () => {
  test('a board without variants is its manifest', () => {
    const c3 = c3Manifest()
    expect(boardVariants(c3)).toEqual([])
    expect(boardVariant(c3, 'v1')).toBe(null)
    expect(withVariant(c3, 'v1')).toBe(c3)
    expect(withVariantApi(microbit.api, c3, 'v1')).toBe(microbit.api)
  })

  test('the micro:bit has V2 and V1, V2 first; an id it does not have means the first', () => {
    expect(boardVariants(microbit.manifest).map((v) => [v.id, v.name])).toEqual([
      ['v2', 'V2'],
      ['v1', 'V1'],
    ])
    expect(boardVariant(microbit.manifest, 'v1').id).toBe('v1')
    expect(boardVariant(microbit.manifest, null).id).toBe('v2')
    expect(boardVariant(microbit.manifest, 'v3').id).toBe('v2')
  })

  // The two pinout drawings: what the board does with each pin of the edge connector.
  const PINOUT = {
    v1: { P3: 'LED Col 1', P4: 'LED Col 2', P6: 'LED Col 9', P7: 'LED Col 8', P9: 'LED Col 7', P10: 'LED Col 3' },
    v2: { P3: 'LED Col 3', P4: 'LED Col 1', P6: 'LED Col 4', P7: 'LED Col 2', P9: undefined, P10: 'LED Col 5' },
  }
  const SAME = {
    P0: undefined,
    P1: undefined,
    P2: undefined,
    P5: 'BUTTON A',
    P8: undefined,
    P11: 'BUTTON B',
    P12: 'Reserved: accessibility',
    P13: 'SPI SCK',
    P14: 'SPI MISO',
    P15: 'SPI MOSI',
    P16: undefined,
    P19: 'I2C SCL',
    P20: 'I2C SDA',
  }
  for (const id of ['v1', 'v2']) {
    test(`${id}: every pin does what the pinout drawing says`, () => {
      const manifest = withVariant(microbit.manifest, id)
      expect(manifest.pins.map((pin) => pin.name)).toEqual(microbit.manifest.pins.map((pin) => pin.name))
      for (const [name, text] of Object.entries({ ...SAME, ...PINOUT[id] })) {
        expect(functionOf(manifest, name), name).toBe(text)
      }
      // analog in: the three big pads and P3, P4, P10, on both versions
      expect(manifest.pins.filter((pin) => pin.capabilities.includes('adc')).map((pin) => pin.name)).toEqual([
        'P0',
        'P1',
        'P2',
        'P3',
        'P4',
        'P10',
      ])
    })
  }

  test('the manifest as written is left as it was, and a variant keeps the pin ids', () => {
    const before = clone(microbit.manifest)
    const v1 = withVariant(microbit.manifest, 'v1')
    expect(microbit.manifest).toEqual(before)
    expect(functionOf(microbit.manifest, 'P9')).toBeUndefined()
    expect(v1.pins.find((pin) => pin.name === 'P19').id).toBe(19)
    expect(v1.mcu).toBe('nRF51822')
    expect(withVariant(microbit.manifest, 'v2').mcu).toBe('nRF52833')
  })

  test('V2 has a speaker and a microphone on top of what both have', () => {
    expect(withVariant(microbit.manifest, 'v1').features).toEqual(microbit.manifest.features)
    expect(withVariant(microbit.manifest, 'v2').features).toEqual([
      ...microbit.manifest.features,
      'audio-out',
      'audio-in',
    ])
  })

  test('a pin menu names the pin and what the board does with it', () => {
    const texts = (id, source) =>
      resolveMenuItems(withVariant(microbit.manifest, id), { source }).map((item) => `${item.value}=${item.text}`)
    expect(texts('v1', 'pins:adc')).toEqual([
      '0=P0',
      '1=P1',
      '2=P2',
      '3=P3 (LED Col 1)',
      '4=P4 (LED Col 2)',
      '10=P10 (LED Col 3)',
    ])
    expect(texts('v2', 'pins:adc').slice(3)).toEqual(['3=P3 (LED Col 3)', '4=P4 (LED Col 1)', '10=P10 (LED Col 5)'])
    expect(texts('v1', 'pins')).toContain('9=P9 (LED Col 7)')
    expect(texts('v2', 'pins')).toContain('9=P9')
    expect(texts('v2', 'pins:touch')).toEqual(['0=P0', '1=P1', '2=P2'])
    // a board that says nothing about a pin lists its name alone
    expect(resolveMenuItems(c3Manifest(), { source: 'pins' }).map((item) => item.text)).toContain('IO20')
  })

  test('the banner tells the versions apart', () => {
    expect(variantOfBanner(microbit.manifest, 'micro:bit with nRF51822')).toBe('v1')
    expect(variantOfBanner(microbit.manifest, 'micro:bit with nRF52833')).toBe('v2')
    expect(variantOfBanner(microbit.manifest, 'ESP32C3 module with ESP32C3')).toBe(null)
    expect(variantOfBanner(c3Manifest(), 'micro:bit with nRF51822')).toBe(null)
  })

  test('the API of V1 is without the microphone, the speaker, the logo and the volume', () => {
    const v1 = withVariantApi(microbit.api, microbit.manifest, 'v1')
    expect(Object.keys(v1.modules)).not.toContain('microphone')
    expect(Object.keys(v1.modules)).not.toContain('pin_logo')
    expect(Object.keys(v1.modules.microbit.functions)).not.toContain('set_volume')
    expect(Object.keys(v1.modules.microbit.functions)).toContain('sleep')
    // V1 plays sound too, through a speaker wired to P0
    expect(Object.keys(v1.modules)).toEqual(expect.arrayContaining(['audio', 'music']))
    expect(Object.keys(microbit.api.modules.microbit.functions)).toContain('set_volume')
    expect(withVariantApi(microbit.api, microbit.manifest, 'v2')).toBe(microbit.api)
    expect(withVariantApi(null, microbit.manifest, 'v1')).toBe(null)
  })

  test('the blocks only V2 can run are missing on V1 and fine on V2', () => {
    const missing = (id) => {
      const report = checkCapabilities({
        board: {
          id: microbit.id,
          deviceId: microbit.manifest.deviceId,
          name: microbit.manifest.name,
          manifest: withVariant(microbit.manifest, id),
          blocks: microbit.blocks,
          api: withVariantApi(microbit.api, microbit.manifest, id),
        },
        packs: [],
        live: null,
      })
      return Object.entries(report.blocks)
        .filter(([, block]) => block.state !== 'ok')
        .map(([opcode, block]) => `${opcode}: ${block.state}`)
        .sort()
    }
    expect(missing('v2')).toEqual([])
    expect(missing('v1')).toEqual([
      'bbcmicrobit_sensor_logoTouched: missing',
      'bbcmicrobit_sensor_soundLevel: missing',
      'bbcmicrobit_sound_setVolume: missing',
      'event_whenbbcmicrobitlogotouched: missing',
      'event_whenbbcmicrobitloudsound: missing',
    ])
  })

  test('a block the chosen version cannot run says so; one no version can run does not', () => {
    const check = (id, api = microbit.api, live = null) =>
      checkCapabilities({
        board: {
          id: microbit.id,
          deviceId: microbit.manifest.deviceId,
          name: microbit.manifest.name,
          manifest: withVariant(microbit.manifest, id),
          blocks: microbit.blocks,
          api: withVariantApi(api, microbit.manifest, id),
          variant: { name: boardVariant(microbit.manifest, id).name, fullApi: api },
        },
        packs: [],
        live,
      })
    const kinds = (report, opcode) => report.blocks[opcode].reasons.map((reason) => reason.kind)
    const v1 = check('v1')
    expect(v1.blocks.bbcmicrobit_sensor_soundLevel.reasons[0]).toEqual({
      kind: 'variant',
      text: 'BBC micro:bit V1 does not have this',
    })
    expect(kinds(v1, 'bbcmicrobit_sensor_soundLevel')).toEqual(['variant', 'call'])
    expect(blockTooltip(v1, 'bbcmicrobit_sensor_soundLevel')).toContain('BBC micro:bit V1 does not have this')
    expect(kinds(v1, 'bbcmicrobit_display_showText')).toEqual([])
    expect(Object.values(check('v2').blocks).flatMap((block) => block.reasons)).toEqual([])

    // a call that is in no version's API is an ordinary missing call
    const noScroll = clone(microbit.api)
    delete noScroll.modules.display.functions.scroll
    expect(kinds(check('v1', noScroll), 'bbcmicrobit_display_scrollText')).toEqual(['call'])

    // what a connected board reports is the truth: the version's guess is not consulted
    const live = { api: withVariantApi(microbit.api, microbit.manifest, 'v1'), peripherals: null }
    expect(kinds(check('v1', microbit.api, live), 'bbcmicrobit_sensor_soundLevel')).toEqual(['call'])
  })

  test("the board's wiring part says what each version does with a pad", () => {
    const pad = (id, name) => bundledPartsFor(withVariant(microbit.manifest, id))['bbc-microbit'].pins[name]
    expect(pad('v1', 'P9').note).toBe('LED Col 7')
    expect(pad('v2', 'P9').note).toBeUndefined()
    expect(pad('v1', 'P3').note).toBe('LED Col 1')
    expect(pad('v2', 'P3').note).toBe('LED Col 3')
    expect(pad('v2', 'P19').firmwareId).toBe(19)
    expect(pad('v2', 'P0').caps).toEqual(['digital', 'pwm', 'adc', 'touch'])
    // the other parts are the bundled ones, and a board without a wiring part gets the bundled catalogue
    expect(bundledPartsFor(withVariant(microbit.manifest, 'v1')).servo).toBe(loadBundledParts().servo)
    expect(bundledPartsFor(getBundledBoard('example-blink').manifest)).toBe(loadBundledParts())
  })

  test('a pad the board uses itself is tagged, and wiring a part to it is a warning that says what for', () => {
    const part = (id) => bundledPartsFor(withVariant(microbit.manifest, id), id)['bbc-microbit']
    const used = (id) =>
      Object.values(part(id).pins)
        .filter((pin) => (pin.tags ?? []).includes('board-use'))
        .map((pin) => pin.id)
    // the columns of the LED display and the two buttons; P9 is a column on the V1 alone
    expect(used('v2')).toEqual(['P3', 'P4', 'P5', 'P6', 'P7', 'P10', 'P11'])
    expect(used('v1')).toEqual(['P3', 'P4', 'P5', 'P6', 'P7', 'P9', 'P10', 'P11'])
    // a tag the part itself gives a pad stays
    expect(part('v2').pins.P12.tags).toEqual(['caution'])

    // pin, resistor, LED, ground: the usual way to wire an LED
    const ledOn = (pad) => ({
      version: 1,
      parts: [
        { id: 'board', part: 'bbc-microbit', name: 'BBC micro:bit', x: 0, y: 0 },
        { id: 'led-1', part: 'led', name: 'LED 1', x: 30, y: 0 },
        { id: 'r-1', part: 'resistor', name: 'Resistor 1', x: 30, y: 6 },
      ],
      wires: [
        { id: 'w1', from: `board:${pad}`, to: 'r-1:A' },
        { id: 'w2', from: 'r-1:B', to: 'led-1:A' },
        { id: 'w3', from: 'led-1:K', to: 'board:GND' },
      ],
    })
    const found = (id, pad) =>
      checkDiagram(ledOn(pad), bundledPartsFor(withVariant(microbit.manifest, id), id), bundledRules()).map(
        (v) => `${v.level} ${v.code}: ${v.message}`,
      )
    expect(found('v2', 'P3')).toEqual([
      'warning BOARD-USES-PIN: BBC micro:bit P3 is already used by the board itself, for LED Col 3. ' +
        'A part connected to it shares the pin: each can disturb the other.',
    ])
    expect(found('v1', 'P3')[0]).toContain('for LED Col 1.')
    expect(found('v2', 'P5')[0]).toContain('for BUTTON A.')
    expect(found('v2', 'P0')).toEqual([])
    expect(found('v2', 'P9')).toEqual([])
    expect(found('v1', 'P9')[0]).toContain('BBC micro:bit P9 is already used by the board itself, for LED Col 7.')
  })

  test("the board's wiring part is drawn as each version looks, with every pad in the same place", () => {
    const part = (id) => bundledPartsFor(withVariant(microbit.manifest, id), id)['bbc-microbit']
    const written = loadBundledParts()['bbc-microbit']
    // the part as written is the V2: its edge has a dimple at both ends of each of the five wide pads
    expect(part('v2').artSvg).toBe(written.artSvg)
    expect(part('v2').outline).toEqual(written.outline)
    const dimples = (outline) => outline.points.filter(([, y]) => y === 17.8).length
    expect(dimples(part('v2').outline)).toBe(10)
    // the V1 has its own picture and a plain edge
    expect(part('v1').art).toBe('art-v1.svg')
    expect(part('v1').artSvg).not.toBe(written.artSvg)
    expect(part('v1').artSvg).toMatch(/^<svg /)
    expect(dimples(part('v1').outline)).toBe(0)
    // the pads and keys do not move between the versions, and the body's box is the same
    const [v2, v1] = [layoutPart(part('v2')), layoutPart(part('v1'))]
    expect([v1.width, v1.height]).toEqual([24, 18])
    expect([v2.width, v2.height]).toEqual([24, 18])
    expect(v1.pins).toEqual(v2.pins)
    expect(v1.controls).toEqual(v2.controls)
    expect(v2.pins.P3).toMatchObject({ x: 2, y: 17, nx: 0, ny: 1 })
    expect(v2.pins.GND).toMatchObject({ x: 22, y: 17 })
    // the order of the edge connector, as the micro:bit pinout drawings have it for both versions
    expect(Object.keys(v2.pins).sort((a, b) => v2.pins[a].x - v2.pins[b].x)).toEqual(
      'P3 P0 P4 P5 P6 P7 P1 P8 P9 P10 P11 P12 P2 P13 P14 P15 P16 3V P19 P20 GND'.split(' '),
    )
    expect(written.layoutVerified).toBeUndefined()
    // a version the part draws no differently, and no version at all, are the part as written
    expect(withPartVariant(written, 'v2')).toBe(written)
    expect(withPartVariant(written, null)).toBe(written)
    expect(bundledPartsFor(microbit.manifest)['bbc-microbit'].artSvg).toBe(written.artSvg)
  })
})

describe('a board on stock MicroPython with a flat filesystem', () => {
  test('the micro:bit says how it is identified and written to, and which module its settings need', () => {
    expect(toLinkDescriptor(microbit.manifest)).toEqual({
      board: 'bbc-microbit',
      name: 'BBC micro:bit',
      identity: 'uname',
      bannerPrefix: 'micro:bit',
      filesystem: 'flat',
      modules: ['spotpear_ble'],
    })
    // a SpotPear board answers spotpear_board.info() and has folders: its descriptor only names its settings' module
    expect(toLinkDescriptor(c3Manifest())).toEqual({
      board: 'spotpear-c3-minitv-144',
      name: 'SpotPear C3-1.44',
      identity: null,
      bannerPrefix: 'Spot',
      filesystem: null,
      modules: ['spotpear_settings'],
    })
    const { settings, ...noSettings } = c3Manifest()
    expect(settings).toHaveLength(2)
    expect(toLinkDescriptor(noSettings)).toBe(null)
  })

  test('the validator knows both properties', () => {
    const withConnection = (change) => {
      const manifest = clone(microbit.manifest)
      change(manifest.connection)
      return validateManifest(manifest).errors.map((e) => `${e.path}: ${e.message}`)
    }
    expect(withConnection(() => {})).toEqual([])
    expect(withConnection((c) => (c.filesystem = 'fat'))[0]).toMatch(/^manifest\.connection\.filesystem: /)
    expect(withConnection((c) => (c.probe.identity = 'banner'))[0]).toMatch(
      /^manifest\.connection\.probe\.identity: /,
    )
    expect(withConnection((c) => delete c.probe.bannerPrefix)).toEqual([
      'manifest.connection.probe.bannerPrefix: required when identity is "uname": it is what the board is known by',
    ])
  })
})

describe('firmware installed as a .hex through the DAPLink interface', () => {
  const errorsOf = (change) => {
    const manifest = clone(microbit.manifest)
    change(manifest.firmware)
    return validateManifest(manifest).errors.map((e) => `${e.path}: ${e.message}`)
  }
  const schema = new Ajv2020({ strict: false, allErrors: true }).compile(
    JSON.parse(fs.readFileSync(path.join(BOARDS_DIR, '../schema/manifest.schema.json'), 'utf8')),
  )
  const schemaAccepts = (change) => {
    const manifest = clone(microbit.manifest)
    change(manifest.firmware)
    return schema(manifest)
  }

  test('the micro:bit names one official .hex per version and a universal one', () => {
    const { firmware } = microbit.manifest
    expect(firmware.flasher).toBe('daplink')
    expect(firmware.images.map((image) => [image.name, image.usbBoardIds])).toEqual([
      ['v1', ['9900', '9901']],
      ['v2', ['9903', '9904', '9905', '9906']],
    ])
    // the images are the official builds: their checksums are the ones board-firmware/microbit/sources.json pins
    const sources = JSON.parse(
      fs.readFileSync(path.join(BOARDS_DIR, '../../../../board-firmware/microbit/sources.json'), 'utf8'),
    )
    expect(firmware.version).toBe(sources.version)
    expect(firmware.release).toBe(`fw-bbc-microbit-${sources.version}`)
    expect(firmware.images.map((image) => [image.url, image.size, image.sha256])).toEqual(
      sources.images.map((image) => [`firmware/${sources.version}/${image.file}`, image.size, image.sha256]),
    )
    expect(firmware.universal.url).toBe(`firmware/${sources.version}/${sources.universal.file}`)
    // every image is for a version the board has
    expect(firmware.images.map((image) => image.name).sort()).toEqual(
      boardVariants(microbit.manifest)
        .map((variant) => variant.id)
        .sort(),
    )
    expect(errorsOf(() => {})).toEqual([])
    expect(schemaAccepts(() => {})).toBe(true)
  })

  test('the descriptor keeps the list, with every URL resolved', () => {
    const { firmware } = microbit.manifest
    expect(toFirmwareDescriptor(microbit.manifest, 'static/boards/bbc-microbit/')).toEqual({
      version: firmware.version,
      board: 'bbc-microbit',
      release: firmware.release,
      flasher: 'daplink',
      images: firmware.images.map((image) => ({ ...image, url: `static/boards/bbc-microbit/${image.url}` })),
      universal: { ...firmware.universal, url: `static/boards/bbc-microbit/${firmware.universal.url}` },
      alternatives: firmware.alternatives.map((alternative) => ({
        ...alternative,
        images: alternative.images.map((image) => ({ ...image, url: `static/boards/bbc-microbit/${image.url}` })),
      })),
    })
  })

  test('the SpotPear firmware is an alternative for the V2, in a release of its own', () => {
    const [spotpear, ...others] = microbit.manifest.firmware.alternatives
    expect(others).toEqual([])
    expect(spotpear).toMatchObject({ id: 'spotpear', abi: 1, requires: ['v2'] })
    expect(spotpear.release).toBe(`fw-bbc-microbit-${spotpear.version}`)
    expect(spotpear.images.map((image) => [image.name, image.usbBoardIds])).toEqual([
      ['v2', ['9903', '9904', '9905', '9906']],
    ])
    // the ABI is the one of the function table the firmware is built with
    const table = fs.readFileSync(
      path.join(BOARDS_DIR, '../../../../tools/makecode-import/firmware/function-table.txt'),
      'utf8',
    )
    expect(Number(/^@abi (\d+)$/m.exec(table)[1])).toBe(spotpear.abi)
  })

  test('an alternative is checked like the default firmware', () => {
    const alternative = (change) => (f) => change(f.alternatives[0])
    expect(errorsOf(alternative((a) => (a.release = 'fw-bbc-microbit-spotpear')))).toEqual([
      'manifest.firmware.alternatives[0].release: expected "fw-bbc-microbit-2.1.2_spotpear3" (fw-<board id>-<version>)',
    ])
    expect(errorsOf(alternative((a) => (a.version = '2.1.2-spotpear1')))).toContain(
      "manifest.firmware.alternatives[0].version: may not hold '-' or '/'",
    )
    expect(errorsOf(alternative((a) => (a.images[0].url = 'firmware/1.1.1_2.1.2/x.hex')))).toEqual([
      "manifest.firmware.alternatives[0].images[0].url: expected a file in firmware/2.1.2_spotpear3/, where the release's files go",
    ])
    expect(errorsOf(alternative((a) => (a.requires = ['v3'])))).toEqual([
      'manifest.firmware.alternatives[0].requires[0]: "v3" is not one of the variants',
    ])
    expect(errorsOf(alternative((a) => (a.abi = 0)))[0]).toMatch(/^manifest\.firmware\.alternatives\[0\]\.abi: /)
    expect(errorsOf(alternative((a) => (a.images[0].addr = '0x0')))).toEqual([
      'manifest.firmware.alternatives[0].images[0].addr: unknown property (allowed: name, url, size, sha256, usbBoardIds)',
    ])
    expect(errorsOf(alternative((a) => a.images[0].usbBoardIds.push('9903')))).toEqual([
      'manifest.firmware.alternatives[0].images[0].usbBoardIds[4]: "9903" is another image\'s too',
    ])
    expect(errorsOf(alternative((a) => (a.channel = 'beta')))[0]).toMatch(
      /^manifest\.firmware\.alternatives\[0\]\.channel: unknown property/,
    )
    expect(errorsOf((f) => f.alternatives.push(clone(f.alternatives[0])))).toContain(
      'manifest.firmware.alternatives[1].id: duplicate alternative "spotpear"',
    )
    expect(errorsOf((f) => (f.alternatives = []))[0]).toMatch(/^manifest\.firmware\.alternatives: /)
    for (const change of [
      alternative((a) => (a.version = '2.1.2-spotpear1')),
      alternative((a) => delete a.release),
      alternative((a) => (a.abi = 0)),
      alternative((a) => delete a.images[0].sha256),
      alternative((a) => (a.images[0].addr = '0x0')),
      alternative((a) => (a.channel = 'beta')),
      (f) => (f.alternatives = []),
    ]) {
      expect(schemaAccepts(change)).toBe(false)
    }
  })

  test('a .hex has no flash offset and says which boards it is for', () => {
    expect(errorsOf((f) => (f.images[0].addr = '0x0'))).toEqual([
      'manifest.firmware.images[0].addr: unknown property (allowed: name, url, size, sha256, usbBoardIds)',
    ])
    expect(errorsOf((f) => delete f.images[1].usbBoardIds)).toEqual([
      'manifest.firmware.images[1].usbBoardIds: required',
    ])
    expect(errorsOf((f) => (f.images[1].usbBoardIds = []))[0]).toMatch(
      /^manifest\.firmware\.images\[1\]\.usbBoardIds: /,
    )
    expect(errorsOf((f) => (f.images[1].usbBoardIds = ['9903', 'V2']))).toEqual([
      'manifest.firmware.images[1].usbBoardIds[1]: expected four lower-case hex digits',
    ])
    expect(errorsOf((f) => f.images[1].usbBoardIds.push('9900'))).toEqual([
      'manifest.firmware.images[1].usbBoardIds[4]: "9900" is another image\'s too',
    ])
    expect(errorsOf((f) => (f.images = []))).toEqual([
      'manifest.firmware.images: required: one .hex per kind of board',
    ])
    expect(errorsOf((f) => (f.app = { addr: 0, url: 'a.bin' }))).toEqual([
      'manifest.firmware.app: not used with the daplink flasher: list `images`',
    ])
    expect(errorsOf((f) => (f.universal.md5 = 'x'))).toEqual([
      'manifest.firmware.universal.md5: unknown property (allowed: url, size, sha256)',
    ])
    expect(errorsOf((f) => (f.flasher = 'dfu'))[0]).toMatch(/^manifest\.firmware\.flasher: /)
    for (const change of [
      (f) => (f.images[0].addr = '0x0'),
      (f) => delete f.images[1].usbBoardIds,
      (f) => (f.images[1].usbBoardIds = ['V2']),
      (f) => (f.images = []),
      (f) => (f.flasher = 'dfu'),
    ]) {
      expect(schemaAccepts(change)).toBe(false)
    }
  })

  test('an esptool image keeps its offset, and has neither board ids nor a universal file', () => {
    const errors = (change) => {
      const manifest = c3Manifest()
      change(manifest.firmware)
      // the schema is asked about the firmware alone
      schema(manifest)
      const schemaAgrees = !(schema.errors ?? []).some((error) => error.instancePath.startsWith('/firmware'))
      return [validateManifest(manifest).errors.map((e) => `${e.path}: ${e.message}`), schemaAgrees]
    }
    expect(errors(() => {})).toEqual([[], true])
    expect(errors((f) => (f.flasher = 'esptool'))).toEqual([[], true])
    expect(errors((f) => (f.images[0].usbBoardIds = ['9900']))).toEqual([
      ['manifest.firmware.images[0].usbBoardIds: unknown property (allowed: name, addr, url, size, sha256)'],
      false,
    ])
    expect(errors((f) => (f.universal = { url: 'u.hex' }))).toEqual([
      ['manifest.firmware.universal: only with the daplink flasher'],
      false,
    ])
    expect(errors((f) => (f.alternatives = clone(microbit.manifest.firmware.alternatives)))).toEqual([
      ['manifest.firmware.alternatives: only with the daplink flasher'],
      false,
    ])
    expect(errors((f) => delete f.images[0].addr)).toEqual([['manifest.firmware.images[0].addr: required'], false])
  })
})

describe('validateManifest: variants and pin functions', () => {
  const errorsOf = (change) => {
    const manifest = clone(microbit.manifest)
    change(manifest)
    return validateManifest(manifest).errors.map((e) => `${e.path}: ${e.message}`)
  }

  test('the micro:bit manifest is valid', () => {
    expect(errorsOf(() => {})).toEqual([])
  })

  test('a variant names pins of the board, once each', () => {
    expect(errorsOf((m) => m.variants[0].pins.push({ name: 'P17', function: 'x' }))).toEqual([
      'manifest.variants[0].pins[5].name: "P17" is not a pin of this board',
    ])
    expect(errorsOf((m) => m.variants[0].pins.push({ name: 'P3', function: 'x' }))).toEqual([
      'manifest.variants[0].pins[5].name: "P3" is listed twice',
    ])
  })

  test('ids are kebab-case and unique; a name is required; unknown keys and features are refused', () => {
    expect(errorsOf((m) => (m.variants[1].id = 'v2'))).toEqual(['manifest.variants[1].id: duplicate variant "v2"'])
    expect(errorsOf((m) => (m.variants[1].id = 'V1'))[0]).toMatch(/^manifest\.variants\[1\]\.id: /)
    expect(errorsOf((m) => delete m.variants[0].name)[0]).toMatch(/^manifest\.variants\[0\]\.name: /)
    expect(errorsOf((m) => (m.variants[0].firmware = {}))[0]).toMatch(/^manifest\.variants\[0\]/)
    expect(errorsOf((m) => (m.variants[0].features = ['loudness']))[0]).toMatch(
      /^manifest\.variants\[0\]\.features\[0\]: unknown feature "loudness"/,
    )
    expect(errorsOf((m) => (m.variants = []))[0]).toMatch(/^manifest\.variants: /)
  })

  test('`without` names a module or one function of a module', () => {
    expect(errorsOf((m) => (m.variants[1].without = ['microphone', 'microbit.set_volume']))).toEqual([
      'manifest.variants[1].lacks[0].without[1]: "speaker" is not in the version\'s without',
      'manifest.variants[1].lacks[0].without[2]: "pin_logo" is not in the version\'s without',
    ])
    expect(
      errorsOf((m) => {
        m.variants[1].without = ['microphone', 'microbit.set_volume']
        m.variants[1].lacks[0].without = ['microphone']
      }),
    ).toEqual([])
    expect(
      errorsOf((m) => {
        m.variants[1].without = ['a.b.c']
        delete m.variants[1].lacks
      }),
    ).toEqual(['manifest.variants[1].without[0]: expected "module" or "module.function"'])
  })

  test('a pin the board uses itself says so with true or false, and says what for', () => {
    expect(errorsOf((m) => (m.pins[5].usedByBoard = 'yes'))[0]).toMatch(/^manifest\.pins\[5\]\.usedByBoard: /)
    expect(errorsOf((m) => (m.pins[0].usedByBoard = true))).toEqual([
      'manifest.pins[0].usedByBoard: say in "function" what the board uses the pin for',
    ])
    expect(errorsOf((m) => (m.pins[0].usedByBoard = false))).toEqual([])
  })
  test("a pin's function is a text", () => {
    expect(errorsOf((m) => (m.pins[0].function = 3))[0]).toMatch(/^manifest\.pins\[0\]\.function: /)
  })

  const schema = new Ajv2020({ strict: false, allErrors: true }).compile(
    JSON.parse(fs.readFileSync(path.join(BOARDS_DIR, '../schema/manifest.schema.json'), 'utf8')),
  )
  const both = (change) => {
    const manifest = clone(microbit.manifest)
    change(manifest)
    return [validateManifest(manifest).errors.map((e) => `${e.path}: ${e.message}`), schema(manifest)]
  }
  test("a version's facts are its memory in bytes, and it may say how it looks", () => {
    expect(microbit.manifest.variants.map((v) => [v.id, v.facts])).toEqual([
      ['v2', { ram: 131072, flash: 524288 }],
      ['v1', { ram: 16384, flash: 262144 }],
    ])
    expect(microbit.manifest.variants.map((v) => v.looks)).toEqual([
      'Gold touch logo on the front. Notches along the edge.',
      'Plain gold edge. No gold logo on the front.',
    ])
    expect(both(() => {})).toEqual([[], true])
    expect(both((m) => (m.variants[0].facts = { ram: 1 }))).toEqual([[], true])
    expect(both((m) => (m.variants[0].facts = { cpu: 64 }))).toEqual([
      ['manifest.variants[0].facts.cpu: unknown property (allowed: ram, flash)'],
      false,
    ])
    expect(both((m) => (m.variants[0].facts = { ram: 1.5 }))).toEqual([
      ['manifest.variants[0].facts.ram: expected an integer'],
      false,
    ])
    expect(both((m) => (m.variants[0].looks = 3))).toEqual([['manifest.variants[0].looks: expected a string'], false])
  })
  test('every LED column says how to free it, on both versions', () => {
    const remedy = 'Turn the LED display off with display.off() to use this pin.'
    for (const id of ['v1', 'v2']) {
      const pins = withVariant(microbit.manifest, id).pins
      const columns = pins.filter((pin) => pin.function?.startsWith('LED Col'))
      expect(columns.length, id).toBe(id === 'v1' ? 6 : 5)
      for (const pin of pins)
        expect([id, pin.name, pin.remedy]).toEqual([id, pin.name, columns.includes(pin) ? remedy : undefined])
    }
    expect(both((m) => (m.pins[0].remedy = 'Unplug it.'))).toEqual([[], true])
    expect(both((m) => (m.pins[0].remedy = 1))).toEqual([['manifest.pins[0].remedy: expected a string'], false])
  })
})
