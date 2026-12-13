import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  engineItems,
  getBundledBoard,
  manifestEngines,
  projectPlaceholder,
  resolveMenuItems,
  toDeviceInfo,
  toFirmwareDescriptor,
  toLibraryInfo,
  vmArgumentType,
} from '../src/index.ts'
import { c3Blocks, c3Manifest, HERE } from './helpers.js'

/**
 * The C3's getInfo() snapshot. It used to be the old hard-coded device's (openblock-vm's spotpear.js); since the
 * retarget to the board's own API (pins as inputs listing the manifest's pins, `readAnalogPin`) it is the
 * catalogue's own output, regenerated on purpose.
 */
const snapshot = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'spotpear-c3-getinfo.json'), 'utf8'))

describe('toDeviceInfo', () => {
  test('the data-driven C3 deep-equals its getInfo() snapshot', () => {
    expect(toDeviceInfo(c3Manifest(), c3Blocks())).toEqual(snapshot)
  })

  test("a pin menu whose declared default is not one of the board's pins opens on the first pin (decision 9)", () => {
    const [pin] = toDeviceInfo(c3Manifest(), c3Blocks())
    const byOpcode = Object.fromEntries(pin.blocks.filter((b) => b !== '---').map((b) => [b.opcode, b]))
    // the common pin blocks declare "0", which no C3 pin has: the palette opens on IO1 (id 1)
    expect(byOpcode.setDigitalOutput.arguments.PIN.defaultValue).toBe('1')
    expect(byOpcode.setPwmOutput.arguments.PIN.defaultValue).toBe('1')
    expect(byOpcode.readDigitalPin.arguments.PIN.defaultValue).toBe('1')
    // no touch pin on the C3: the menu only has its "none" placeholder, so the declared default stays
    expect(byOpcode.pinTouched.arguments.PIN.defaultValue).toBe('0')
    // other menus are left alone
    expect(byOpcode.setDigitalOutput.arguments.LEVEL.defaultValue).toBe('1')
  })

  test('menus with a source list the manifest pins, filtered by capability', () => {
    const [pin] = toDeviceInfo(c3Manifest(), c3Blocks())
    expect(pin.menus.pins).toEqual({
      acceptReporters: true,
      items: [
        { text: 'IO1', value: '1' },
        { text: 'IO6', value: '2' },
        { text: 'IO7', value: '5' },
        { text: 'IO20', value: '4' },
        { text: 'IO21', value: '3' },
      ],
    })
    // The C3 has no touch pads: the source yields nothing and the menu offers "none" (a dropdown cannot be empty).
    expect(pin.menus.touchPins.items).toEqual([{ text: 'none', value: '' }])
    const manifest = c3Manifest()
    manifest.pins = [{ name: 'D7' }]
    expect(toDeviceInfo(manifest, c3Blocks())[0].menus.pins.items).toEqual([{ text: 'D7', value: '0' }])
    expect(toDeviceInfo(manifest, c3Blocks())[0].menus.touchPins.items).toEqual([{ text: 'none', value: '' }])
  })

  test('engine menus list #1..#count, sound outputs by protocol, declared items after the sourced ones', () => {
    const categories = toDeviceInfo(c3Manifest(), c3Blocks())
    const engines = categories.find((c) => c.id === 'engines')
    expect(engines.menus.i2cEngines.items).toEqual([
      { text: '#1', value: '1' },
      { text: '#2', value: '2' },
      { text: '#3', value: '3' },
    ])
    expect(engines.menus.uartEngines.items.map((i) => i.value)).toEqual(['1', '2'])
    expect(engines.menus.pwmPins.items.map((i) => i.text)).toEqual(['IO1', 'IO6', 'IO7', 'IO20', 'IO21'])
    expect(engines.menus.spiPinsOrNone.items.at(-1)).toEqual({ text: 'none', value: 'None' })
    // `engines:audio:enabled`: statically only the outputs that exist without an enable block (the C3 has none).
    const sound = categories.find((c) => c.id === 'sound')
    expect(sound.menus.outputs.items).toEqual([{ text: 'no sound output enabled', value: '' }])
    expect(resolveMenuItems(c3Manifest(), { source: 'engines:audio' })).toEqual([
      { text: 'buzzer #1', value: 'buzzer:1' },
      { text: 'buzzer #2', value: 'buzzer:2' },
      { text: 'pdm #1', value: 'pdm:1' },
    ])
    expect(engines.menus.anyPinsOrNone.items.at(-1)).toEqual({ text: 'none', value: 'None' })
    expect(engines.menus.pdmEngines.items).toEqual([{ text: '#1', value: '1' }])
    const manifest = c3Manifest()
    delete manifest.engines
    expect(toDeviceInfo(manifest, c3Blocks()).find((c) => c.id === 'engines').menus.i2cEngines.items).toEqual([
      { text: 'none', value: '' },
    ])
  })

  test('item python texts are not part of the palette', () => {
    const sensor = toDeviceInfo(c3Manifest(), c3Blocks()).find((c) => c.id === 'sensor')
    expect(sensor.menus.keys.items).toEqual([
      { text: 'K1', value: 'a' },
      { text: 'K2', value: 'b' },
    ])
    // the event dropdown: a debounced change of state, pressed by default (projects saved before it)
    expect(sensor.menus.events.items).toEqual([
      { text: 'pressed', value: 'pressed' },
      { text: 'released', value: 'released' },
    ])
    expect(sensor.blocks.find((b) => b.opcode === 'buttonIsPressed').arguments.EVENT.defaultValue).toBe('pressed')
  })

  test('the same from the bundled index, and every call returns fresh objects', () => {
    const c3 = getBundledBoard('spotpear-c3-minitv-144')
    const a = toDeviceInfo(c3.manifest, c3.blocks)
    const b = toDeviceInfo(c3.manifest, c3.blocks)
    expect(a).toEqual(snapshot)
    expect(a).not.toBe(b)
    expect(a[0].blocks[0]).not.toBe(b[0].blocks[0])
  })

  test('argument type mapping', () => {
    expect(vmArgumentType({ type: 'number', min: 0, max: 255 })).toBe('uint8_number')
    expect(vmArgumentType({ type: 'number', min: 0, max: 1023 })).toBe('uint10_number')
    expect(vmArgumentType({ type: 'number' })).toBe('number')
    expect(vmArgumentType({ type: 'menu', menu: 'x' })).toBe('string')
    expect(vmArgumentType({ type: 'boolean' })).toBe('Boolean')
    expect(vmArgumentType({ type: 'matrix16x16' })).toBe('matrix16x16')
  })

  test('example-blink converts with the menu type as a string input', () => {
    const blink = getBundledBoard('example-blink')
    const [category] = toDeviceInfo(blink.manifest, blink.blocks)
    expect(category.id).toBe('blink')
    expect(category.blocks[0]).toEqual({
      opcode: 'setLED',
      text: 'turn LED [STATE]',
      blockType: 'command',
      arguments: { STATE: { type: 'string', menu: 'ledState', defaultValue: '1' } },
    })
    expect(category.blocks[2]).toBe('---')
    expect(category.blocks[3].blockType).toBe('Boolean')
    expect(Object.keys(category.menus)).toEqual(['ledState', 'keys'])
  })
})

describe('toFirmwareDescriptor', () => {
  test('flattens the image list and resolves URLs', () => {
    // The version and flash parameters are whatever board-firmware staged last; the shape is what is checked.
    const { firmware } = c3Manifest()
    const flash = {}
    for (const key of ['built', 'chip', 'flashSize', 'flashMode', 'flashFreq'])
      if (firmware[key] !== undefined) flash[key] = firmware[key]
    // each image keeps its size and sha256 (the flasher checks the download); the path holds the version
    const image = (name) => {
      const entry = firmware.images.find((i) => i.name === name)
      return { url: `static/boards/spotpear-c3-minitv-144/${entry.url}`, size: entry.size, sha256: entry.sha256 }
    }
    expect(firmware.images[2].url).toBe(`firmware/${firmware.version}/micropython.bin`)
    expect(toFirmwareDescriptor(c3Manifest(), 'static/boards/spotpear-c3-minitv-144/')).toEqual({
      version: firmware.version,
      board: 'spotpear-c3-minitv-144',
      apiVersion: firmware.apiVersion,
      release: firmware.release,
      recovery: ['reset-pulse', 'reacquire'],
      ...flash,
      bootloader: { addr: 0x0, ...image('bootloader') },
      partitionTable: { addr: 0x8000, ...image('partitionTable') },
      app: { addr: 0x10000, ...image('app') },
    })
  })

  test('accepts the older per-image shape and numeric addresses', () => {
    const manifest = c3Manifest()
    manifest.firmware = { version: 'v', flashMode: 'dio', app: { addr: 65536, url: 'app.bin' } }
    expect(toFirmwareDescriptor(manifest, 'https://b.test/x/manifest.json')).toEqual({
      version: 'v',
      board: 'spotpear-c3-minitv-144',
      recovery: ['reset-pulse', 'reacquire'],
      flashMode: 'dio',
      app: { addr: 65536, url: 'https://b.test/x/app.bin' },
    })
  })

  test('null without firmware', () => {
    const manifest = c3Manifest()
    delete manifest.firmware
    expect(toFirmwareDescriptor(manifest, 'x/')).toBeNull()
  })
})

describe('toLibraryInfo', () => {
  test('C3', () => {
    expect(toLibraryInfo(c3Manifest())).toEqual({
      deviceId: 'spotpear',
      boardId: 'spotpear-c3-minitv-144',
      type: 'spotpear',
      name: 'SpotPear C3-1.44',
      pnpidList: ['USB\\VID_303A&PID_1001'],
      serialConfig: { baudRate: 115200, dataBits: 8, stopBits: 1 },
      programMode: ['upload'],
    })
  })
})

describe('menus filled at run time (TODO 27, 66)', () => {
  test('engines:<protocol>:enabled lists the instances that exist without an enable block, else a placeholder', () => {
    const engines = toDeviceInfo(c3Manifest(), c3Blocks()).find((c) => c.id === 'engines')
    // The C3's I2C #1 is implicit; UART, SPI and PWM need an enable block.
    expect(engines.menus.i2cEnabled.items).toEqual([{ text: '#1', value: '1' }])
    expect(engines.menus.uartEnabled.items).toEqual([{ text: 'enable UART #n first', value: '' }])
    expect(engines.menus.pwmEnabled.items).toEqual([{ text: 'enable PWM #n first', value: '' }])
    // The enable blocks keep every instance of the manifest.
    expect(engines.menus.uartEngines.items.map((i) => i.value)).toEqual(['1', '2'])
    const builtin = c3Manifest()
    builtin.engines = { codec: { count: 1, audio: true, sampled: true, builtin: true }, uart: { count: 2 } }
    expect(resolveMenuItems(builtin, { source: 'engines:audio:enabled' })).toEqual([
      { text: 'codec #1', value: 'codec:1' },
    ])
    expect(resolveMenuItems(builtin, { source: 'engines:codec:enabled' })).toEqual([{ text: '#1', value: '1' }])
    expect(
      resolveMenuItems(builtin, { source: 'engines:uart:enabled', items: [{ text: 'any', value: '0' }] }),
    ).toEqual([
      { text: 'enable UART #n first', value: '' },
      { text: 'any', value: '0' },
    ])
  })

  test('engineItems: from the instances that exist, sorted, with the placeholder', () => {
    const existing = [
      { protocol: 'uart', n: 2 },
      { protocol: 'i2c', n: 1 },
      { protocol: 'uart', n: 1 },
      { protocol: 'buzzer', n: 1 },
      { protocol: 'pdm', n: 1 },
    ]
    expect(engineItems('uart', existing)).toEqual([
      { text: '#1', value: '1' },
      { text: '#2', value: '2' },
    ])
    expect(engineItems('spi', existing)).toEqual([{ text: 'enable SPI #n first', value: '' }])
    expect(engineItems('audio', existing, c3Manifest())).toEqual([
      { text: 'buzzer #1', value: 'buzzer:1' },
      { text: 'pdm #1', value: 'pdm:1' },
    ])
    expect(engineItems('audio', [{ protocol: 'i2c', n: 1 }], c3Manifest())).toEqual([
      { text: 'no sound output enabled', value: '' },
    ])
    expect(manifestEngines(c3Manifest())).toEqual([{ protocol: 'i2c', n: 1 }])
  })

  test('project:<kind> menus carry a placeholder in the static catalogue; the editor fills them', () => {
    const categories = toDeviceInfo(c3Manifest(), c3Blocks())
    const sprites = categories.find((c) => c.id === 'sprites')
    expect(sprites.menus.projectSprites).toEqual({
      acceptReporters: true,
      items: [{ text: '(no sprites)', value: '' }],
    })
    expect(sprites.menus.projectCostumes.items).toEqual([{ text: '(no costumes)', value: '' }])
    expect(categories.find((c) => c.id === 'sound').menus.projectSounds.items).toEqual([
      { text: '(no sounds)', value: '' },
    ])
    expect(projectPlaceholder('sounds')).toEqual({ text: '(no sounds)', value: '' })
    // The name arguments are menu-backed string inputs (a variable can be dropped on them).
    const create = sprites.blocks.find((b) => b.opcode === 'createSprite')
    expect(create.arguments.NAME).toMatchObject({ menu: 'projectSprites', defaultValue: 'Sprite1' })
    expect(create.arguments.COSTUME).toMatchObject({ menu: 'projectCostumes' })
  })
})
