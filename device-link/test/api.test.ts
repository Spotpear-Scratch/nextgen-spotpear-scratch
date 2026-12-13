import { describe, expect, test } from 'vitest'
import { boardApi, buildProbeRequest, probe, probePeripherals, ReplError, TimeoutError } from '../src/index'
import { createRig } from './helpers'

const INFO = {
  board: 'spotpear-c3-minitv-144',
  machine: 'Spotpear C3-1.44 MiniTV (version 0399752360)',
  api: '1.0.0',
  features: ['i2c'],
}
const API = { apiVersion: '1.0.0', board: 'spotpear-c3-minitv-144', modules: { spotpear: { functions: {} } } }

describe('boardApi', () => {
  test('reads the table as pieces of at most 120 characters, one per line (API 1.1)', async () => {
    const big = {
      ...API,
      modules: {
        spotpear: {
          functions: Object.fromEntries(
            Array.from({ length: 60 }, (_, i) => [
              `fn_${i}`,
              {
                params: [{ name: 'a' }, { name: 'b', default: '"x y"' }],
                required: 1,
                varargs: false,
                kwargs: false,
              },
            ]),
          ),
          constants: [],
          classes: {},
        },
      },
    }
    const { repl, session } = await createRig({ boardInfo: INFO, boardApi: big })
    let received = ''
    session.on('data', (chunk) => {
      received += new TextDecoder().decode(chunk)
    })
    expect(await boardApi(repl)).toEqual({ api: big, reason: 'ok', error: null })
    // What crossed the wire: the JSON in pieces, each on its own line, none longer than 120 characters.
    // Drop the raw-REPL framing (the `OK` ack, the two EOT bytes and the `>` prompt) before measuring.
    // Strip the raw-REPL framing around the program's output: the banner, the raw-paste acknowledgement
    // (`R\x01` + window size + `\x01`), the EOT bytes and the prompts. What is left is one piece per line.
    const pieces = received
      .replace(/raw REPL; CTRL-B to exit/g, '')
      // eslint-disable-next-line no-control-regex -- the raw-paste handshake bytes are what is stripped
      .replace(/R\x01[\s\S]{2}\x01/g, '')
      // eslint-disable-next-line no-control-regex -- the raw REPL's end-of-output byte and prompt
      .replace(/[\x04>]/g, '')
      .split('\r\n')
      .map((l) => l.replace(/^OK/, ''))
      .filter((l) => l.length > 0)
    expect(pieces.length).toBeGreaterThan(5)
    expect(Math.max(...pieces.map((l) => l.length))).toBeLessThanOrEqual(120)
    expect(JSON.parse(pieces.join(''))).toEqual(big)
  })

  test('falls back to the one-line api() on an API 1.0 board', async () => {
    const { repl } = await createRig({ boardInfo: INFO, boardApi: API, boardApiLines: false })
    expect(await boardApi(repl)).toEqual({ api: API, reason: 'ok', error: null })
  })

  test('returns the frozen api.json', async () => {
    const { repl } = await createRig({ boardInfo: INFO, boardApi: API })
    expect(await boardApi(repl)).toEqual({ api: API, reason: 'ok', error: null })
  })

  test('missing when the build has no spotpear_board module or no api()', async () => {
    const noModule = await createRig()
    expect(await boardApi(noModule.repl)).toMatchObject({
      api: null,
      reason: 'missing',
      error: expect.stringMatching(/spotpear_board/) as unknown,
    })
    const noApi = await createRig({ boardInfo: INFO })
    expect(await boardApi(noApi.repl)).toMatchObject({
      api: null,
      reason: 'missing',
      error: expect.stringMatching(/no attribute 'api'/) as unknown,
    })
  })

  test('invalid when api() prints something that is not an object', async () => {
    const { repl } = await createRig({ boardInfo: INFO, boardApi: [1, 2] as unknown as Record<string, unknown> })
    expect(await boardApi(repl)).toMatchObject({ api: null, reason: 'invalid' })
  })

  test('a board without MicroPython answers nothing: the probe times out', async () => {
    const { repl } = await createRig({ micropython: false, timeoutMs: 500 })
    await expect(probe(repl)).rejects.toBeInstanceOf(TimeoutError)
  })
})

describe('buildProbeRequest', () => {
  const buses = { i2c: [{ bus: 0, sda: 6, scl: 7, freq: 100000 }], onewire: { pins: [1, 6] } }
  const bmp = { bus: 'i2c' as const, addresses: ['0x76', 0x77], idRegister: { reg: '0xD0', len: 1 } }
  const aht = { bus: 'i2c' as const, addresses: ['0x38'] }
  const ds = { bus: 'onewire' as const }
  const servo = { bus: 'gpio' as const }

  test('scans every board bus with the id registers of every addressed peripheral, searches OneWire pins', () => {
    expect(buildProbeRequest([bmp, aht, ds, servo], buses)).toEqual({
      i2c: [
        {
          bus: 0,
          sda: 6,
          scl: 7,
          freq: 100000,
          ids: [
            { addr: 0x76, reg: 0xd0, len: 1 },
            { addr: 0x77, reg: 0xd0, len: 1 },
          ],
        },
      ],
      onewire: [{ pin: 1 }, { pin: 6 }],
    })
  })

  test('falls back to bus 0 on default pins without a bus map; no OneWire pins means no search', () => {
    expect(buildProbeRequest([aht, ds], null)).toEqual({ i2c: [{ bus: 0, ids: [] }] })
  })

  test('nothing to probe: null', () => {
    expect(buildProbeRequest([servo], buses)).toBeNull()
    expect(buildProbeRequest([], buses)).toBeNull()
    expect(buildProbeRequest([ds], { i2c: [] })).toBeNull()
  })

  test('soft buses and duplicate ids', () => {
    expect(buildProbeRequest([bmp, bmp], { i2c: [{ bus: 1, sda: 2, scl: 3, soft: true }] })).toEqual({
      i2c: [
        {
          bus: 1,
          sda: 2,
          scl: 3,
          soft: true,
          ids: [
            { addr: 0x76, reg: 0xd0, len: 1 },
            { addr: 0x77, reg: 0xd0, len: 1 },
          ],
        },
      ],
    })
  })
})

describe('probePeripherals against the fake board', () => {
  const request = {
    i2c: [
      {
        bus: 0,
        sda: 6,
        scl: 7,
        freq: 100000,
        ids: [
          { addr: 0x76, reg: 0xd0, len: 1 },
          { addr: 0x77, reg: 0xd0, len: 1 },
        ],
      },
    ],
    onewire: [{ pin: 1 }, { pin: 6 }],
  }

  test('present devices, id values and ROMs come from the table', async () => {
    const { repl, port } = await createRig({
      boardInfo: INFO,
      probe: {
        i2c: { 0: { addrs: [0x76, 0x38], regs: { 0x76: { 0xd0: [0x58] } } } },
        onewire: { 1: ['28ff640e7c1c0327'] },
      },
    })
    expect(await probePeripherals(repl, request)).toEqual({
      i2c: [
        {
          bus: 0,
          addrs: [0x38, 0x76],
          ids: [
            { addr: 0x76, reg: 0xd0, value: [0x58] },
            { addr: 0x77, reg: 0xd0, value: null, error: 'no device' },
          ],
          error: null,
        },
      ],
      onewire: [
        { pin: 1, roms: ['28ff640e7c1c0327'], error: null },
        { pin: 6, roms: [], error: null },
      ],
      ms: 5,
    })
    expect(port.board.probeRequests).toEqual([request])
    expect(port.board.mode).toBe('raw')
  })

  test('an empty table scans empty; bus and pin errors are reported per entry', async () => {
    const { repl } = await createRig({
      boardInfo: INFO,
      probe: { i2c: { 0: { addrs: [], error: 'ENODEV' } }, onewire: { 1: { error: 'boom' } } },
    })
    const result = await probePeripherals(repl, request)
    expect(result.i2c?.[0]).toEqual({ bus: 0, addrs: [], ids: [], error: 'ENODEV' })
    expect(result.onewire).toEqual([
      { pin: 1, roms: [], error: 'boom' },
      { pin: 6, roms: [], error: null },
    ])
    const empty = await createRig({ boardInfo: INFO, probe: {} })
    expect((await probePeripherals(empty.repl, { sd: true })).sd).toEqual({
      present: false,
      error: 'no SD card support in this firmware',
    })
  })

  test('a firmware without probe() raises', async () => {
    const { repl } = await createRig({ boardInfo: INFO })
    await expect(probePeripherals(repl, request)).rejects.toBeInstanceOf(ReplError)
  })
})
