import { describe, expect, test } from 'vitest'
import {
  ASSET_INDEX_VERSION,
  assetFileName,
  AssetStore,
  emptyIndex,
  factoryReset,
  Files,
  md5Hex,
  parseIndex,
} from '../src/index'
import { createRig, randomBytes } from './helpers'

const text = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes)

describe('AssetStore index', () => {
  test('parseIndex accepts the schema and rejects the rest', () => {
    expect(parseIndex('{"version":1,"assets":[]}')).toEqual(emptyIndex())
    expect(() => parseIndex('nope')).toThrow(/valid JSON/)
    expect(() => parseIndex('{"version":2,"assets":[]}')).toThrow(/version 2/)
    expect(() => parseIndex('{"version":1}')).toThrow(/assets list/)
    expect(() => parseIndex('{"version":1,"assets":[{"name":"x"}]}')).toThrow(/malformed/)
  })

  test('assetFileName sanitises, shortens and de-duplicates', () => {
    expect(assetFileName('costume1', 'rgb565')).toBe('costume1.bin')
    expect(assetFileName('My Cat! (2)', 'gif')).toBe('My_Cat_2.gif')
    expect(assetFileName('pop', 'wav', ['pop.wav', 'pop-2.wav'])).toBe('pop-3.wav')
    expect(assetFileName('***', 'wav')).toBe('sound.wav')
    expect(assetFileName('x'.repeat(40), 'rgb565')).toBe(`${'x'.repeat(24)}.bin`)
  })

  test('readIndex creates the store directory and round-trips through writeIndex', async () => {
    const { repl, port } = await createRig()
    const store = new AssetStore(new Files(repl))
    expect(await store.readIndex()).toEqual(emptyIndex())
    expect(port.board.dirs.has('/assets')).toBe(true)

    const index = {
      version: ASSET_INDEX_VERSION,
      assets: [
        {
          name: 'cat',
          kind: 'image' as const,
          file: 'cat.bin',
          width: 64,
          height: 48,
          format: 'rgb565' as const,
          bytes: 12,
          md5: 'abc',
          source: { scratchAssetId: 'deadbeef', md5ext: 'deadbeef.svg' },
        },
      ],
    }
    await store.writeIndex(index)
    expect(port.board.exists('/assets/index.json')).toBe(true)
    expect(port.board.exists('/assets/index.json.tmp')).toBe(false)
    expect(JSON.parse(text(port.board.readFile('/assets/index.json')))).toEqual(index)
    expect(await new AssetStore(new Files(repl)).readIndex()).toEqual(index)
  })
})

describe('AssetStore files', () => {
  test('put writes the file atomically with progress, then the index; list and remove follow', async () => {
    const { repl, port } = await createRig()
    const store = new AssetStore(new Files(repl))
    const image = randomBytes(200 * 1024)
    const progress: number[] = []
    const entry = await store.put(
      { name: 'costume1', kind: 'image', format: 'rgb565', width: 320, height: 320 },
      image,
      { onProgress: (done, total) => progress.push(total === image.length ? done : -1) },
    )
    expect(entry).toEqual({
      name: 'costume1',
      kind: 'image',
      file: 'costume1.bin',
      width: 320,
      height: 320,
      format: 'rgb565',
      bytes: image.length,
      md5: md5Hex(image),
    })
    expect(progress.length).toBe(50)
    expect(progress[0]).toBe(4096)
    expect(progress[progress.length - 1]).toBe(image.length)
    expect(progress.every((n, i) => i === 0 || n > progress[i - 1])).toBe(true)
    expect(port.board.readFile('/assets/costume1.bin')).toEqual(image)
    expect(port.board.exists('/assets/costume1.bin.tmp')).toBe(false)

    // The written order: the file lands before the index (the index is the last write).
    const writes = port.writtenText()
    expect(writes.indexOf("_dl_wo('/assets/costume1.bin.tmp')")).toBeLessThan(
      writes.indexOf("_dl_wo('/assets/index.json.tmp')"),
    )

    expect(await store.list()).toEqual([entry])
    const space = await store.freeSpace()
    expect(space.total).toBe(2 * 1024 * 1024)
    expect(space.free).toBeLessThan(space.total - image.length)

    await store.remove('costume1')
    expect(await store.list()).toEqual([])
    expect(port.board.exists('/assets/costume1.bin')).toBe(false)
    await expect(store.remove('costume1')).rejects.toThrow(/No asset named "costume1"/)
  })

  test('de-dupes by md5: the same bytes under another name share the file; same name is a no-op', async () => {
    const { repl, port } = await createRig()
    const store = new AssetStore(new Files(repl))
    const sound = randomBytes(3000, 7)
    const first = await store.put({ name: 'pop', kind: 'sound', format: 'wav' }, sound)
    const writesAfterFirst = port.writes.length
    const again = await store.put({ name: 'pop', kind: 'sound', format: 'wav' }, sound)
    expect(again).toEqual(first)
    expect(port.writes.length - writesAfterFirst).toBeLessThan(6) // the index read only, no writes
    expect(port.writtenText().split("_dl_wo('/assets/pop.wav.tmp')").length - 1).toBe(1)

    const alias = await store.put({ name: 'pop copy', kind: 'sound', format: 'wav' }, sound)
    expect(alias.file).toBe('pop.wav')
    expect(alias.md5).toBe(first.md5)
    expect((await store.list()).map((a) => a.name)).toEqual(['pop', 'pop copy'])
    expect([...port.board.files.keys()].filter((p) => p.startsWith('/assets/'))).toEqual([
      '/assets/pop.wav',
      '/assets/index.json',
    ])

    // Removing one alias keeps the shared file; removing the last one deletes it.
    await store.remove('pop')
    expect(port.board.exists('/assets/pop.wav')).toBe(true)
    await store.remove('pop copy')
    expect(port.board.exists('/assets/pop.wav')).toBe(false)
  })

  test('replacing an asset by name writes the new file, then the index, then drops the old file', async () => {
    const { repl, port } = await createRig()
    const store = new AssetStore(new Files(repl))
    await store.put({ name: 'cat', kind: 'image', format: 'rgb565' }, randomBytes(100, 1))
    const replaced = await store.put({ name: 'cat', kind: 'image', format: 'gif' }, randomBytes(100, 2))
    expect(replaced.file).toBe('cat.gif')
    expect(port.board.exists('/assets/cat.bin')).toBe(false)
    expect((await store.list()).map((a) => a.file)).toEqual(['cat.gif'])
  })

  test('a failed write leaves the old index and no temporary file', async () => {
    const { repl, port } = await createRig({ fsTotal: 24 * 1024 })
    const store = new AssetStore(new Files(repl))
    const small = await store.put({ name: 'ok', kind: 'image', format: 'rgb565' }, randomBytes(1000))
    const indexBefore = port.board.readText('/assets/index.json')
    await expect(
      store.put({ name: 'huge', kind: 'image', format: 'rgb565' }, randomBytes(40 * 1024)),
    ).rejects.toThrow(/ENOSPC/)
    expect(port.board.readText('/assets/index.json')).toBe(indexBefore)
    expect(port.board.exists('/assets/huge.bin.tmp')).toBe(false)
    expect(port.board.exists('/assets/huge.bin')).toBe(false)
    expect(await store.list()).toEqual([small])
  })

  test('an aborted put fails and leaves nothing behind', async () => {
    const { repl, port } = await createRig()
    const store = new AssetStore(new Files(repl))
    const controller = new AbortController()
    await expect(
      store.put({ name: 'big', kind: 'image', format: 'rgb565' }, randomBytes(20 * 1024), {
        abortSignal: controller.signal,
        onProgress: (done) => {
          if (done >= 8192) controller.abort()
        },
      }),
    ).rejects.toThrow(/aborted after 8192/)
    expect(port.board.exists('/assets/big.bin.tmp')).toBe(false)
    expect(port.board.exists('/assets/big.bin')).toBe(false)
    expect(await store.list()).toEqual([])
  })

  test('renaming over an existing index works on a FAT board (EEXIST fallback)', async () => {
    const { repl, port } = await createRig({ renameOverwrites: false })
    const store = new AssetStore(new Files(repl))
    await store.put({ name: 'a', kind: 'sound', format: 'wav' }, randomBytes(10, 1))
    await store.put({ name: 'b', kind: 'sound', format: 'wav' }, randomBytes(10, 2))
    expect((await store.list()).map((a) => a.name)).toEqual(['a', 'b'])
    expect(port.board.exists('/assets/index.json.tmp')).toBe(false)
  })

  test('a custom root and a mid-session soft reset (helpers re-installed)', async () => {
    const { repl, port } = await createRig()
    const store = new AssetStore(new Files(repl), { root: '/data/store/' })
    await store.put({ name: 'x', kind: 'sound', format: 'wav' }, randomBytes(10))
    expect(port.board.exists('/data/store/x.wav')).toBe(true)
    await repl.softReset()
    expect((await store.list()).map((a) => a.file)).toEqual(['x.wav'])
  })

  test('factoryReset removes main.py and empties the store but keeps the directory', async () => {
    const { repl, port } = await createRig({
      files: { '/main.py': 'print(1)\n', '/lib/keep.py': 'x=1\n', '/assets/sub/old.bin': 'zz' },
    })
    const files = new Files(repl)
    const store = new AssetStore(files)
    await store.put({ name: 'cat', kind: 'image', format: 'rgb565' }, randomBytes(50))
    expect(await factoryReset(files)).toEqual({ program: true, assets: 1 })
    expect(port.board.exists('/main.py')).toBe(false)
    expect(port.board.exists('/lib/keep.py')).toBe(true)
    expect(port.board.dirs.has('/assets')).toBe(true)
    expect([...port.board.files.keys()].filter((p) => p.startsWith('/assets/'))).toEqual([])
    expect(port.board.dirs.has('/assets/sub')).toBe(false)
    expect(await factoryReset(files)).toEqual({ program: false, assets: 0 })
  })
})
