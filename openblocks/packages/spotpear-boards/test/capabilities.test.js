/**
 * The capability check (docs section 5): static calls against the API in force, pack requirements against the
 * board's features and API version, the peripheral states from a probe result, the merge into block states, the
 * tooltips and the upload gate.
 */
import { describe, expect, test } from 'vitest'
import { blockTooltip, checkCapabilities, getBundledBoard, missingOpcodes, peripheralState } from '../src/index.ts'

const c3 = getBundledBoard('spotpear-c3-minitv-144')
const board = {
  id: c3.id,
  deviceId: c3.manifest.deviceId,
  name: c3.manifest.name,
  manifest: c3.manifest,
  blocks: c3.blocks,
  api: c3.api,
}
const NOW = 1_700_000_000_000

const sensorPack = (overrides = {}) => ({
  id: 'sensors',
  pack: {
    packVersion: 1,
    id: 'sensors',
    name: 'Sensors',
    version: '1.2.0',
    boards: ['spotpear-c3-minitv-144'],
    requires: { api: '>=1.0', features: ['i2c', 'onewire'] },
    peripherals: [
      {
        id: 'bmp280',
        name: 'BMP280',
        bus: 'i2c',
        addresses: ['0x76', '0x77'],
        idRegister: { reg: '0xD0', len: 1, expect: ['0x58'] },
      },
      { id: 'aht20', name: 'AHT20', bus: 'i2c', addresses: ['0x38'] },
      { id: 'ds18b20', name: 'DS18B20', bus: 'onewire', family: '0x28' },
      { id: 'servo', name: 'Servo', bus: 'gpio' },
    ],
    driver: 'sensors.py',
    blocks: 'blocks.json',
    ...overrides,
  },
  blocks: {
    categories: [
      {
        id: 'sensors',
        name: 'Sensors',
        color1: '#111111',
        color2: '#222222',
        color3: '#333333',
        blocks: [
          {
            opcode: 'temperature',
            blockType: 'reporter',
            text: 'temperature',
            python: { code: 'sensors.temperature()', order: 'ATOMIC' },
          },
          { opcode: 'beep', blockType: 'command', text: 'beep', python: { code: 'set_pwm(1, 512)\nsleep(10)\n' } },
          { opcode: 'nope', blockType: 'command', text: 'nope', python: { code: 'no_such_function(1)\n' } },
        ],
      },
    ],
    hats: [
      {
        opcode: 'event_whensensorsready',
        blockType: 'hat',
        text: 'when ready',
        python: { hat: { kind: 'poll', name: 'on_ready', condition: 'sensors.ready()' } },
      },
    ],
  },
  driver: 'def temperature():\n    return 1\n\ndef ready():\n    return True\n',
  url: 'https://packs.test/sensors/pack.json',
  hash: 'abcdef0123456789',
})

const PROBE_ALL_PRESENT = {
  i2c: [{ bus: 0, addrs: [0x38, 0x76], ids: [{ addr: 0x76, reg: 0xd0, value: [0x58] }], error: null }],
  onewire: [
    { pin: 1, roms: ['28ff640e7c1c0327'], error: null },
    { pin: 6, roms: [], error: null },
  ],
  ms: 87,
}

describe('checkCapabilities, static', () => {
  test('no board: an empty report', () => {
    const report = checkCapabilities({ board: null, packs: [], now: NOW })
    expect(report).toEqual({
      board: null,
      api: {
        state: 'no-board',
        boardVersion: null,
        manifestVersion: null,
        source: 'none',
        firmwareVersion: null,
        expectedVersion: null,
      },
      packs: {},
      blocks: {},
      probe: null,
      checkedAt: NOW,
    })
  })

  test('every C3 block is ok against the manifest api.json, with its calls listed', () => {
    const report = checkCapabilities({ board, packs: [], now: NOW })
    expect(report.board).toEqual({
      id: 'spotpear-c3-minitv-144',
      deviceId: 'spotpear',
      name: 'SpotPear C3-1.44',
      features: ['gpio', 'pwm', 'adc', 'i2c', 'spi', 'uart', 'onewire', 'wifi', 'ble'],
    })
    expect(report.api).toMatchObject({
      state: 'no-board',
      manifestVersion: c3.manifest.firmware.apiVersion,
      source: 'manifest',
      boardVersion: null,
    })
    const states = new Set(Object.values(report.blocks).map((b) => b.state))
    expect(states).toEqual(new Set(['ok']))
    const setPin = report.blocks.spotpear_pin_setDigitalOutput
    expect(setPin.calls).toEqual([{ name: 'set_pin', ok: true }])
    expect(setPin.origin).toEqual({
      kind: 'board',
      id: 'spotpear-c3-minitv-144',
      name: 'SpotPear C3-1.44',
      version: c3.manifest.firmware.version,
    })
    expect(setPin.requirements).toEqual([])
    expect(report.blocks.event_whenspotpearbuttonpressed.calls.map((c) => c.name)).toEqual(['get_button'])
    expect(Object.keys(report.blocks)).toContain('event_whenspotpearbegin')
  })

  test('a pack: driver calls resolve, a missing function is ✗, features and peripherals feed the state', () => {
    const report = checkCapabilities({ board, packs: [sensorPack()], now: NOW })
    const pack = report.packs.sensors
    expect(pack.requirements).toEqual(['i2c', 'onewire'])
    // Not probed: the peripherals are unknown, so the pack is unknown and every block at least unknown.
    expect(pack.state).toBe('unknown')
    expect(pack.peripherals.bmp280.state).toBe('unknown')
    expect(pack.peripherals.servo).toMatchObject({ state: 'unknown', reason: expect.stringMatching(/GPIO/) })
    expect(report.blocks.spotpear_sensors_temperature).toMatchObject({
      state: 'unknown',
      calls: [{ name: 'sensors.temperature', ok: true }],
      requirements: ['i2c', 'onewire'],
      origin: {
        kind: 'pack',
        id: 'sensors',
        name: 'Sensors',
        version: '1.2.0',
        url: 'https://packs.test/sensors/pack.json',
        hash: 'abcdef0123456789',
      },
    })
    expect(report.blocks.spotpear_sensors_beep.calls.map((c) => c.name)).toEqual(['set_pwm', 'sleep'])
    expect(report.blocks.spotpear_sensors_nope).toMatchObject({ state: 'missing' })
    expect(report.blocks.spotpear_sensors_nope.reasons[0]).toMatchObject({
      kind: 'call',
      text: expect.stringMatching(/no_such_function/),
    })
    expect(report.blocks.event_whensensorsready.calls).toEqual([{ name: 'sensors.ready', ok: true }])
  })

  test('a required feature the board lacks is ✗; a board without any feature list makes it ?', () => {
    const missing = checkCapabilities({
      board,
      packs: [sensorPack({ requires: { features: ['dac'] }, peripherals: [] })],
      now: NOW,
    })
    expect(missing.packs.sensors).toMatchObject({
      state: 'missing',
      reasons: [{ kind: 'feature', requirement: 'dac' }],
    })
    expect(missing.blocks.spotpear_sensors_temperature.state).toBe('missing')
    const bare = { ...board, manifest: { ...board.manifest, features: [] } }
    const unknown = checkCapabilities({
      board: bare,
      packs: [sensorPack({ requires: { features: ['dac'] }, peripherals: [] })],
      now: NOW,
    })
    expect(unknown.packs.sensors.state).toBe('unknown')
    // A live feature list can satisfy the requirement.
    const live = checkCapabilities({
      board: bare,
      packs: [sensorPack({ requires: { features: ['dac'] }, peripherals: [] })],
      live: { features: ['dac'] },
      now: NOW,
    })
    expect(live.packs.sensors.state).toBe('ok')
    expect(live.board.features).toEqual(['dac'])
  })

  test('requires.api against the API in force: manifest, then the live board', () => {
    const packs = [sensorPack({ requires: { api: '>=1.10' }, peripherals: [] })] // ahead of the bundled 1.9.0
    expect(checkCapabilities({ board, packs, now: NOW }).packs.sensors).toMatchObject({
      state: 'missing',
      reasons: [{ kind: 'api', text: expect.stringContaining(`manifest says ${c3.manifest.firmware.apiVersion}`) }],
    })
    const newer = { ...c3.api, apiVersion: '1.10.0' }
    const report = checkCapabilities({
      board,
      packs,
      live: { api: newer, apiState: 'compatible', firmwareVersion: 'abc', expectedVersion: 'def' },
      now: NOW,
    })
    expect(report.packs.sensors.state).toBe('ok')
    expect(report.api).toEqual({
      state: 'compatible',
      boardVersion: '1.10.0',
      manifestVersion: c3.manifest.firmware.apiVersion,
      source: 'live',
      firmwareVersion: 'abc',
      expectedVersion: 'def',
    })
    const noVersion = {
      ...board,
      api: null,
      manifest: { ...board.manifest, firmware: { ...board.manifest.firmware, apiVersion: undefined } },
    }
    expect(checkCapabilities({ board: noVersion, packs, now: NOW }).packs.sensors).toMatchObject({
      state: 'unknown',
      reasons: [{ kind: 'api', text: expect.stringMatching(/not known/) }],
    })
  })

  test("a pack's target on the board replaces requires.api there", () => {
    const packs = [
      sensorPack({ requires: { api: '>=1.10' }, peripherals: [], targets: { [c3.id]: { api: '>=1.0' } } }),
    ]
    expect(checkCapabilities({ board, packs, now: NOW }).packs.sensors.state).toBe('ok')
    const other = [
      sensorPack({ requires: { api: '>=1.0' }, peripherals: [], targets: { [c3.id]: { api: '>=1.10' } } }),
    ]
    expect(checkCapabilities({ board, packs: other, now: NOW }).packs.sensors).toMatchObject({
      state: 'missing',
      reasons: [{ kind: 'api', text: expect.stringContaining('needs API >=1.10') }],
    })
  })

  test('an older live API (a function missing) marks the blocks that call it ✗', () => {
    const older = JSON.parse(JSON.stringify(c3.api))
    older.apiVersion = '0.9.0'
    delete older.modules.spotpear.functions.set_pwm
    const report = checkCapabilities({
      board,
      packs: [sensorPack({ peripherals: [] })],
      live: { api: older, apiState: 'older' },
      now: NOW,
    })
    expect(report.blocks.spotpear_pin_setPwmOutput).toMatchObject({
      state: 'missing',
      calls: [{ name: 'set_pwm', ok: false }],
    })
    expect(report.blocks.spotpear_pin_setDigitalOutput.state).toBe('ok')
    expect(report.blocks.spotpear_sensors_beep.state).toBe('missing')
    expect(report.api.state).toBe('older')
  })

  test('a board without api.json: calls are unknown, not missing', () => {
    const report = checkCapabilities({ board: { ...board, api: null }, packs: [], now: NOW })
    expect(report.api.source).toBe('none')
    expect(report.blocks.spotpear_pin_setDigitalOutput).toMatchObject({
      state: 'unknown',
      calls: [{ name: 'set_pin', ok: false, detail: 'no API to check against' }],
    })
  })

  test('a placeholder pack: every block is ✗ with the recorded reason', () => {
    const entry = { ...sensorPack(), placeholder: { reason: 'The pack is not in this browser' }, driver: null }
    const report = checkCapabilities({ board, packs: [entry], now: NOW })
    expect(report.packs.sensors).toMatchObject({
      state: 'missing',
      reasons: [{ kind: 'pack', text: 'The pack is not in this browser' }],
    })
    expect(report.blocks.spotpear_sensors_beep).toMatchObject({ state: 'missing', calls: [] })
  })
})

describe('peripheralState from a probe result', () => {
  const at = NOW - 1000
  const bmp = sensorPack().pack.peripherals[0]
  const aht = sensorPack().pack.peripherals[1]
  const ds = sensorPack().pack.peripherals[2]
  const servo = sensorPack().pack.peripherals[3]

  test('found with a matching id register is ✓', () => {
    expect(peripheralState(bmp, { result: PROBE_ALL_PRESENT, at }, NOW)).toEqual({
      state: 'ok',
      reason: 'BMP280 found at 0x76 on I2C bus 0 (id 0x58)',
      found: '0x76 on I2C bus 0',
      checkedAt: at,
    })
  })

  test('found without an id register is ?', () => {
    expect(peripheralState(aht, { result: PROBE_ALL_PRESENT, at }, NOW)).toMatchObject({
      state: 'unknown',
      found: '0x38 on I2C bus 0',
    })
  })

  test('absent from a scanned bus is ✗, an id mismatch is ✗ (a BME280 is not a BMP280)', () => {
    const empty = {
      i2c: [{ bus: 0, addrs: [], ids: [{ addr: 0x76, reg: 0xd0, value: null, error: 'no device' }], error: null }],
    }
    expect(peripheralState(bmp, { result: empty, at }, NOW)).toMatchObject({
      state: 'missing',
      reason: expect.stringMatching(/nothing answers at 0x76 \/ 0x77/),
    })
    const bme = { i2c: [{ bus: 0, addrs: [0x76], ids: [{ addr: 0x76, reg: 0xd0, value: [0x60] }], error: null }] }
    expect(peripheralState(bmp, { result: bme, at }, NOW)).toMatchObject({
      state: 'missing',
      reason: expect.stringMatching(/reads 0x60, not 0x58/),
    })
  })

  test('a bus that could not be scanned, or none scanned, is ?', () => {
    const failed = { i2c: [{ bus: 0, addrs: [], ids: [], error: 'ENODEV' }] }
    expect(peripheralState(bmp, { result: failed, at }, NOW)).toMatchObject({
      state: 'unknown',
      reason: expect.stringMatching(/scan failed/),
    })
    expect(peripheralState(bmp, { result: { onewire: [] }, at }, NOW)).toMatchObject({
      state: 'unknown',
      reason: expect.stringMatching(/no I2C bus/),
    })
    expect(peripheralState(bmp, { result: { error: 'probe request must be a JSON object' }, at }, NOW)).toMatchObject(
      { state: 'unknown' },
    )
    expect(peripheralState(bmp, null, NOW)).toMatchObject({
      state: 'unknown',
      reason: expect.stringMatching(/not been probed/),
      checkedAt: NOW,
    })
  })

  test('OneWire: family match is ✓, no ROM on any searched pin is ✗, wrong family is ✗, errors are ?', () => {
    expect(peripheralState(ds, { result: PROBE_ALL_PRESENT, at }, NOW)).toEqual({
      state: 'ok',
      reason: 'DS18B20 found on GPIO1 (ROM 28ff640e7c1c0327)',
      found: 'GPIO1',
      checkedAt: at,
    })
    expect(
      peripheralState(
        ds,
        {
          result: {
            onewire: [
              { pin: 1, roms: [] },
              { pin: 6, roms: [] },
            ],
          },
          at,
        },
        NOW,
      ),
    ).toMatchObject({ state: 'missing', reason: 'DS18B20 not found on GPIO 1, 6 (no ROM of family 0x28)' })
    expect(peripheralState(ds, { result: { onewire: [{ pin: 1, roms: ['10aa'] }] }, at }, NOW)).toMatchObject({
      state: 'missing',
    })
    expect(
      peripheralState({ ...ds, family: undefined }, { result: { onewire: [{ pin: 1, roms: ['10aa'] }] }, at }, NOW),
    ).toMatchObject({ state: 'ok' })
    expect(
      peripheralState(ds, { result: { onewire: [{ pin: 1, roms: [], error: 'boom' }] }, at }, NOW),
    ).toMatchObject({ state: 'unknown' })
    expect(peripheralState(ds, { result: { i2c: [] }, at }, NOW)).toMatchObject({
      state: 'unknown',
      reason: expect.stringMatching(/no GPIO was searched/),
    })
  })

  test('GPIO peripherals are always ?', () => {
    expect(peripheralState(servo, { result: PROBE_ALL_PRESENT, at }, NOW)).toMatchObject({
      state: 'unknown',
      reason: 'Servo sits on GPIO and cannot be detected; check the wiring',
    })
  })
})

describe('the merge with a probe, tooltips and the upload gate', () => {
  test('a probe result flows into the pack and block states', () => {
    const live = {
      api: c3.api,
      apiState: 'compatible',
      features: c3.manifest.features,
      probe: { result: PROBE_ALL_PRESENT, at: NOW - 500 },
    }
    const report = checkCapabilities({ board, packs: [sensorPack()], live, now: NOW })
    expect(report.probe).toEqual({ at: NOW - 500, ms: 87 })
    expect(report.packs.sensors.peripherals.bmp280.state).toBe('ok')
    expect(report.packs.sensors.peripherals.ds18b20.state).toBe('ok')
    expect(report.packs.sensors.peripherals.aht20.state).toBe('unknown')
    expect(report.packs.sensors.state).toBe('unknown')
    // Only the confirmable peripherals: the pack, and its blocks, are ✓.
    const confirmed = sensorPack({
      peripherals: [sensorPack().pack.peripherals[0], sensorPack().pack.peripherals[2]],
    })
    const ok = checkCapabilities({ board, packs: [confirmed], live, now: NOW })
    expect(ok.packs.sensors.state).toBe('ok')
    expect(ok.blocks.spotpear_sensors_temperature.state).toBe('ok')
    expect(ok.blocks.spotpear_sensors_nope.state).toBe('missing')
    const absent = checkCapabilities({
      board,
      packs: [confirmed],
      live: {
        ...live,
        probe: { result: { i2c: [{ bus: 0, addrs: [] }], onewire: [{ pin: 1, roms: [] }] }, at: NOW },
      },
      now: NOW,
    })
    expect(absent.packs.sensors.state).toBe('missing')
    expect(absent.blocks.spotpear_sensors_temperature.state).toBe('missing')
  })

  test('blockTooltip lists origin, calls, requirements, probe outcome and one action', () => {
    const live = {
      api: c3.api,
      apiState: 'compatible',
      features: c3.manifest.features,
      probe: { result: PROBE_ALL_PRESENT, at: NOW - 500 },
    }
    const report = checkCapabilities({ board, packs: [sensorPack()], live, now: NOW })
    const tip = blockTooltip(report, 'spotpear_sensors_temperature')
    expect(tip).toContain('? Cannot be determined')
    expect(tip).toContain('From pack Sensors 1.2.0\n  https://packs.test/sensors/pack.json\n  hash abcdef012345…')
    expect(tip).toContain(`Calls (board API ${c3.manifest.firmware.apiVersion}):\n  ✓ sensors.temperature()`)
    expect(tip).toContain('Requires:\n  ✓ i2c\n  ✓ onewire')
    expect(tip).toMatch(/Peripherals \(probed \d\d:\d\d:\d\d, 87 ms\):/)
    expect(tip).toContain('  ✓ BMP280 found at 0x76 on I2C bus 0 (id 0x58)')
    expect(tip).toContain('  ? a device answers at 0x38 on I2C bus 0, but AHT20 has no id register')
    expect(tip).toContain('  ? Servo sits on GPIO')
    expect(tip.split('\n').pop()).toBe(
      'Connect the board and press Refresh to check, or confirm the wiring yourself.',
    )
    const boardTip = blockTooltip(report, 'spotpear_pin_setDigitalOutput')
    expect(boardTip).toBe(
      `✓ Works on this board\nFrom board SpotPear C3-1.44 (firmware ${c3.manifest.firmware.version})\nCalls (board API ${c3.manifest.firmware.apiVersion}):\n  ✓ set_pin()\nReady to use.`,
    )
    // In another language each line is said, and the marks, names, versions and calls stay.
    const said = blockTooltip(report, 'spotpear_pin_setDigitalOutput', (text) => `«${text}»`)
    expect(said).toBe(
      `✓ «Works on this board»\n«From board SpotPear C3-1.44 (firmware ${c3.manifest.firmware.version})»\n«Calls (board API ${c3.manifest.firmware.apiVersion}):»\n  ✓ set_pin()\n«Ready to use.»`,
    )
    const packTip = blockTooltip(report, 'spotpear_sensors_temperature', (text) => `«${text}»`)
    expect(packTip).toContain('  ✓ «BMP280 found at 0x76 on I2C bus 0 (id 0x58)»')
    expect(packTip).toContain('«From pack «Sensors» 1.2.0»\n  https://packs.test/sensors/pack.json')
    const nope = blockTooltip(report, 'spotpear_sensors_nope')
    expect(nope).toContain('✗ Cannot run on this board')
    expect(nope).toContain('  ✗ no_such_function() — missing:')
    expect(blockTooltip(report, 'nothing')).toBeNull()
    expect(blockTooltip(null, 'nothing')).toBeNull()
  })

  test('missingOpcodes: only ✗ blocks the project uses, once each', () => {
    const report = checkCapabilities({ board, packs: [sensorPack()], now: NOW })
    expect(
      missingOpcodes(report, [
        'spotpear_sensors_nope',
        'spotpear_pin_setDigitalOutput',
        'spotpear_sensors_nope',
        'unknown_op',
      ]),
    ).toEqual(['spotpear_sensors_nope'])
    expect(missingOpcodes(null, ['x'])).toEqual([])
  })
})
