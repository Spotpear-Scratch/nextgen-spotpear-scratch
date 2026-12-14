import { describe, expect, test } from 'vitest'
import { Files, FlatFilesystemError, hexToBytes, ReplError, uniqueEntries } from '../src/index'
import { createRig, randomBytes } from './helpers'

const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1

describe('Files', () => {
  const initial = { '/main.py': 'print(1)\n', '/lib/util.py': 'def f():\n    return 1\n' }

  test('ls lists files and directories', async () => {
    const { repl } = await createRig({ files: initial })
    const files = new Files(repl)
    expect(await files.ls('/')).toEqual([
      { name: 'lib', size: 0, isDir: true },
      { name: 'main.py', size: 9, isDir: false },
    ])
    expect(await files.ls('/lib')).toEqual([{ name: 'util.py', size: 22, isDir: false }])
    expect(await files.ls()).toHaveLength(2)
  })

  test('a name listed twice (a file system mounted over a directory) is kept once', () => {
    const assets = { name: 'assets', size: 0, isDir: true }
    expect(uniqueEntries([assets, { name: 'main.py', size: 9, isDir: false }, { ...assets }])).toEqual([
      assets,
      { name: 'main.py', size: 9, isDir: false },
    ])
    expect(uniqueEntries([])).toEqual([])
  })

  test('stat reports size and kind', async () => {
    const { repl } = await createRig({ files: initial })
    const files = new Files(repl)
    expect(await files.stat('/main.py')).toMatchObject({ size: 9, isDir: false })
    expect(await files.stat('/lib')).toMatchObject({ size: 0, isDir: true })
    await expect(files.stat('/nope')).rejects.toThrow(/ENOENT/)
    await expect(files.stat('/nope')).rejects.toBeInstanceOf(ReplError)
  })

  test('read returns the file contents', async () => {
    const { repl } = await createRig({ files: initial })
    const files = new Files(repl)
    expect(new TextDecoder().decode(await files.read('/lib/util.py'))).toBe(initial['/lib/util.py'])
  })

  test('write and read round-trip 20 KB of binary data with progress', async () => {
    const { repl, port } = await createRig()
    const files = new Files(repl)
    const data = randomBytes(20 * 1024)
    const progress: number[] = []
    const written = await files.write('/data.bin', data, { onProgress: (n) => progress.push(n) })
    expect(written).toBe(data.length)
    expect(port.board.readFile('/data.bin')).toEqual(data)
    expect(progress).toEqual([4096, 8192, 12288, 16384, 20480])
    expect(await files.read('/data.bin')).toEqual(data)
  })

  test('write of text encodes UTF-8', async () => {
    const { repl, port } = await createRig()
    const files = new Files(repl)
    await files.write('/hello.py', "print('héllo — 你好')\n")
    expect(port.board.readText('/hello.py')).toBe("print('héllo — 你好')\n")
  })

  test('remove, mkdir, rename and statvfs', async () => {
    const { repl, port } = await createRig({ files: initial })
    const files = new Files(repl)
    const before = await files.statvfs()
    expect(before.total).toBe(2 * 1024 * 1024)
    expect(before.free).toBe(before.total - 2 * 4096)

    await files.mkdir('/data')
    expect(port.board.dirs.has('/data')).toBe(true)
    await expect(files.mkdir('/data')).rejects.toThrow(/EEXIST/)

    await files.rename('/main.py', '/data/main.py')
    expect(port.board.exists('/main.py')).toBe(false)
    expect(port.board.readText('/data/main.py')).toBe('print(1)\n')

    await expect(files.remove('/data')).rejects.toThrow(/ENOTEMPTY/)
    await files.remove('/data/main.py')
    await files.remove('/data')
    expect(port.board.exists('/data')).toBe(false)
    await expect(files.remove('/data')).rejects.toThrow(/ENOENT/)

    const after = await files.statvfs()
    expect(after.free).toBe(after.total - 4096)
  })

  test('installs the helper preamble once per namespace', async () => {
    const { repl, port } = await createRig({ files: initial })
    const files = new Files(repl)
    await files.ls('/')
    await files.stat('/main.py')
    await files.read('/main.py')
    expect(count(port.writtenText(), 'def _dl_ls')).toBe(1)

    await repl.softReset()
    expect(port.board.helpersInstalled).toBe(false)
    await files.ls('/')
    expect(count(port.writtenText(), 'def _dl_ls')).toBe(2)
  })

  test('an aborted write stops between chunks and still closes the file', async () => {
    const { repl, port } = await createRig()
    const files = new Files(repl)
    const controller = new AbortController()
    const data = randomBytes(12 * 1024)
    const written = await files.write('/part.bin', data, {
      abortSignal: controller.signal,
      onProgress: (n) => {
        if (n >= 8192) controller.abort()
      },
    })
    expect(written).toBe(8192)
    expect(port.board.readFile('/part.bin')).toEqual(data.subarray(0, 8192))
  })
})

describe('Files on a flat filesystem (the micro:bit)', () => {
  const initial = { '/main.py': 'print(1)\n', '/data.bin': new Uint8Array([0, 1, 254, 255, 10, 39]) }

  test('ls, stat, read, write and remove work without binascii, os.stat or folders', async () => {
    const { repl } = await createRig({ flat: true, files: initial })
    const files = new Files(repl, { flat: true })
    expect(await files.ls('/')).toEqual([
      { name: 'data.bin', size: 6, isDir: false },
      { name: 'main.py', size: 9, isDir: false },
    ])
    expect(await files.stat('main.py')).toMatchObject({ size: 9, isDir: false })
    // a leading slash is how the editor writes a path; the board's names have none
    expect(await files.stat('/main.py')).toMatchObject({ size: 9 })
    expect([...(await files.read('/data.bin'))]).toEqual([0, 1, 254, 255, 10, 39])
    const data = randomBytes(700)
    expect(await files.write('/new.bin', data)).toBe(700)
    expect([...(await files.read('new.bin'))]).toEqual([...data])
    await files.remove('/new.bin')
    await expect(files.stat('new.bin')).rejects.toThrow(/ENOENT/)
  })

  test('what a board without folders cannot do is refused before anything is sent', async () => {
    const { repl, port } = await createRig({ flat: true, files: initial })
    const files = new Files(repl, { flat: true })
    const execs = port.board.stats.execs
    await expect(files.write('/lib/driver.py', 'x = 1\n')).rejects.toBeInstanceOf(FlatFilesystemError)
    await expect(files.ls('/lib')).rejects.toThrow('This board has no folders: /lib')
    await expect(files.mkdir('/lib')).rejects.toBeInstanceOf(FlatFilesystemError)
    await expect(files.rename('main.py', 'old.py')).rejects.toThrow('This board cannot rename a file')
    await expect(files.statvfs()).rejects.toBeInstanceOf(FlatFilesystemError)
    expect(port.board.stats.execs).toBe(execs)
  })

  test('hexToBytes refuses what is not hex', () => {
    expect([...hexToBytes('00ff0a')]).toEqual([0, 255, 10])
    expect(() => hexToBytes('0')).toThrow(/Invalid hex/)
    expect(() => hexToBytes('zz')).toThrow(/Invalid hex/)
  })
})
