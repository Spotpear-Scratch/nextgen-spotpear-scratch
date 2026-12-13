import { describe, expect, test } from 'vitest'
import { ReplError, TimeoutError } from '../src/index'
import { createRig, settle, text } from './helpers'

const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1

describe('Repl', () => {
  test('enterRaw interrupts and switches the board to the raw REPL', async () => {
    const { repl, port } = await createRig()
    await repl.enterRaw()
    expect(repl.inRaw).toBe(true)
    expect(port.board.mode).toBe('raw')
    expect(port.writtenText()).toBe('\r\x03\x03\x03\x03\r\x01')
  })

  test('exec returns stdout and enters raw mode on demand', async () => {
    const { repl, port } = await createRig()
    const result = await repl.exec('print(1)\r\nprint("two")\r\n')
    expect(result).toEqual({ stdout: '1\r\ntwo\r\n', stderr: '' })
    expect(repl.rawPasteSupported).toBe(true)
    expect(port.board.stats.rawPasteEntries).toBe(1)

    // Consecutive commands keep working (the prompt bookkeeping stays in step).
    expect((await repl.exec('print(3)\r\n')).stdout).toBe('3\r\n')
    expect((await repl.exec('pass\r\n')).stdout).toBe('')
  })

  test('exec throws a ReplError carrying the traceback', async () => {
    const { repl } = await createRig()
    const error = await repl.exec("print('before')\r\nraise ValueError('boom')\r\n").then(
      () => new Error('did not throw'),
      (e: unknown) => e,
    )
    if (!(error instanceof ReplError)) throw error
    expect(error.message).toBe('ValueError: boom')
    expect(error.stdout).toBe('before\r\n')
    expect(error.traceback).toBe(
      'Traceback (most recent call last):\r\n  File "<stdin>", line 2, in <module>\r\nValueError: boom\r\n',
    )
    // The REPL is still usable afterwards.
    expect((await repl.exec('print(1)\r\n')).stdout).toBe('1\r\n')
  })

  test.each([32, 128])('raw-paste flow control honours a %i-byte window', async (window) => {
    const { repl, port } = await createRig({ rawPasteWindow: window })
    const code = `${'x = ' + JSON.stringify('y'.repeat(997))}\r\n`
    expect(code.length).toBe(1005)
    await repl.exec(code)

    // The board acknowledged every consumed window; the host never had more than two windows in flight
    // and sent exactly the program.
    expect(port.board.stats.acks).toBe(Math.floor(code.length / window))
    const dataWrites = port.writes.slice(3).filter((w) => !(w.length === 1 && w[0] === 0x04))
    for (const write of dataWrites) expect(write.length).toBeLessThanOrEqual(2 * window)
    expect(text(port.writtenBytes())).toBe(`\r\x03\x03\x03\x03\r\x01\x05A\x01${code}\x04`)
    expect(dataWrites.length).toBeGreaterThanOrEqual(Math.ceil(code.length / (2 * window)))
  })

  test('falls back to the plain raw REPL on a board without raw-paste', async () => {
    const { repl, port } = await createRig({ rawPaste: false })
    const result = await repl.exec('print(1)\r\n')
    expect(result.stdout).toBe('1\r\n')
    expect(repl.rawPasteSupported).toBe(false)
    expect(port.board.stats.rawPasteEntries).toBe(0)
    await repl.exec('print(2)\r\n')
    // The raw-paste request is only tried once per connection.
    expect(count(port.writtenText(), '\x05A\x01')).toBe(1)
  })

  test('handles a board that refuses raw-paste with R\\x00', async () => {
    const { repl, port } = await createRig({ rawPaste: 'refused' })
    expect((await repl.exec('print(1)\r\n')).stdout).toBe('1\r\n')
    expect(repl.rawPasteSupported).toBe(false)
    expect((await repl.exec('print(2)\r\n')).stdout).toBe('2\r\n')
    expect(count(port.writtenText(), '\x05A\x01')).toBe(1)
  })

  test('plain raw REPL sends 256-byte chunks 10 ms apart', async () => {
    const { repl, port, clock } = await createRig({ rawPaste: false })
    const code = `${'x = ' + JSON.stringify('y'.repeat(600))}\r\n`
    await repl.enterRaw()
    const before = clock.now()
    await repl.exec(code)
    const dataWrites = port.writes.slice(2).filter((w) => w.length > 3)
    expect(dataWrites.map((w) => w.length)).toEqual([256, 256, code.length - 512])
    expect(clock.now() - before).toBeGreaterThanOrEqual(30)
  })

  test('exitRaw returns to the friendly REPL and softReset there runs main.py', async () => {
    const { repl, port } = await createRig({ files: { '/main.py': "print('hello from main')\n" } })
    await repl.enterRaw()
    await repl.exitRaw()
    expect(repl.inRaw).toBe(false)
    expect(port.board.mode).toBe('friendly')

    const seen: string[] = []
    repl.session.on('data', (chunk) => seen.push(text(chunk)))
    await repl.softReset()
    await repl.session.readUntil('>>> ', 1000)
    expect(port.board.stats.softReboots).toBe(1)
    expect(port.board.mainRuns).toBe(1)
    expect(seen.join('')).toContain('hello from main')
  })

  test('softReset in raw mode wipes the namespace and stays raw', async () => {
    const { repl, port } = await createRig({ files: { '/main.py': "print('hello from main')\n" } })
    await repl.enterRaw({ softReset: true })
    expect(repl.inRaw).toBe(true)
    expect(port.board.mode).toBe('raw')
    expect(port.board.mainRuns).toBe(0)
    expect(repl.namespaceEpoch).toBe(1)
    expect((await repl.exec('print(1)\r\n')).stdout).toBe('1\r\n')
  })

  test('a silent board makes exec time out on the virtual clock', async () => {
    const { repl, clock } = await createRig()
    const wall = Date.now()
    await expect(repl.exec('import machine\r\nmachine.bootloader()\r\n', { timeoutMs: 3000 })).rejects.toBeInstanceOf(
      TimeoutError,
    )
    expect(clock.now()).toBeGreaterThanOrEqual(3000)
    expect(clock.now()).toBeLessThan(3200)
    expect(Date.now() - wall).toBeLessThan(1000)
  })

  test('counts round trips', async () => {
    const { repl } = await createRig()
    await repl.exec('print(1)\r\n')
    // banner, R\x01, end-of-data ack, stdout, stderr: the prompt, window and credit were already queued
    expect(repl.roundTrips).toBeGreaterThanOrEqual(4)
    expect(repl.roundTrips).toBeLessThanOrEqual(6)
  })
})

describe('reset()', () => {
  test('forgets the raw-REPL state so the next command re-enters it', async () => {
    const { repl, port } = await createRig()
    await repl.exec('print(1)\r\n')
    expect(repl.inRaw).toBe(true)
    const before = port.writes.length
    repl.reset()
    expect(repl.inRaw).toBe(false)
    // The board was reset behind our back: the next command must send the raw-REPL sequence again.
    const { stdout } = await repl.exec('print(2)\r\n')
    expect(stdout).toContain('2')
    const sent = port.writes
      .slice(before)
      .map((w) => new TextDecoder().decode(w))
      .join('')
    expect(sent).toContain('\x01')
  })
})

// TODO 45: over a whole exchange, the console (the `output` listener) sees the friendly prompt and the
// `soft reboot` banner, never the raw REPL banner, the raw-paste handshake, `OK` or a helper's answer.
describe('Repl: what the console sees', () => {
  test('enterRaw / exec / exitRaw show only the friendly REPL; a friendly soft reset shows the banner', async () => {
    const { session, repl } = await createRig()
    const output: string[] = []
    const protocol: string[] = []
    session.on('output', (chunk) => output.push(text(chunk)))
    session.on('protocol', (chunk) => protocol.push(text(chunk)))

    await repl.enterRaw()
    expect(session.mode).toBe('protocol')
    const result = await repl.exec('print(1)')
    expect(result.stdout).toBe('1\r\n')
    await repl.exitRaw()
    expect(session.mode).toBe('output')

    const shown = output.join('')
    expect(shown).toContain('>>> ')
    expect(shown).not.toContain('raw REPL')
    expect(shown).not.toContain('R\x01')
    expect(shown).not.toContain('1\r\n\x04')
    const hidden = protocol.join('')
    expect(hidden).toContain('raw REPL; CTRL-B to exit')
    expect(hidden).toContain('R\x01')
    expect(hidden).toContain('1\r\n\x04')

    output.length = 0
    await repl.softReset()
    await settle(20)
    expect(output.join('')).toContain('soft reboot')
    expect(session.mode).toBe('output')

    repl.reset()
    expect(session.mode).toBe('output')
  })
})
