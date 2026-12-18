import { describe, expect, test } from 'vitest'
import { Files, ProgramTooLargeError, ReplError, UploadCheckError, uploadProgram, writeInPlace } from '../src/index'
import { createRig, makeProgram } from './helpers'

describe('uploadProgram', () => {
  test.each([
    { coalesce: false, bound: 2 },
    { coalesce: true, bound: 3 },
  ])(
    'a 30 KB program at 20 ms RTT lands as main.py in under 10 s of simulated time (coalesce: $coalesce)',
    async ({ coalesce, bound }) => {
      const { repl, port, clock } = await createRig({ rttMs: 20, coalesce, files: { '/main.py': 'print("old")\n' } })
      const source = makeProgram(30 * 1024)
      const lines = source.split('\n').length - 1
      expect(source.length).toBeGreaterThanOrEqual(30 * 1024)

      const progress: number[] = []
      const result = await uploadProgram(repl, source, { onProgress: (n) => progress.push(n), clock })

      expect(result.aborted).toBe(false)
      expect(result.bytes).toBe(source.length)
      expect(result.durationMs).toBeLessThan(10000)
      expect(clock.now()).toBeLessThan(10000)
      // Far fewer round trips than one per line (the old one-f.write-per-line upload).
      expect(result.roundTrips).toBeLessThan(lines / bound)
      expect(port.stats.writes).toBeLessThan(lines / bound)
      expect(progress[progress.length - 1]).toBe(source.length)

      expect(port.board.readText('/main.py')).toBe(source)
      expect(port.board.exists('/main.py.tmp')).toBe(false)
      expect(port.board.mode).toBe('friendly')
      expect(port.board.mainRuns).toBe(1)
      expect(port.board.stats.softReboots).toBe(2)

      console.info(
        `[upload] ${source.length} bytes, ${lines} lines, window ${port.board.rawPasteWindow}, coalesce ${coalesce}: ` +
          `${result.durationMs} ms simulated, ${result.roundTrips} round trips, ${port.stats.writes} port writes, ` +
          `${port.board.stats.acks} flow-control credits`,
      )
    },
  )

  test('beforeRestart runs once main.py is in place, before the restart', async () => {
    const { repl, port, clock } = await createRig({ files: { '/main.py': 'print("old")\n' } })
    const seen: string[] = []
    await uploadProgram(repl, 'print(2)\n', {
      beforeRestart: () => {
        seen.push(`${port.board.readText('/main.py') ?? 'none'} ${port.board.mode} ${port.board.mainRuns}`)
        return Promise.resolve()
      },
      clock,
    })
    expect(seen).toEqual(['print(2)\n raw 0'])
    expect(port.board.mainRuns).toBe(1)
  })

  test('works with a plain raw REPL too (no raw-paste), just slower', async () => {
    const { repl, port, clock } = await createRig({ rttMs: 20, rawPaste: false })
    const source = makeProgram(8 * 1024)
    const result = await uploadProgram(repl, source, { clock })
    expect(result.aborted).toBe(false)
    expect(port.board.readText('/main.py')).toBe(source)
    expect(port.board.stats.rawPasteEntries).toBe(0)
  })

  test('abort mid-upload keeps the old main.py and restarts the board', async () => {
    const { repl, port, clock } = await createRig({ rttMs: 20, files: { '/main.py': 'print("old")\n' } })
    const controller = new AbortController()
    const source = makeProgram(30 * 1024)
    const result = await uploadProgram(repl, source, {
      abortSignal: controller.signal,
      onProgress: (n) => {
        if (n >= 8192) controller.abort()
      },
      clock,
    })
    expect(result.aborted).toBe(true)
    expect(result.bytes).toBe(8192)
    expect(port.board.readText('/main.py')).toBe('print("old")\n')
    expect(port.board.exists('/main.py.tmp')).toBe(false)
    expect(port.board.mode).toBe('friendly')
    expect(port.board.mainRuns).toBe(1)
  })

  test('uploads under a different name without touching main.py', async () => {
    const { repl, port, clock } = await createRig({ files: { '/main.py': 'print("old")\n' } })
    await uploadProgram(repl, 'print(2)\n', { name: 'demo.py', clock })
    expect(port.board.readText('/demo.py')).toBe('print(2)\n')
    expect(port.board.readText('/main.py')).toBe('print("old")\n')
  })
  test('reports its stages in order: send, check, restart (docs/design-connect-flow.md decision 28)', async () => {
    const { repl, clock } = await createRig({ files: { '/main.py': 'print("old")\n' } })
    const stages: string[] = []
    await uploadProgram(repl, 'print(1)\n', { onStage: (stage) => stages.push(stage), clock })
    expect(stages).toEqual(['send', 'check', 'restart'])
  })

  test('the check compares the size on the board with what was sent; a short file fails and the old program stays (decision 30)', async () => {
    const { repl, port, clock } = await createRig({ files: { '/main.py': 'print("old")\n' } })
    port.board.loseBytesOnClose = 3
    const stages: string[] = []
    const failure = await uploadProgram(repl, makeProgram(2048), { onStage: (s) => stages.push(s), clock }).catch(
      (e: unknown) => e,
    )
    expect(failure).toBeInstanceOf(UploadCheckError)
    expect((failure as UploadCheckError).sent).toBe(makeProgram(2048).length)
    expect((failure as UploadCheckError).found).toBe(makeProgram(2048).length - 3)
    expect(stages).toEqual(['send', 'check'])
    expect(port.board.readText('/main.py')).toBe('print("old")\n')
    expect(port.board.exists('/main.py.tmp')).toBe(false)
    // The board runs its previous program again.
    expect(port.board.mode).toBe('friendly')
    expect(port.board.mainRuns).toBe(1)
  })
})

// A micro:bit, as measured on a V2 running MicroPython v2.1.2: no binascii, no os.rename, no folders.
describe('uploadProgram on a flat filesystem (the micro:bit)', () => {
  const microbit = { flat: true, machine: 'micro:bit with nRF52833', files: { '/main.py': 'print("old")\n' } }

  test('the upload for the other boards cannot work there: its helpers need binascii', async () => {
    const { repl, port, clock } = await createRig(microbit)
    const failure = await uploadProgram(repl, 'print(1)\n', { clock }).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(ReplError)
    expect((failure as ReplError).message).toMatch(/no module named 'binascii'/)
    expect(port.board.readText('/main.py')).toBe('print("old")\n')
  })

  test('the program is written in place, checked, and the board restarts with it', async () => {
    const { repl, port, clock } = await createRig(microbit)
    const source = makeProgram(8 * 1024)
    const stages: string[] = []
    const progress: number[] = []
    const result = await uploadProgram(repl, source, {
      filesystem: 'flat',
      onStage: (stage) => stages.push(stage),
      onProgress: (n) => progress.push(n),
      clock,
    })
    expect(result).toMatchObject({ aborted: false, bytes: source.length })
    expect(stages).toEqual(['send', 'check', 'restart'])
    // 256 bytes at a time: each piece is compiled on the board
    expect(progress.slice(0, 2)).toEqual([256, 512])
    expect(progress[progress.length - 1]).toBe(source.length)
    expect(port.board.readText('/main.py')).toBe(source)
    expect(port.board.exists('/main.py.tmp')).toBe(false)
    expect(port.board.mode).toBe('friendly')
    expect(port.board.mainRuns).toBe(1)
  })

  test('works without raw-paste too (the older MicroPython of a V1)', async () => {
    const { repl, port, clock } = await createRig({ ...microbit, rawPaste: false })
    const source = makeProgram(2048)
    await uploadProgram(repl, source, { filesystem: 'flat', clock })
    expect(port.board.readText('/main.py')).toBe(source)
    expect(port.board.stats.rawPasteEntries).toBe(0)
  })

  test('a program that does not fit is said to be too large, and half a program is not left to start', async () => {
    const { repl, port, clock } = await createRig({ ...microbit, fsTotal: 4096, fsBlockSize: 128 })
    const source = makeProgram(8 * 1024)
    const stages: string[] = []
    const failure = await uploadProgram(repl, source, {
      filesystem: 'flat',
      onStage: (stage) => stages.push(stage),
      clock,
    }).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(ProgramTooLargeError)
    expect((failure as ProgramTooLargeError).bytes).toBe(source.length)
    expect((failure as Error).message).toBe(`main.py (${source.length} bytes) does not fit on the board`)
    expect(stages).toEqual(['send'])
    expect(port.board.exists('/main.py')).toBe(false)
    expect(port.board.mode).toBe('friendly')
    expect(port.board.mainRuns).toBe(0)
  })

  test('an aborted upload leaves no program: the old one was replaced as the first byte went', async () => {
    const { repl, port, clock } = await createRig(microbit)
    const controller = new AbortController()
    const result = await uploadProgram(repl, makeProgram(8 * 1024), {
      filesystem: 'flat',
      abortSignal: controller.signal,
      onProgress: (n) => {
        if (n >= 1024) controller.abort()
      },
      clock,
    })
    expect(result).toMatchObject({ aborted: true, bytes: 1024 })
    expect(port.board.exists('/main.py')).toBe(false)
    expect(port.board.mode).toBe('friendly')
  })

  test('beforeRestart runs in the raw REPL once the program is in place, before the board restarts', async () => {
    const { repl, port, clock } = await createRig({ ...microbit, modules: ['spotpear_ble'] })
    const seen: string[] = []
    await uploadProgram(repl, 'print(1)\n', {
      filesystem: 'flat',
      onStage: (stage) => seen.push(stage),
      beforeRestart: async () => {
        seen.push(`main.py=${port.board.readText('/main.py') ?? 'none'} mode=${port.board.mode}`)
        await repl.exec('import spotpear_ble\nspotpear_ble.set_security(3)')
      },
      clock,
    })
    expect(seen).toEqual(['send', 'check', 'restart', 'main.py=print(1)\n mode=raw'])
    expect(port.board.calls).toEqual([{ module: 'spotpear_ble', name: 'set_security', args: [3] }])
    expect(port.board.mode).toBe('friendly')
    expect(port.board.mainRuns).toBe(1)
  })

  test('beforeRestart is not called when the program did not land', async () => {
    const { repl, port, clock } = await createRig({ ...microbit, fsTotal: 4096, fsBlockSize: 128 })
    let called = false
    const failure = await uploadProgram(repl, makeProgram(8 * 1024), {
      filesystem: 'flat',
      beforeRestart: () => {
        called = true
        return Promise.resolve()
      },
      clock,
    }).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(ProgramTooLargeError)
    expect(called).toBe(false)
    expect(port.board.mode).toBe('friendly')
  })

  test('a file shorter than what was sent fails the check and is removed', async () => {
    const { repl, port, clock } = await createRig(microbit)
    port.board.loseBytesOnClose = 3
    const failure = await uploadProgram(repl, makeProgram(2048), { filesystem: 'flat', clock }).catch(
      (e: unknown) => e,
    )
    expect(failure).toBeInstanceOf(UploadCheckError)
    expect((failure as UploadCheckError).found).toBe(makeProgram(2048).length - 3)
    expect(port.board.exists('/main.py')).toBe(false)
    expect(port.board.mode).toBe('friendly')
  })
})

// Another top-level file of a flat filesystem (a pack driver, `pybit.py`), written by the program upload's writer.
describe('writeInPlace on a flat filesystem (the micro:bit)', () => {
  const microbit = { flat: true, machine: 'micro:bit with nRF52833', files: { '/main.py': 'print("old")\n' } }
  const driver = new TextEncoder().encode(makeProgram(3 * 1024))

  test('writes the file in 256-byte pieces and checks it, leaving the program and the REPL as they were', async () => {
    const { repl, port } = await createRig(microbit)
    await repl.enterRaw({ softReset: true })
    const progress: number[] = []
    let checked = 0
    const written = await writeInPlace(new Files(repl, { flat: true }), 'pybit.py', driver, {
      onProgress: (n) => progress.push(n),
      onCheck: () => checked++,
    })
    expect(written).toBe(driver.length)
    expect(progress.slice(0, 2)).toEqual([256, 512])
    expect(checked).toBe(1)
    expect(port.board.readText('/pybit.py')).toBe(new TextDecoder().decode(driver))
    expect(port.board.readText('/main.py')).toBe('print("old")\n')
    expect(port.board.mode).toBe('raw')
    expect(port.board.mainRuns).toBe(0)
  })

  test('a file that does not fit is said to be too large and removed', async () => {
    const { repl, port } = await createRig({ ...microbit, fsTotal: 2048, fsBlockSize: 128 })
    await repl.enterRaw({ softReset: true })
    const failure = await writeInPlace(new Files(repl, { flat: true }), 'pybit.py', driver).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(ProgramTooLargeError)
    expect((failure as Error).message).toBe(`pybit.py (${driver.length} bytes) does not fit on the board`)
    expect(port.board.exists('/pybit.py')).toBe(false)
  })

  test('an aborted write and a short file are removed, so half a module is never imported', async () => {
    const { repl, port } = await createRig(microbit)
    await repl.enterRaw({ softReset: true })
    const files = new Files(repl, { flat: true })
    const controller = new AbortController()
    const written = await writeInPlace(files, 'pybit.py', driver, {
      abortSignal: controller.signal,
      onProgress: (n) => {
        if (n >= 1024) controller.abort()
      },
    })
    expect(written).toBe(1024)
    expect(port.board.exists('/pybit.py')).toBe(false)
    port.board.loseBytesOnClose = 3
    const failure = await writeInPlace(files, 'pybit.py', driver).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(UploadCheckError)
    expect(port.board.exists('/pybit.py')).toBe(false)
  })
})
