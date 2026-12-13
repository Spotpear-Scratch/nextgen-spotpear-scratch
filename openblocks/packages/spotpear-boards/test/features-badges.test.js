/**
 * The feature vocabulary (docs section 5), the glyphs and badges, and their validation in manifests and packs.
 */
import { describe, expect, test } from 'vitest'
import {
  BADGE_FIELD,
  badgeDataUrl,
  badgeStateOf,
  badgeSvg,
  BOARD_INFO_FEATURES,
  capabilityFeaturesOf,
  FEATURE_GLYPHS,
  FEATURES,
  featureGlyph,
  featureGlyphDataUrl,
  isBoardFeature,
  loadBundledBoards,
  PACK_FEATURES,
  validateManifest,
  validatePack,
  withCapabilityFields,
} from '../src/index.ts'
import { c3Manifest, clone } from './helpers.js'

describe('the feature vocabulary', () => {
  test('is the design list, and PACK_FEATURES is the same list', () => {
    expect(FEATURES).toEqual([
      'gpio',
      'pwm',
      'adc',
      'dac',
      'touch',
      'i2c',
      'i3c',
      'spi',
      'uart',
      'onewire',
      'i2s',
      'sd',
      'usb',
      'wifi',
      'ble',
      'display',
      'audio-out',
      'audio-in',
      'battery',
    ])
    expect(PACK_FEATURES).toBe(FEATURES)
  })

  test('every feature has a 16x16 monochrome glyph', () => {
    for (const feature of FEATURES) {
      const svg = featureGlyph(feature)
      expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 16 16" width="16" height="16"/)
      expect(svg).toContain('stroke="currentColor"')
      expect(svg).not.toMatch(/#[0-9a-f]{3,6}/i)
      expect(featureGlyphDataUrl(feature)).toMatch(/^data:image\/svg\+xml;charset=utf-8,/)
      expect(decodeURIComponent(featureGlyphDataUrl(feature, '#123456'))).toContain('#123456')
    }
    expect(Object.keys(FEATURE_GLYPHS).sort()).toEqual([...FEATURES].sort())
    expect(() => featureGlyph('laser')).toThrow(/no glyph for feature "laser"/)
  })

  test('manifests accept capabilities, the firmware words and informational descriptors', () => {
    for (const f of [
      'i2c',
      'display-128x128',
      'buttons-2',
      'fat-vfs',
      'ble-direct',
      'display-1.44-tft',
      ...BOARD_INFO_FEATURES,
    ]) {
      expect(isBoardFeature(f), f).toBe(true)
    }
    for (const f of ['iic', 'laser', 'Display', 'audio']) expect(isBoardFeature(f), f).toBe(false)
    const manifest = clone(c3Manifest())
    manifest.features = ['i2c', 'iic']
    const result = validateManifest(manifest)
    expect(result.ok).toBe(false)
    expect(result.errors[0].path).toBe('manifest.features[1]')
    expect(result.errors[0].message).toMatch(/unknown feature "iic"/)
  })

  test('capabilityFeaturesOf keeps vocabulary order and drops the rest', () => {
    expect(capabilityFeaturesOf(['fat-vfs', 'ble', 'i2c', 'pins-4', 'i2c', 'gpio'])).toEqual(['gpio', 'i2c', 'ble'])
    expect(capabilityFeaturesOf(null)).toEqual([])
  })

  test('the bundled manifests declare what their firmware reports plus the internal-bus features', () => {
    const c3 = loadBundledBoards().find((b) => b.id === 'spotpear-c3-minitv-144')
    expect(capabilityFeaturesOf(c3.manifest.features)).toEqual([
      'gpio',
      'pwm',
      'adc',
      'i2c',
      'spi',
      'uart',
      'onewire',
      'wifi',
      'ble',
    ])
    expect(c3.manifest.features).not.toContain('touch')
    expect(c3.manifest.buses.i2c[0]).toMatchObject({ bus: 0, sda: 6, scl: 7 })
    expect(c3.manifest.buses.onewire.pins).toEqual([1, 6, 7, 21, 20])
    const s3 = loadBundledBoards().find((b) => b.id === 'spotpear-s3-amoled-143')
    expect(capabilityFeaturesOf(s3.manifest.features)).toEqual([
      'touch',
      'i2c',
      'i2s',
      'wifi',
      'ble',
      'audio-out',
      'audio-in',
      'battery',
    ])
    expect(s3.manifest.buses.i2c[0].internal).toBe(true)
    expect(s3.manifest.buses.i2c[0].devices.map((d) => d.addr)).toEqual(['0x15', '0x18', '0x40'])
  })

  test('buses are validated', () => {
    const bad = (buses) => {
      const manifest = clone(c3Manifest())
      manifest.buses = buses
      return validateManifest(manifest)
    }
    expect(bad({ i2c: [{ bus: 0, sda: 6, scl: 7 }], onewire: { pins: [1] } }).ok).toBe(true)
    expect(bad({ can: [] }).errors[0].path).toBe('manifest.buses.can')
    expect(bad({ i2c: [{ sda: 6 }] }).errors[0]).toEqual({ path: 'manifest.buses.i2c[0].bus', message: 'required' })
    expect(bad({ i2c: [{ bus: 0, devices: [{ addr: 'x15', name: 'touch' }] }] }).errors[0].path).toBe(
      'manifest.buses.i2c[0].devices[0].addr',
    )
    expect(bad({ onewire: { pins: ['1'] } }).errors[0].path).toBe('manifest.buses.onewire.pins[0]')
  })

  test('packs: features from the vocabulary, family only on OneWire peripherals', () => {
    const pack = (peripherals, features = ['onewire']) => ({
      packVersion: 1,
      id: 'p',
      name: 'P',
      boards: ['*'],
      requires: { features },
      peripherals,
      blocks: 'blocks.json',
    })
    expect(validatePack(pack([{ id: 'ds', name: 'DS18B20', bus: 'onewire', family: '0x28' }])).ok).toBe(true)
    const wrongBus = validatePack(pack([{ id: 'bmp', name: 'BMP', bus: 'i2c', family: '0x28' }]))
    expect(wrongBus.errors[0]).toEqual({
      path: 'pack.peripherals[0].family',
      message: 'only OneWire peripherals have a family code',
    })
    expect(validatePack(pack([], ['display-128x128'])).errors[0].message).toMatch(/unknown feature "display-128x128"/)
  })
})

describe('badges', () => {
  test('three states, each a coloured disc with a distinct mark, round-tripping through badgeStateOf', () => {
    const urls = ['ok', 'unknown', 'missing'].map(badgeDataUrl)
    expect(new Set(urls).size).toBe(3)
    for (const state of ['ok', 'unknown', 'missing']) {
      expect(badgeSvg(state)).toContain('<circle cx="8" cy="8" r="7.5"')
      expect(badgeStateOf(badgeDataUrl(state))).toBe(state)
    }
    expect(badgeStateOf('data:image/svg+xml,other')).toBeNull()
  })

  test('withCapabilityFields prepends the badge and glyphs and renumbers the placeholders', () => {
    const json = { message0: 'set pin %1 to %2', args0: [{ name: 'PIN' }, { name: 'LEVEL' }] }
    withCapabilityFields(json, 'ok', ['gpio'])
    expect(json.message0).toBe('%1 %2 set pin %3 to %4')
    expect(json.args0.map((a) => a.name)).toEqual([BADGE_FIELD, 'SPOTPEAR_REQ_gpio', 'PIN', 'LEVEL'])
    expect(json.args0[0]).toMatchObject({ type: 'field_image', width: 14, height: 14, alt: '' })
    expect(badgeStateOf(json.args0[0].src)).toBe('ok')
    expect(withCapabilityFields({ message0: 'clear' }, 'missing')).toEqual({
      message0: '%1 clear',
      args0: [expect.objectContaining({ name: BADGE_FIELD })],
    })
    expect(withCapabilityFields({}, 'unknown').message0).toBe('%1 ')
  })
})
