import { describe, expect, test } from 'vitest'
import { Files, fnv1a32, soundBundle, soundIndexJson, uploadSounds } from '../src/index'
import { createRig } from './helpers'

const bytes = (...values: number[]) => new Uint8Array(values)

describe('sound bundles', () => {
  test('files are safe names with .wav, unique, hashed; the index maps names to files', () => {
    const bundle = soundBundle([
      { name: 'Meow', bytes: bytes(1) },
      { name: 'Meow!', bytes: bytes(2) },
      { name: 'index.json', bytes: bytes(3) },
    ])
    expect(bundle.sounds.map((s) => s.file)).toEqual(['Meow.wav', 'Meow_.wav', 'index_json.wav'])
    expect((JSON.parse(soundIndexJson(bundle)) as { sounds: unknown[] }).sounds[0]).toEqual({
      name: 'Meow',
      file: 'Meow.wav',
      hash: fnv1a32(bytes(1)),
    })
  })
})

describe('uploadSounds', () => {
  test("reports the bytes of each sound it writes (the upload dialog's bar)", async () => {
    const { repl } = await createRig()
    const bytesSeen: string[] = []
    await uploadSounds(new Files(repl), soundBundle([{ name: 'Meow', bytes: bytes(1, 2, 3) }]), {
      onBytes: (path, n, total) => bytesSeen.push(`${path} ${n}/${total}`),
    })
    expect(bytesSeen).toEqual(['/assets/sounds/Meow.wav 3/3'])
  })

  test('writes /assets/sounds/<name>.wav and the index; a second upload skips unchanged files', async () => {
    const { repl, port } = await createRig()
    const files = new Files(repl)
    const bundle = soundBundle([
      { name: 'Meow', bytes: bytes(1, 2, 3) },
      { name: 'Pop', bytes: bytes(4) },
    ])
    const messages: string[] = []
    expect(await uploadSounds(files, bundle, { onProgress: (m) => messages.push(m) })).toEqual({
      written: 2,
      skipped: 0,
      removed: 0,
    })
    expect(messages).toHaveLength(2)
    expect(Array.from(port.board.files.get('/assets/sounds/Meow.wav') ?? [])).toEqual([1, 2, 3])
    const index = JSON.parse(new TextDecoder().decode(port.board.files.get('/assets/sounds/index.json'))) as {
      sounds: unknown[]
    }
    expect(index.sounds).toHaveLength(2)
    expect(await uploadSounds(files, bundle)).toEqual({ written: 0, skipped: 2, removed: 0 })
  })
  test('a changed sound is rewritten and a dropped one removed; an empty bundle touches nothing', async () => {
    const { repl, port } = await createRig()
    const files = new Files(repl)
    await uploadSounds(
      files,
      soundBundle([
        { name: 'a', bytes: bytes(1) },
        { name: 'b', bytes: bytes(2) },
      ]),
    )
    expect(await uploadSounds(files, soundBundle([{ name: 'a', bytes: bytes(9) }]))).toEqual({
      written: 1,
      skipped: 0,
      removed: 1,
    })
    expect(Array.from(port.board.files.get('/assets/sounds/a.wav') ?? [])).toEqual([9])
    expect(port.board.files.has('/assets/sounds/b.wav')).toBe(false)
    const before = port.board.files.size
    expect(await uploadSounds(files, soundBundle([]))).toEqual({ written: 0, skipped: 0, removed: 0 })
    expect(port.board.files.size).toBe(before)
  })
})
