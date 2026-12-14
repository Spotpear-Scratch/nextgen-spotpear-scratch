import { describe, expect, test } from 'vitest'
import { backdropBundle, Files, fnv1a32, safeName, spriteBundle, spriteIndexJson, uploadSprites } from '../src/index'
import { createRig } from './helpers'

/** The index.json a bundle writes, as the tests read it. */
interface IndexJson {
  costumes: { name: string; file: string; hash: number }[]
}
const parseIndex = (text: string): IndexJson => JSON.parse(text) as IndexJson

const bytes = (...values: number[]) => new Uint8Array(values)

describe('names and bundles', () => {
  test('safeName keeps ASCII letters, digits, _ and -, replaces the rest, never empty, 32 max', () => {
    expect(safeName('Sprite 1')).toBe('Sprite_1')
    expect(safeName('céline/2')).toBe('c_line_2')
    expect(safeName('')).toBe('_')
    expect(safeName('x'.repeat(40))).toHaveLength(32)
  })
  test('fnv1a32 is stable', () => {
    expect(fnv1a32(bytes())).toBe('811c9dc5')
    expect(fnv1a32(bytes(0x61))).toBe('e40c292c')
  })
  test('spriteBundle keeps Scratch order and makes costume files unique', () => {
    const bundle = spriteBundle('My Cat', [
      { name: 'walk a', bytes: bytes(1) },
      { name: 'walk/a', bytes: bytes(2) },
      { name: 'index.json', bytes: bytes(3) },
    ])
    expect(bundle.dir).toBe('My_Cat')
    expect(bundle.costumes.map((c) => c.file)).toEqual(['walk_a.bin', 'walk_a-2.bin', 'index_json.bin'])
    expect(parseIndex(spriteIndexJson(bundle)).costumes[0]).toEqual({
      name: 'walk a',
      file: 'walk_a.bin',
      hash: fnv1a32(bytes(1)),
    })
  })
})

describe('uploadSprites', () => {
  test("reports the bytes of each costume it writes (the upload dialog's bar)", async () => {
    const { repl } = await createRig()
    const bytesSeen: string[] = []
    await uploadSprites(new Files(repl), [spriteBundle('cat', [{ name: 'a', bytes: bytes(1, 2, 3) }])], {
      onBytes: (path, n, total) => bytesSeen.push(`${path} ${n}/${total}`),
    })
    expect(bytesSeen).toEqual(['/assets/sprites/cat/a.bin 3/3'])
  })

  test('writes directories, costume files and the index; a second upload skips unchanged files', async () => {
    const { repl, port } = await createRig()
    const files = new Files(repl)
    const cat = spriteBundle('cat', [
      { name: 'a', bytes: bytes(1, 2, 3) },
      { name: 'b', bytes: bytes(4) },
    ])
    const messages: string[] = []
    const first = await uploadSprites(files, [cat], { onProgress: (m) => messages.push(m) })
    expect(first).toEqual({ written: 2, skipped: 0, removed: 0 })
    expect(messages).toHaveLength(2)
    expect(Array.from(port.board.files.get('/assets/sprites/cat/a.bin') ?? [])).toEqual([1, 2, 3])
    expect(
      parseIndex(new TextDecoder().decode(port.board.files.get('/assets/sprites/cat/index.json'))).costumes,
    ).toHaveLength(2)
    const second = await uploadSprites(files, [cat])
    expect(second).toEqual({ written: 0, skipped: 2, removed: 0 })
  })
  test('a changed costume is rewritten and a dropped one removed', async () => {
    const { repl, port } = await createRig()
    const files = new Files(repl)
    await uploadSprites(files, [
      spriteBundle('cat', [
        { name: 'a', bytes: bytes(1) },
        { name: 'b', bytes: bytes(2) },
      ]),
    ])
    const result = await uploadSprites(files, [spriteBundle('cat', [{ name: 'a', bytes: bytes(9) }])])
    expect(result).toEqual({ written: 1, skipped: 0, removed: 1 })
    expect(Array.from(port.board.files.get('/assets/sprites/cat/a.bin') ?? [])).toEqual([9])
    expect(port.board.files.has('/assets/sprites/cat/b.bin')).toBe(false)
    expect(
      parseIndex(new TextDecoder().decode(port.board.files.get('/assets/sprites/cat/index.json'))).costumes,
    ).toHaveLength(1)
  })
  test('no bundles: nothing touched', async () => {
    const { repl, port } = await createRig()
    const before = port.board.files.size
    expect(await uploadSprites(new Files(repl), [])).toEqual({ written: 0, skipped: 0, removed: 0 })
    expect(port.board.files.size).toBe(before)
  })
})

describe('backdrops', () => {
  test('backdropBundle lands in /assets/backdrops itself, with the same index as a sprite', async () => {
    const bundle = backdropBundle([
      { name: 'day', bytes: bytes(1, 2) },
      { name: 'night sky', bytes: bytes(3) },
    ])
    expect(bundle).toMatchObject({ name: 'backdrops', root: '/assets', dir: 'backdrops' })
    expect(bundle.costumes.map((c) => c.file)).toEqual(['day.bin', 'night_sky.bin'])
    const { repl, port } = await createRig()
    const files = new Files(repl)
    const messages: string[] = []
    const cat = spriteBundle('cat', [{ name: 'a', bytes: bytes(7) }])
    expect(await uploadSprites(files, [bundle, cat], { onProgress: (m) => messages.push(m) })).toEqual({
      written: 3,
      skipped: 0,
      removed: 0,
    })
    expect(messages[0]).toBe('Uploading backdrop day (2 bytes)...\n')
    expect(messages[2]).toBe('Uploading sprite cat costume a (1 bytes)...\n')
    expect(Array.from(port.board.files.get('/assets/backdrops/night_sky.bin') ?? [])).toEqual([3])
    expect(Array.from(port.board.files.get('/assets/sprites/cat/a.bin') ?? [])).toEqual([7])
    const index = parseIndex(new TextDecoder().decode(port.board.files.get('/assets/backdrops/index.json')))
    expect(index.costumes.map((c) => c.name)).toEqual(['day', 'night sky'])
    expect(port.board.files.has('/assets/sprites/backdrops/index.json')).toBe(false)
    expect(await uploadSprites(files, [bundle])).toEqual({ written: 0, skipped: 2, removed: 0 })
  })
})
