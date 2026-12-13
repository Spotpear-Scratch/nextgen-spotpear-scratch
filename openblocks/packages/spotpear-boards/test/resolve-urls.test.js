import { describe, expect, test } from 'vitest'
import { manifestFolder, resolveManifestUrls, resolveUrl } from '../src/index.ts'
import { c3Manifest, readBoardFile } from './helpers.js'

describe('resolveUrl', () => {
  test('absolute URLs and data URIs are left alone', () => {
    expect(resolveUrl('https://x.test/a.bin', 'https://y.test/boards/')).toBe('https://x.test/a.bin')
    expect(resolveUrl('data:image/svg+xml,%3Csvg', 'https://y.test/boards/')).toBe('data:image/svg+xml,%3Csvg')
    expect(resolveUrl('//cdn.test/a.bin', 'https://y.test/')).toBe('//cdn.test/a.bin')
    expect(resolveUrl('/root.bin', 'https://y.test/boards/')).toBe('/root.bin')
  })

  test('relative URLs resolve against an absolute base (manifest file or folder)', () => {
    expect(resolveUrl('blocks.json', 'https://y.test/boards/x/manifest.json')).toBe(
      'https://y.test/boards/x/blocks.json',
    )
    expect(resolveUrl('firmware/app.bin', 'https://y.test/boards/x/')).toBe(
      'https://y.test/boards/x/firmware/app.bin',
    )
    expect(resolveUrl('../shared/app.bin', 'https://y.test/boards/x/manifest.json')).toBe(
      'https://y.test/boards/shared/app.bin',
    )
  })

  test('relative URLs against a relative base stay relative to the page', () => {
    expect(resolveUrl('icon.svg', 'static/boards/x/')).toBe('static/boards/x/icon.svg')
    expect(resolveUrl('./icon.svg', 'static/boards/x/manifest.json')).toBe('static/boards/x/icon.svg')
    expect(resolveUrl('../c3/firmware/app.bin', 'static/boards/x/')).toBe('static/boards/c3/firmware/app.bin')
  })

  test('no base returns the URL unchanged', () => {
    expect(resolveUrl('icon.svg', null)).toBe('icon.svg')
    expect(resolveUrl('icon.svg', '')).toBe('icon.svg')
  })

  test('manifestFolder', () => {
    expect(manifestFolder('https://y.test/boards/x/manifest.json')).toBe('https://y.test/boards/x/')
    expect(manifestFolder('manifest.json')).toBe('')
  })
})

describe('resolveManifestUrls', () => {
  test('resolves icon, blocks and firmware images and leaves the input untouched', () => {
    const manifest = c3Manifest()
    const before = JSON.stringify(manifest)
    const resolved = resolveManifestUrls(manifest, 'https://boards.test/c3/manifest.json')
    expect(JSON.stringify(manifest)).toBe(before)
    expect(resolved.icon).toBe('https://boards.test/c3/icon.svg')
    expect(resolved.blocks).toBe('https://boards.test/c3/blocks.json')
    const v = manifest.firmware.version // images live in firmware/<version>/
    expect(resolved.firmware.images.map((i) => i.url)).toEqual([
      `https://boards.test/c3/firmware/${v}/bootloader.bin`,
      `https://boards.test/c3/firmware/${v}/partition-table.bin`,
      `https://boards.test/c3/firmware/${v}/micropython.bin`,
    ])
    expect(resolved.firmware.images.map((i) => i.addr)).toEqual(['0x0', '0x8000', '0x10000'])
  })

  test('resolves the older per-image shape too', () => {
    const manifest = c3Manifest()
    manifest.firmware = { version: '1', app: { addr: 65536, url: 'app.bin' }, bootloader: { addr: 0, url: 'b.bin' } }
    const resolved = resolveManifestUrls(manifest, 'https://boards.test/c3/')
    expect(resolved.firmware.app.url).toBe('https://boards.test/c3/app.bin')
    expect(resolved.firmware.bootloader.url).toBe('https://boards.test/c3/b.bin')
  })

  test('example-blink shares the C3 images through ../', () => {
    const resolved = resolveManifestUrls(
      readBoardFile('example-blink', 'manifest.json'),
      'static/boards/example-blink/',
    )
    const v = c3Manifest().firmware.version // stage-SPOTPEARC3 keeps example-blink in step (--shared-by)
    expect(resolved.firmware.images[2].url).toBe(`static/boards/spotpear-c3-minitv-144/firmware/${v}/micropython.bin`)
  })

  test('a board without firmware resolves without one', () => {
    const manifest = c3Manifest()
    delete manifest.firmware
    expect(resolveManifestUrls(manifest, 'https://b.test/').firmware).toBeUndefined()
  })
})
