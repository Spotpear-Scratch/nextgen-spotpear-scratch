import { describe, expect, test } from 'vitest'
import { UploadCheckError, uploadProgram } from '../src/index'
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
