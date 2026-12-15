import { describe, expect, test } from 'vitest'
import {
  boardOfOpcode,
  boardOpcodes,
  getBundledBoard,
  markOtherBoards,
  matchingBlocks,
  missingOpcodes,
  movePinValue,
} from '../src/index.ts'
import { clone } from './helpers.js'

const side = (id) => {
  const board = getBundledBoard(id)
  return { deviceId: board.manifest.deviceId, blocks: board.blocks, manifest: board.manifest }
}
const c3 = side('spotpear-c3-minitv-144')
const box = side('spotpear-s3-lcd-128-box')
const amoled = side('spotpear-s3-amoled-143')
const microbit = side('bbc-microbit')

describe('matchingBlocks (docs/design-board-switch.md decision 2)', () => {
  test('the shared block sets move between the ESP32 boards, with their menu shadows', () => {
    const { opcodes, pinArguments, pinShadows } = matchingBlocks(c3, box)
    expect(opcodes.get('spotpear_pin_setDigitalOutput')).toBe('spotpears3box_pin_setDigitalOutput')
    expect(opcodes.get('spotpear_display_drawCircle')).toBe('spotpears3box_display_drawCircle')
    expect(opcodes.get('spotpear_console_consolePrint')).toBe('spotpears3box_console_consolePrint')
    expect(opcodes.get('spotpear_pin_menu_pins')).toBe('spotpears3box_pin_menu_pins')
    expect(pinArguments.get('spotpear_pin_setDigitalOutput')).toEqual(['PIN'])
    expect(pinShadows.get('spotpear_pin_menu_pins')).toBe('pins')
    expect(pinArguments.has('spotpear_console_consolePrint')).toBe(false)
  })

  test('the start hat always moves; other hats only when identical', () => {
    expect(matchingBlocks(c3, microbit).opcodes.get('event_whenspotpearbegin')).toBe('event_whenbbcmicrobitbegin')
    // the C3's button hat reads a menu item, the micro:bit's another API: not the same block
    expect(matchingBlocks(c3, microbit).opcodes.has('event_whenspotpearbuttonpressed')).toBe(false)
    const s3 = matchingBlocks(box, amoled).opcodes
    expect(s3.get('event_whenspotpears3boxbuttonpressed')).toBe('event_whenspotpears3amoledbuttonpressed')
    expect(s3.get('event_whenspotpears3boxgesture')).toBe('event_whenspotpears3amoledgesture')
  })

  test('the BOX and the AMOLED share their own blocks; the AMOLED has no pin category', () => {
    const { opcodes } = matchingBlocks(box, amoled)
    const own = box.blocks.categories
      .filter((c) => amoled.blocks.categories.some((o) => o.id === c.id))
      .flatMap((c) => c.blocks.filter((b) => typeof b === 'object').map((b) => `spotpears3box_${c.id}_${b.opcode}`))
    expect(own.length).toBeGreaterThan(40)
    own.forEach((opcode) => expect(opcodes.has(opcode)).toBe(true))
    expect(opcodes.has('spotpears3box_pin_setDigitalOutput')).toBe(false)
  })

  test('a look-alike does not move: same words, other Python', () => {
    const { opcodes } = matchingBlocks(c3, microbit)
    expect(opcodes.has('spotpear_wireless_sendWirelessMessage')).toBe(false)
    expect(opcodes.has('spotpear_display_showImage')).toBe(false)
    expect(opcodes.get('spotpear_console_consolePrint')).toBe('bbcmicrobit_console_consolePrint')
  })

  test('a changed menu stops a block from moving', () => {
    const changed = clone(box)
    const pin = changed.blocks.categories.find((c) => c.id === 'pin')
    pin.menus.level = { items: [{ text: 'on', value: 'on' }] }
    const { opcodes } = matchingBlocks(c3, changed)
    expect(opcodes.has('spotpear_pin_setDigitalOutput')).toBe(false)
    expect(opcodes.has('spotpear_pin_readDigitalPin')).toBe(true)
  })

  test('a block whose palette default differs still moves; one whose argument type differs does not', () => {
    expect(matchingBlocks(box, amoled).opcodes.get('spotpears3box_display_show')).toBe(
      'spotpears3amoled_display_show',
    )
    const retyped = clone(amoled)
    retyped.blocks.categories
      .find((c) => c.id === 'display')
      .blocks.find((b) => b.opcode === 'show').arguments.X.type = 'string'
    expect(matchingBlocks(box, retyped).opcodes.has('spotpears3box_display_show')).toBe(false)
  })

  test('a note on a block does not stop it from moving', () => {
    const noted = clone(box)
    const block = noted.blocks.categories.find((c) => c.id === 'console').blocks[0]
    block.notes = 'written differently'
    expect(matchingBlocks(c3, noted).opcodes.has('spotpear_console_consolePrint')).toBe(true)
  })
})

describe('boardOfOpcode', () => {
  const ids = ['spotpear', 'spotpears3box', 'spotpears3amoled', 'bbcmicrobit']
  test('blocks, menu shadows and hats are told apart by the longest device id', () => {
    expect(boardOfOpcode('spotpear_pin_setDigitalOutput', ids)).toBe('spotpear')
    expect(boardOfOpcode('spotpears3box_pin_menu_pins', ids)).toBe('spotpears3box')
    expect(boardOfOpcode('event_whenspotpears3amoledbegin', ids)).toBe('spotpears3amoled')
    expect(boardOfOpcode('event_whenspotpearbegin', ids)).toBe('spotpear')
    expect(boardOfOpcode('motion_movesteps', ids)).toBe(null)
    expect(boardOfOpcode('event_whenflagclicked', ids)).toBe(null)
  })
})

describe('movePinValue (decision 4)', () => {
  const idOf = (manifest, name) => {
    const index = manifest.pins.findIndex((p) => p.name === name)
    return String(manifest.pins[index].id ?? index)
  }
  test('a pin goes where its wire went', () => {
    const pads = new Map([['IO6', 'P1']])
    expect(movePinValue(idOf(c3.manifest, 'IO6'), c3.manifest, microbit.manifest, pads, new Set(['IO6']))).toEqual({
      value: idOf(microbit.manifest, 'P1'),
      moved: true,
    })
  })
  // no two bundled boards share a pin name: a BOX whose P14 is called IO6 stands in for one that does
  const renamed = clone(box.manifest)
  renamed.pins.find((p) => p.name === 'P14').name = 'IO6'
  test('a pin no wire used goes to the pin of the same name', () => {
    expect(movePinValue(idOf(c3.manifest, 'IO6'), c3.manifest, renamed, new Map(), new Set())).toEqual({
      value: idOf(renamed, 'IO6'),
      moved: true,
    })
  })
  test('a pin that cannot move is written as its old name, which no board has as a value', () => {
    expect(movePinValue(idOf(c3.manifest, 'IO6'), c3.manifest, microbit.manifest, new Map(), new Set())).toEqual({
      value: 'IO6',
      moved: false,
    })
    // a wired pin whose wire did not move does not fall back to the same name
    expect(movePinValue(idOf(c3.manifest, 'IO6'), c3.manifest, renamed, new Map(), new Set(['IO6']))).toEqual({
      value: 'IO6',
      moved: false,
    })
  })
})

describe('markOtherBoards (decision 3)', () => {
  test("another board's blocks are missing, with the board they are from; the report's own blocks stay", () => {
    const report = { blocks: { bbcmicrobit_console_consolePrint: { state: 'ok' } } }
    const others = [
      { id: 'spotpear-c3-minitv-144', deviceId: 'spotpear', name: 'SpotPear C3-1.44', blocks: c3.blocks },
    ]
    const marked = markOtherBoards(report, 'BBC micro:bit', others)
    expect(marked.blocks.bbcmicrobit_console_consolePrint).toEqual({ state: 'ok' })
    expect(marked.blocks.spotpear_pin_setDigitalOutput.state).toBe('missing')
    expect(marked.blocks.event_whenspotpearbegin.state).toBe('missing')
    expect(marked.blocks.spotpear_pin_setDigitalOutput.reasons[0].text).toBe(
      'Not on the BBC micro:bit: this block is from the SpotPear C3-1.44. Replace it or delete it.',
    )
    expect(missingOpcodes(marked, ['spotpear_pin_setDigitalOutput', 'bbcmicrobit_console_consolePrint'])).toEqual([
      'spotpear_pin_setDigitalOutput',
    ])
    expect(boardOpcodes('spotpear', c3.blocks)).toContain('event_whenspotpearbuttonpressed')
  })
})
