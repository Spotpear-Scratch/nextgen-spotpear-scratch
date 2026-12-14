/**
 * The bundled wiring catalogue: every part.yaml and rule set loads, boards take their pin facts from their
 * manifest, and parts only use roles, tags and packs that exist.
 */
import { describe, expect, test } from 'vitest'
import {
  bundledRules,
  checkConnection,
  layoutPart,
  loadBundledBoards,
  loadBundledPacks,
  loadBundledParts,
  loadBundledRuleSets,
} from '../src/index.ts'

const parts = loadBundledParts()
const rules = bundledRules()

describe('bundled parts', () => {
  test('the catalogue has the boards with pads and the first parts', () => {
    expect(Object.keys(parts).sort()).toEqual([
      'bmp280-aht20',
      'breadboard-rails',
      'button',
      'buzzer',
      'ds18b20',
      'led',
      'neopixel',
      'servo',
      'spotpear-c3-minitv-144',
      'spotpear-s3-lcd-128-box',
    ])
  })
  test('a board pin takes its GPIO, firmware id, capabilities and note from the manifest', () => {
    const c3 = parts['spotpear-c3-minitv-144']
    expect(c3.pins.IO7).toMatchObject({ gpio: 7, firmwareId: 5, volts: 3.3, tolerates: 3.6 })
    expect(c3.pins.IO1.caps).toContain('adc')
    expect(c3.pins.IO21.note).toMatch(/ROM bootloader/)
    expect(c3.pins['3V3']).toEqual({ id: '3V3', label: '3V3', type: 'power-out', volts: 3.3 })
  })
  test('every board pin of a manifest is a pad of the board part', () => {
    for (const board of loadBundledBoards()) {
      const part = parts[board.id]
      if (!part) continue
      for (const pin of board.manifest.pins ?? [])
        expect(part.pins[pin.name], `${board.id} ${pin.name}`).toBeDefined()
    }
  })
  test('roles, tags and packs that parts name exist, and every part can be drawn', () => {
    const packs = loadBundledPacks().map((p) => p.id)
    for (const part of Object.values(parts)) {
      if (part.pack) expect(packs, part.id).toContain(part.pack)
      for (const pin of Object.values(part.pins)) {
        if (pin.role) expect(Object.keys(rules.signals), `${part.id} ${pin.id}`).toContain(pin.role)
        for (const tag of pin.tags ?? []) expect(Object.keys(rules.tags), `${part.id} ${pin.id}`).toContain(tag)
      }
      expect(Object.keys(layoutPart(part).pins).sort()).toEqual(Object.keys(part.pins).sort())
    }
  })
})

describe('bundled rules', () => {
  test('the electrical set is the default', () => {
    expect(Object.keys(loadBundledRuleSets())).toEqual(['electrical'])
    expect(rules.id).toBe('electrical')
  })
  test('on the MiniTV: 5 V into the sensor is refused, a servo signal on IO21 is allowed with a remark', () => {
    const d = {
      version: 1,
      parts: [
        { id: 'board', part: 'spotpear-c3-minitv-144', name: 'MiniTV', x: 0, y: 0 },
        { id: 'env', part: 'bmp280-aht20', name: 'Sensor', x: 10, y: 0 },
        { id: 'servo', part: 'servo', name: 'Servo', x: 10, y: 10 },
      ],
      wires: [],
    }
    const hot = checkConnection(d, parts, rules, { from: 'board:5V', to: 'env:VCC' })
    expect(hot.allowed).toBe(false)
    expect(hot.verdicts[0].message).toBe('MiniTV 5V puts 5 V on this wire, but Sensor VCC only tolerates 3.6 V.')
    const boot = checkConnection(d, parts, rules, { from: 'servo:SIG', to: 'board:IO21' })
    expect(boot.allowed).toBe(true)
    expect(boot.verdicts[0].code).toBe('CONSOLE-PIN')
    expect(checkConnection(d, parts, rules, { from: 'servo:V+', to: 'board:5V' })).toEqual({
      allowed: true,
      verdicts: [],
    })
  })
})
