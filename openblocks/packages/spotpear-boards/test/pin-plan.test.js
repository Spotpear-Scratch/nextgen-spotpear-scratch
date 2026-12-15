/**
 * The pin plan (docs/design-engines-and-packs.md decision 5): claims and conflicts computed from the blocks of a
 * workspace, the catalogue metadata and the board manifest.
 */
import { describe, expect, test } from 'vitest'
import { computePinPlan, getBundledBoard, planIssueText, planMeta } from '../src/index.ts'

const c3 = getBundledBoard('spotpear-c3-minitv-144')
const DEVICE = c3.manifest.deviceId
const meta = planMeta(c3.blocks, DEVICE)
const op = (category, opcode) => `${DEVICE}_${category}_${opcode}`
const block = (id, type, fields = {}) => ({ id, type, fields })

describe('planMeta', () => {
  test('reads pin menus, engine menus, provides and needs from the catalogue', () => {
    expect(meta[op('engines', 'enableI2c')]).toEqual({
      pins: { SDA: 'i2c', SCL: 'i2c' },
      engines: { N: 'i2c' },
      provides: { protocol: 'i2c', number: 'N' },
      needs: null,
    })
    expect(meta[op('pin', 'setDigitalOutput')]).toEqual({
      pins: { PIN: '' },
      engines: {},
      provides: null,
      needs: null,
    })
    expect(meta[op('sound', 'playTone')]).toMatchObject({ needs: 'audio' })
    expect(meta[op('sound', 'soundOutput')]).toMatchObject({ engines: { OUTPUT: 'audio' } })
    expect(meta[op('engines', 'i2cScan')]).toMatchObject({ engines: { N: 'i2c' } })
    expect(meta[op('console', 'consolePrint')]).toBeUndefined()
  })
})

describe('computePinPlan', () => {
  test("a pin the board does not have is marked (a 2025 project's P0; design-project-upgrades decision 9)", () => {
    const blocks = [
      block('a', op('pin', 'setDigitalOutput'), { PIN: '0', LEVEL: '1' }),
      block('b', op('pin', 'readDigitalPin'), { PIN: '9' }),
      block('c', op('pin', 'setDigitalOutput'), { PIN: '1', LEVEL: '1' }),
      block('d', op('engines', 'enableI2c'), { N: '2', SDA: '0', SCL: '5', FREQ: '100' }),
    ]
    const plan = computePinPlan(blocks, meta, c3.manifest)
    expect(plan.issues.a).toEqual(['pin 0 does not exist on this board: choose one of IO1, IO6, IO7, IO20, IO21'])
    expect(plan.issues.b).toEqual(['pin 9 does not exist on this board: choose one of IO1, IO6, IO7, IO20, IO21'])
    expect(plan.issues.c).toEqual([])
    expect(plan.issues.d).toEqual(['pin 0 does not exist on this board: choose one of IO1, IO6, IO7, IO20, IO21'])
    expect(
      plan.claims.some((claim) => claim.pin === '0'),
      'a pin that does not exist claims nothing',
    ).toBe(false)
  })

  test('an empty workspace has the implicit I2C #1 and no issues', () => {
    const plan = computePinPlan([], meta, c3.manifest)
    expect(plan.issues).toEqual({})
    expect(plan.engines).toEqual([{ protocol: 'i2c', n: 1, blockId: null, source: 'implicit' }])
  })

  test('an enable block creates the engine and claims its pins; a Pins block on one of them conflicts', () => {
    const blocks = [
      block('a', op('engines', 'enableI2c'), { N: '1', SDA: '2', SCL: '5', FREQ: '100' }),
      block('b', op('pin', 'setDigitalOutput'), { PIN: '2', LEVEL: '1' }),
      block('c', op('pin', 'setDigitalOutput'), { PIN: '1', LEVEL: '1' }),
      block('d', op('pin', 'readDigitalPin'), { PIN: '1' }),
    ]
    const plan = computePinPlan(blocks, meta, c3.manifest)
    expect(plan.engines).toEqual([{ protocol: 'i2c', n: 1, blockId: 'a', source: 'block' }])
    expect(plan.issues.a).toEqual(['IO6 is also used by a Pins block'])
    expect(plan.issues.b).toEqual(['IO6 is also used by I2C #1 SDA'])
    // Two Pins blocks may share a pin.
    expect(plan.issues.c).toEqual([])
    expect(plan.issues.d).toEqual([])
    expect(planIssueText(plan, 'b')).toBe('IO6 is also used by I2C #1 SDA')
    expect(planIssueText(plan, 'c')).toBeNull()
  })

  test('two engines on one pin, the same engine twice, a number the board lacks', () => {
    const blocks = [
      block('a', op('engines', 'enableUart'), { N: '1', TX: '1', RX: '5', BAUD: '9600' }),
      block('b', op('engines', 'enableSpi'), { N: '1', CLK: '2', MOSI: '5', MISO: 'None', BAUD: '1000000' }),
      block('c', op('engines', 'enablePwm'), { N: '1', PIN: '3', FREQ: '1000' }),
      block('d', op('engines', 'enablePwm'), { N: '1', PIN: '4', FREQ: '2000' }),
      block('e', op('engines', 'enableUart'), { N: '3', TX: '3', RX: '4', BAUD: '9600' }),
    ]
    const plan = computePinPlan(blocks, meta, c3.manifest)
    expect(plan.issues.a).toEqual(['IO7 is also used by SPI #1 MOSI'])
    expect(plan.issues.b).toEqual(['IO7 is also used by UART #1 RX'])
    expect(plan.issues.c).toContain('PWM #1 is enabled 2 times')
    expect(plan.issues.d).toContain('PWM #1 is enabled 2 times')
    expect(plan.issues.e).toEqual([
      'this board only has UART #1..2',
      'IO21 is also used by PWM #1 PIN',
      'IO20 is also used by PWM #1 PIN',
    ])
  })

  test('a reference to an engine nobody enabled; the implicit I2C #1 counts and claims the default pins', () => {
    const blocks = [
      block('a', op('engines', 'i2cScan'), { N: '2' }),
      block('b', op('engines', 'i2cScan'), { N: '1' }),
      block('c', op('engines', 'uartWrite'), { N: '1', TEXT: null }),
      block('d', op('pin', 'setDigitalOutput'), { PIN: '5', LEVEL: '0' }),
    ]
    const plan = computePinPlan(blocks, meta, c3.manifest)
    expect(plan.issues.a).toEqual(['I2C #2 is not enabled: add an "enable I2C #2" block'])
    expect(plan.issues.b).toEqual([])
    expect(plan.issues.c).toEqual(['UART #1 is not enabled: add an "enable UART #1" block'])
    expect(plan.issues.d).toEqual(['IO7 is also used by I2C #1 SCL (the board default)'])
    expect(plan.claims.filter((c) => c.blockId === '')).toHaveLength(2)
  })

  test('sound blocks need an output: a buzzer block provides one, the AMOLED has its codec built in', () => {
    const tone = block('t', op('sound', 'playTone'), { FREQ: '440', MS: '200' })
    const route = block('r', op('sound', 'soundOutput'), { OUTPUT: 'buzzer:2' })
    expect(computePinPlan([tone, route], meta, c3.manifest).issues).toEqual({
      t: ['no sound output: add a buzzer block or a sound engine'],
      r: ['buzzer #2 is not enabled: add an "enable buzzer #2" block'],
    })
    const buzzer = block('b', op('engines', 'enableBuzzer'), { N: '2', PIN: '3' })
    expect(computePinPlan([tone, route, buzzer], meta, c3.manifest).issues).toEqual({ t: [], r: [], b: [] })

    const s3 = getBundledBoard('spotpear-s3-amoled-143')
    const s3meta = planMeta(s3.blocks, s3.manifest.deviceId)
    const s3tone = block('t', `${s3.manifest.deviceId}_sound_playTone`, { FREQ: '440', MS: '200' })
    const s3route = block('r', `${s3.manifest.deviceId}_sound_soundOutput`, { OUTPUT: 'codec:1' })
    const plan = computePinPlan([s3tone, s3route], s3meta, s3.manifest)
    expect(plan.issues).toEqual({ t: [], r: [] })
    expect(plan.engines).toEqual([{ protocol: 'codec', n: 1, blockId: null, source: 'builtin' }])
  })

  test('project sounds need a sampled output: a PDM output block, whose CLK is claimed only when set', () => {
    const play = block('p', op('sound', 'playSoundUntilDone'), { NAME: 'Meow' })
    const start = block('s', op('sound', 'startSound'), { NAME: 'Meow' })
    const buzzer = block('b', op('engines', 'enableBuzzer'), { N: '1', PIN: '2' })
    expect(computePinPlan([play, start, buzzer], meta, c3.manifest).issues).toEqual({
      p: ['no output for sounds: add a PDM output block (a buzzer plays notes only)'],
      s: ['no output for sounds: add a PDM output block (a buzzer plays notes only)'],
      b: [],
    })
    const pdm = block('d', op('engines', 'enablePdm'), { N: '1', PIN: '1', CLK: 'None' })
    let plan = computePinPlan([play, start, buzzer, pdm], meta, c3.manifest)
    expect(plan.issues).toEqual({ p: [], s: [], b: [], d: [] })
    expect(plan.claims.filter((c) => c.blockId === 'd')).toEqual([
      { pin: '1', blockId: 'd', owner: 'pdm #1 PIN', exclusive: true },
    ])
    const withClk = block('d', op('engines', 'enablePdm'), { N: '1', PIN: '1', CLK: '2' })
    plan = computePinPlan([buzzer, withClk], meta, c3.manifest)
    expect(plan.issues.d).toEqual(['IO6 is also used by buzzer #1 PIN'])
    expect(plan.issues.b).toEqual(['IO6 is also used by pdm #1 CLK'])
    const second = block('e', op('engines', 'enablePdm'), { N: '2', PIN: '3', CLK: 'None' })
    expect(computePinPlan([second], meta, c3.manifest).issues.e).toEqual(['this board only has pdm #1..1'])

    const s3 = getBundledBoard('spotpear-s3-amoled-143')
    const s3meta = planMeta(s3.blocks, s3.manifest.deviceId)
    const s3play = block('p', `${s3.manifest.deviceId}_sound_playSoundUntilDone`, { NAME: 'Meow' })
    expect(computePinPlan([s3play], s3meta, s3.manifest).issues).toEqual({ p: [] })
  })

  test('a reporter feeding a pin input (null) claims nothing; an empty engine menu is reported', () => {
    const blocks = [
      block('a', op('pin', 'setDigitalOutput'), { PIN: null, LEVEL: '1' }),
      block('b', op('engines', 'enableI2c'), { N: '', SDA: '2', SCL: '5', FREQ: '100' }),
    ]
    const plan = computePinPlan(blocks, meta, c3.manifest)
    expect(plan.claims.filter((c) => c.blockId === 'a')).toEqual([])
    expect(plan.issues.b).toEqual(['I2C #?: the engine number must be chosen from the menu'])
  })
})

describe('enabled-only menus (TODO 66)', () => {
  test('planMeta reads an engines:<protocol>:enabled menu as the protocol', () => {
    expect(meta[op('engines', 'i2cScan')]).toMatchObject({ engines: { N: 'i2c' } })
    expect(meta[op('engines', 'uartWrite')]).toMatchObject({ engines: { N: 'uart' } })
    expect(meta[op('sound', 'soundOutput')]).toMatchObject({ engines: { OUTPUT: 'audio' } })
  })

  test('an empty engine value says to enable one when the board has the protocol', () => {
    const plan = computePinPlan(
      [
        block('a', op('engines', 'uartWrite'), { N: '' }),
        block('b', op('sound', 'soundOutput'), { OUTPUT: '' }),
        block('c', op('engines', 'i2cScan'), { N: '1' }),
      ],
      meta,
      c3.manifest,
    )
    expect(plan.issues.a).toEqual(['no UART #? is enabled: add an "enable UART #n" block'])
    expect(plan.issues.b).toEqual(['no sound output is enabled: add a buzzer or sound engine block'])
    expect(plan.issues.c).toEqual([])
    const manifest = structuredClone(c3.manifest)
    delete manifest.engines
    const none = computePinPlan([block('a', op('engines', 'uartWrite'), { N: '' })], meta, manifest)
    expect(none.issues.a).toEqual(['no UART #? on this board'])
  })
})
