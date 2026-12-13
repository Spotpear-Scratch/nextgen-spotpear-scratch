import { describe, expect, test } from 'vitest'
import { TimeoutError, parseBuildDate, parseMachineVersion, parseUname, probe } from '../src/index'
import { createRig } from './helpers'

describe('probe', () => {
  test('uses spotpear_board.info() when the firmware has it', async () => {
    const { repl } = await createRig({
      boardInfo: {
        board: 'Spotpear S3-1.28 Box',
        machine: 'Spotpear S3-1.28 Box (version abc123)',
        version: '1.25.0',
        firmwareVersion: 'abc123',
        features: ['display', 'touch', 'audio'],
      },
    })
    const info = await probe(repl)
    expect(info).toMatchObject({
      board: 'Spotpear S3-1.28 Box',
      machine: 'Spotpear S3-1.28 Box (version abc123)',
      version: '1.25.0',
      firmwareVersion: 'abc123',
      features: ['display', 'touch', 'audio'],
      source: 'spotpear_board',
    })
    // info() without a build date: os.uname().version supplies it (the fake board's default banner)
    expect(info.built).toBe('2024-11-29')
  })

  test('a build date reported by info() is taken as is, without a second exec', async () => {
    const { repl, port } = await createRig({
      boardInfo: { board: 'spotpear-c3-minitv-144', machine: 'M (version abc)', built: '2026-09-10' },
    })
    const before = port.board.stats.execs
    const info = await probe(repl)
    expect(info.built).toBe('2026-09-10')
    const withBuilt = port.board.stats.execs - before
    const plain = await createRig({ boardInfo: { board: 'spotpear-c3-minitv-144', machine: 'M (version abc)' } })
    const start = plain.port.board.stats.execs
    expect((await probe(plain.repl)).built).toBe('2024-11-29')
    expect(plain.port.board.stats.execs - start).toBe(withBuilt + 1)
    expect(parseBuildDate('v1.24.1 on 2024-11-29')).toBe('2024-11-29')
    expect(parseBuildDate('v1.20.0-2510.gacfeb7b7e.dirty on 2026-09-10')).toBe('2026-09-10')
    expect(parseBuildDate('1.24.1')).toBeNull()
    expect(parseBuildDate(null)).toBeNull()
  })

  test('info() is a JSON line on the board; a double-encoded answer is still understood', async () => {
    const { repl } = await createRig({ boardInfo: { board: 'spotpear-c3-minitv-144', api: '1.0.0', machine: 'M' } })
    const { stdout } = await repl.exec('import spotpear_board\r\nprint(spotpear_board.info())\r\n')
    expect(JSON.parse(stdout.trim())).toMatchObject({ board: 'spotpear-c3-minitv-144' })
    const wrapped = await repl.exec('import json,spotpear_board\r\nprint(json.dumps(spotpear_board.info()))\r\n')
    expect(typeof JSON.parse(wrapped.stdout.trim())).toBe('string')
    const info = await probe(repl)
    expect(info.source).toBe('spotpear_board')
    expect(info.machine).toBe('M')
  })

  test('falls back to os.uname() on older firmware', async () => {
    const { repl, port } = await createRig()
    const info = await probe(repl)
    expect(info).toMatchObject({
      board: 'Spotpear C3-1.44 MiniTV',
      machine: 'Spotpear C3-1.44 MiniTV (version 51c793e3bd)',
      version: '1.24.1',
      firmwareVersion: '51c793e3bd',
      features: [],
      source: 'uname',
      built: '2024-11-29',
    })
    expect(info.raw).toMatchObject({ sysname: 'esp32', release: '1.24.1' })
    expect(port.board.mode).toBe('raw')
  })

  test('derives the firmware version from the machine string when info() lacks it', async () => {
    const { repl } = await createRig({ boardInfo: { machine: 'Spotpear C3-1.44 MiniTV (version 51c793e3bd)' } })
    const info = await probe(repl)
    expect(info.board).toBe('Spotpear C3-1.44 MiniTV')
    expect(info.firmwareVersion).toBe('51c793e3bd')
    expect(info.version).toBe('')
  })

  test('parseUname and parseMachineVersion', () => {
    const fields = parseUname(
      "(sysname='esp32', nodename='esp32', release='1.24.1', version='v1.24.1 on 2024-11-29', machine='It\\'s (version 1)')",
    )
    expect(fields).toEqual({
      sysname: 'esp32',
      nodename: 'esp32',
      release: '1.24.1',
      version: 'v1.24.1 on 2024-11-29',
      machine: "It's (version 1)",
    })
    expect(parseMachineVersion('Spotpear C3-1.44 MiniTV (version 51c793e3bd)')).toBe('51c793e3bd')
    expect(parseMachineVersion('Generic ESP32C3 module with ESP32C3')).toBeNull()
  })

  test('a board that keeps printing but never shows a prompt fails within the identification deadline', async () => {
    // A vendor firmware's log (or a boot loop): bytes keep arriving, so only the caller's deadline ends it.
    const { repl, clock, port } = await createRig({
      micropython: false,
      chatter: 'I (1234) boot: not a MicroPython board\r\n',
      chatterMs: 50,
    })
    await expect(probe(repl, { timeoutMs: 2500 })).rejects.toBeInstanceOf(TimeoutError)
    expect(clock.now()).toBeGreaterThanOrEqual(2500)
    expect(clock.now()).toBeLessThan(2800)
    expect(port.stats.bytesRead).toBeGreaterThan(0)
  })

  test('the deadline option is per exchange and defaults to the REPL setting', async () => {
    const { repl, clock } = await createRig({ micropython: false, timeoutMs: 1000 })
    await expect(probe(repl)).rejects.toBeInstanceOf(TimeoutError)
    expect(clock.now()).toBeGreaterThanOrEqual(1000)
    expect(clock.now()).toBeLessThan(1300)
  })
})
