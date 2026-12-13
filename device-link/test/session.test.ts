import { describe, expect, test } from 'vitest'
import { FakeSerialPort, indexOfBytes, SerialSession, TimeoutError, VirtualClock } from '../src/index'
import { createRig, settle, text } from './helpers'

describe('SerialSession', () => {
  test('delivers raw chunks, including a prompt without a newline', async () => {
    const { session, port } = await createRig()
    const chunks: string[] = []
    session.on('data', (chunk) => chunks.push(text(chunk)))

    await session.write('\r')
    const got = text(await session.readUntil('>>> ', 1000))
    expect(got).toBe('\r\n>>> ')
    // The board writes the newline and the prompt separately; the prompt arrives as its own chunk.
    expect(chunks).toEqual(['\r\n', '>>> '])
    expect(port.stats.chunksRead).toBe(2)
  })

  test('echoes typed text and prints results in the friendly REPL', async () => {
    const { session } = await createRig()
    await session.write('print(1)\r')
    const got = text(await session.readUntil('>>> ', 1000))
    expect(got).toBe('print(1)\r\n1\r\n>>> ')
  })

  test('readUntil times out on the virtual clock without waiting for real time', async () => {
    const { session, clock } = await createRig()
    const started = clock.now()
    const wall = Date.now()
    await expect(session.readUntil('never', 500)).rejects.toBeInstanceOf(TimeoutError)
    expect(clock.now() - started).toBe(500)
    expect(Date.now() - wall).toBeLessThan(500)
  })

  test('the timeout error carries what had arrived and leaves it queued', async () => {
    const { session } = await createRig()
    await session.write('ab')
    const error = await session.readUntil('zzz', 200).then(
      () => new Error('did not time out'),
      (e: unknown) => e,
    )
    if (!(error instanceof TimeoutError)) throw error
    expect(text(error.partial)).toBe('ab')
    expect(text(session.readAvailable())).toBe('ab')
  })

  test('readExact and readAvailable consume the queue in order', async () => {
    const { session } = await createRig()
    await session.write('xy')
    expect(text(await session.readExact(2, 1000))).toBe('xy')
    expect(session.available).toBe(0)
    expect(session.readAvailable()).toHaveLength(0)
    await session.write('z')
    expect(text(await session.readExact(1, 1000))).toBe('z')
  })

  test('discard drops queued bytes', async () => {
    const { session } = await createRig()
    await session.write('abc')
    await session.readUntil('c', 1000)
    await session.write('d')
    await settle(10)
    expect(session.available).toBe(1)
    session.discard()
    expect(session.available).toBe(0)
  })

  test('release keeps the port and emits no close; close emits close once', async () => {
    const { session, port } = await createRig()
    let closes = 0
    session.on('close', () => closes++)

    await session.release()
    expect(session.isOpen).toBe(false)
    expect(port.state).toBe('closed')
    expect(closes).toBe(0)

    await session.reopen()
    expect(session.isOpen).toBe(true)
    expect(port.openCount).toBe(2)
    await session.write('\r')
    expect(text(await session.readUntil('>>> ', 1000))).toBe('\r\n>>> ')

    await session.close()
    expect(closes).toBe(1)
    await session.close()
    expect(closes).toBe(1)
    await expect(session.write('x')).rejects.toThrow('not open')
  })

  test('a device disconnect ends the session with a close event', async () => {
    const { session, port } = await createRig()
    const closed = new Promise<void>((resolve) => session.on('close', resolve))
    const pending = session.readUntil('never', 5000)
    port.simulateDisconnect()
    await closed
    expect(session.isOpen).toBe(false)
    await expect(pending).rejects.toThrow('disconnected')
  })

  test('a non-fatal read error is reported and reading resumes on the fresh readable', async () => {
    const { session, port } = await createRig()
    const errors: string[] = []
    session.on('error', (error) => errors.push(error.message))
    let closed = false
    session.on('close', () => {
      closed = true
    })
    port.simulateReadError('BreakError')
    await settle()
    expect(session.isOpen).toBe(true)
    expect(closed).toBe(false)
    expect(errors).toEqual(['Serial BreakError (recovered)'])
    await session.write('\r')
    expect(text(await session.readUntil('>>> ', 1000))).toBe('\r\n>>> ')
  })

  test('setBaudRate reopens the port with the new rate', async () => {
    const { session, port } = await createRig()
    expect(port.openOptions?.baudRate).toBe(115200)
    await session.setBaudRate(921600)
    expect(port.openOptions?.baudRate).toBe(921600)
    expect(port.openCount).toBe(2)
    expect(session.isOpen).toBe(true)
  })

  test('old bytes are trimmed past maxQueued while nobody is reading', async () => {
    const clock = new VirtualClock()
    const port = new FakeSerialPort({ clock, rttMs: 20 })
    const session = await SerialSession.open(port, { clock, maxQueued: 8 })
    await session.write('abcdefghijkl')
    await settle(40)
    expect(session.available).toBeLessThanOrEqual(8)
    expect(text(session.readAvailable())).toBe('efghijkl')
  })

  test('indexOfBytes finds byte sequences within the valid length', () => {
    const buf = new TextEncoder().encode('hello world')
    expect(indexOfBytes(buf, buf.length, new TextEncoder().encode('world'))).toBe(6)
    expect(indexOfBytes(buf, 8, new TextEncoder().encode('world'))).toBe(-1)
    expect(indexOfBytes(buf, buf.length, new TextEncoder().encode('o'), 5)).toBe(7)
    expect(indexOfBytes(buf, buf.length, new Uint8Array(0), 3)).toBe(3)
  })

  test('a port the page still holds open is closed and taken over, with a note', async () => {
    // a flash or a reset that ended half-way left the port open with its streams released
    const port = new FakeSerialPort({ rttMs: 20, clock: new VirtualClock() })
    await port.open({ baudRate: 115200 })
    expect(port.state).toBe('open')
    const session = new SerialSession(port)
    const notes: string[] = []
    session.on('error', (error) => notes.push(error.message))
    await session.open()
    expect(session.isOpen).toBe(true)
    expect(port.openCount).toBe(2)
    expect(notes).toEqual(['The port was still open from an earlier session; closed and reopened'])
    await session.close()
    expect(port.state).toBe('closed')
  })
})

// TODO 45: the console shows the program's output and the REPL's prompts; protocol traffic goes to its own
// listeners.
describe('SerialSession: output versus protocol', () => {
  test('in output mode (the friendly REPL) unclaimed bytes are output as they arrive', async () => {
    const { session } = await createRig()
    const output: string[] = []
    const protocol: string[] = []
    session.on('output', (chunk) => output.push(text(chunk)))
    session.on('protocol', (chunk) => protocol.push(text(chunk)))
    expect(session.mode).toBe('output')
    await session.write('print(1)\r')
    await settle(20)
    expect(output.join('')).toBe('print(1)\r\n1\r\n>>> ')
    expect(protocol).toEqual([])
    // Shown, but still there for a read that wants them; such a read reports nothing twice.
    expect(session.available).toBeGreaterThan(0)
    expect(text(await session.readUntil('>>> ', 1000))).toBe('print(1)\r\n1\r\n>>> ')
    expect(protocol).toEqual([])
    expect(output.join('')).toBe('print(1)\r\n1\r\n>>> ')
  })

  test('a read says what the bytes it consumes are; the marker of an output read is output too', async () => {
    const { session } = await createRig()
    const output: string[] = []
    const protocol: string[] = []
    session.on('output', (chunk) => output.push(text(chunk)))
    session.on('protocol', (chunk) => protocol.push(text(chunk)))
    session.mode = 'protocol'
    await session.write('print(1)\r')
    const echo = text(await session.readUntil('1\r\n', 1000))
    expect(echo).toBe('print(1)\r\n1\r\n')
    expect(protocol.join('')).toBe('print(1)\r\n1\r\n')
    expect(output).toEqual([])
    const prompt = text(await session.readUntil('>>> ', 1000, 'output'))
    expect(prompt).toBe('>>> ')
    expect(output.join('')).toBe('>>> ')
  })

  test('in protocol mode unclaimed bytes wait for the next read; switching to output mode flushes them', async () => {
    const { session } = await createRig()
    const output: string[] = []
    const protocol: string[] = []
    session.on('output', (chunk) => output.push(text(chunk)))
    session.on('protocol', (chunk) => protocol.push(text(chunk)))
    session.mode = 'protocol'
    await session.write('print(2)\r')
    await settle(20)
    expect(output).toEqual([])
    expect(protocol).toEqual([])
    expect(session.available).toBeGreaterThan(0)
    session.mode = 'output'
    expect(output.join('')).toBe('print(2)\r\n2\r\n>>> ')
    // Half shown, half not: a protocol read reports only what the output listeners have not seen.
    session.mode = 'protocol'
    await session.write('print(3)\r')
    await settle(20)
    expect(text(await session.readUntil('>>> ', 1000))).toBe('print(2)\r\n2\r\n>>> ')
    expect(protocol).toEqual([])
    expect(text(await session.readUntil('>>> ', 1000))).toBe('print(3)\r\n3\r\n>>> ')
    expect(protocol.join('')).toBe('print(3)\r\n3\r\n>>> ')
  })

  test('discard and readAvailable count as protocol; data still carries everything', async () => {
    const { session } = await createRig()
    const all: string[] = []
    const protocol: string[] = []
    session.on('data', (chunk) => all.push(text(chunk)))
    session.on('protocol', (chunk) => protocol.push(text(chunk)))
    session.mode = 'protocol'
    await session.write('ab\r')
    await settle(20)
    session.discard()
    expect(protocol.join('')).toBe(all.join(''))
    await session.write('c\r')
    await settle(20)
    const rest = text(session.readAvailable())
    expect(rest.length).toBeGreaterThan(0)
    expect(protocol.join('')).toBe(all.join(''))
  })
})
