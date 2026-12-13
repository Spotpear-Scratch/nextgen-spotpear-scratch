import { describe, expect, test } from 'vitest'
import {
  Capabilities,
  diagnose,
  ReplError,
  RecoveryExhaustedError,
  type RecoveryEvent,
  type StrategyId,
  TimeoutError,
  UnrecoverableError,
  uploadProgram,
  withRecovery,
} from '../src/index'
import { createRig, type Rig, settle } from './helpers'

const deviceLost = () => new DOMException('The device has been lost.', 'NetworkError')

/**
 * A recovery context over a rig, collecting events.
 * @param rig The fake board, port, session and REPL.
 * @param declared The strategies the board's manifest declares; every strategy when omitted.
 * @returns The context, the events and a run() that executes a one-line program.
 */
function contextFor(rig: Rig, declared?: readonly StrategyId[]) {
  const events: RecoveryEvent[] = []
  const capabilities = new Capabilities(declared)
  const ctx = {
    session: () => rig.session,
    repl: () => rig.repl,
    capabilities,
    clock: rig.clock,
    reacquire: async () => {
      await rig.session.release().catch(() => undefined)
      await rig.session.reopen()
    },
  }
  const run = async () => (await rig.repl.exec('print(2)')).stdout.trim()
  return { ctx, events, capabilities, run, onEvent: (e: RecoveryEvent) => events.push(e) }
}

const kinds = (events: RecoveryEvent[]) =>
  events.map((e) => ('id' in e ? `${e.kind}:${e.id}` : 'diagnosis' in e ? `${e.kind}:${e.diagnosis}` : e.kind))

describe('diagnose', () => {
  const evidence = { bytesSeen: 0, portListed: true, portOpen: true }
  test('the unreadable port: device lost with nothing ever received, while still listed', () => {
    expect(diagnose(deviceLost(), evidence)).toBe('unreadable-port')
    expect(diagnose(deviceLost(), { ...evidence, bytesSeen: 12 })).toBe('port-gone')
    expect(diagnose(deviceLost(), { ...evidence, portListed: false })).toBe('port-gone')
  })
  test('the fatal read error that closed the session counts, whatever the operation threw afterwards', () => {
    // Chrome errors the read first; the operation then fails on a write to the closed session.
    expect(diagnose(new Error('Serial port is not open'), { ...evidence, lastError: deviceLost() })).toBe(
      'unreadable-port',
    )
  })
  test("the ROM's download banner in the received text is rom-download, whatever the operation threw", () => {
    const banner =
      'ESP-ROM:esp32s3-20210327\r\nBuild:Mar 27 2021\r\nrst:0x15 (USB_UART_CHIP_RESET),boot:0x2 (DOWNLOAD(USB/UART0))\r\n' +
      'Saved PC:0x40041a76\r\nwaiting for download\r\n'
    const t = new TimeoutError('timed out', new Uint8Array())
    expect(diagnose(t, { ...evidence, bytesSeen: 0, recent: banner })).toBe('rom-download')
    expect(
      diagnose(t, {
        ...evidence,
        bytesSeen: 120,
        recent: 'rst:0x15 (USB_UART_CHIP_RESET),boot:0x2 (DOWNLOAD(USB/UART0))',
      }),
    ).toBe('rom-download')
    expect(
      diagnose(t, { ...evidence, bytesSeen: 120, recent: 'rst:0x1 (POWERON),boot:0x8 (SPI_FAST_FLASH_BOOT)' }),
    ).toBe('desync')
    // a port that is gone stays gone, banner or not
    expect(diagnose(deviceLost(), { ...evidence, portListed: false, recent: banner })).toBe('port-gone')
  })

  test('a timeout is silence without bytes, out of step with them', () => {
    const t = new TimeoutError('timed out', new Uint8Array())
    expect(diagnose(t, evidence)).toBe('silent')
    expect(diagnose(t, { ...evidence, bytesSeen: 3 })).toBe('desync')
  })
  test('a traceback from the board is not a recovery case', () => {
    expect(diagnose(new ReplError('Traceback...'), { ...evidence, bytesSeen: 40 })).toBe('board-error')
  })
  test("anything else on a closed port means the port went away; on an open one it is the operation's own", () => {
    expect(diagnose(new Error('write failed'), { ...evidence, portOpen: false })).toBe('port-gone')
    expect(diagnose(new Error('asset too large'), evidence)).toBe('other')
  })
})

describe('Capabilities', () => {
  test('declared by the board, available on the connection, verified in use', async () => {
    const { port } = await createRig()
    const caps = await new Capabilities(['reset-pulse']).probe(port)
    expect(caps.usable('resync')).toBe(true) // never needs declaring
    expect(caps.usable('reset-pulse')).toBe(true)
    expect(caps.usable('reacquire')).toBe(false) // not declared
    caps.setVerified('reset-pulse', false, 'nothing changed')
    expect(caps.usable('reset-pulse')).toBe(false)
    expect(caps.get('reset-pulse')).toMatchObject({ verified: 'failed', detail: 'nothing changed' })
    expect(caps.summary()).toContain('reacquire: not on this board')
    expect(caps.summary()).toContain('reset-pulse: failed')
  })

  test('probing never touches the lines: on a USB-Serial-JTAG that alone can reboot the board', async () => {
    const rig = await createRig()
    const caps = await new Capabilities().probe(rig.port)
    expect(rig.port.signals).toEqual([])
    expect(rig.port.board.resets).toBe(0)
    expect(caps.usable('reset-pulse')).toBe(true) // taken at its word until a pulse is refused
  })

  test('a port without setSignals, and a bridge without an EN line, cannot pulse reset', async () => {
    const { port } = await createRig()
    const like = (extra: object): SerialPort =>
      Object.assign(Object.create(Object.getPrototypeOf(port) as object) as object, port, extra) as SerialPort
    expect((await new Capabilities().probe(like({ setSignals: undefined }))).get('reset-pulse')).toMatchObject({
      available: false,
      detail: 'this connection cannot drive the control lines',
    })
    const noEn = like({ getBridgeInfo: () => Promise.resolve({ featureFlags: { hasEn: false, hasBoot: false } }) })
    expect((await new Capabilities().probe(noEn)).get('reset-pulse')).toMatchObject({
      available: false,
      detail: 'the bridge has no EN line to the board',
    })
    const wired = like({ getBridgeInfo: () => Promise.resolve({ info: { featureFlags: { hasEn: true } } }) })
    expect((await new Capabilities().probe(wired)).usable('reset-pulse')).toBe(true)
  })
})

describe('withRecovery', () => {
  test('a healthy board: the operation runs once and nothing is reported', async () => {
    const rig = await createRig()
    const { ctx, events, run, onEvent } = contextFor(rig)
    expect(await withRecovery(ctx, run, { onEvent })).toBe('2')
    expect(events).toEqual([])
    expect(rig.port.board.resets).toBe(0)
  })

  test('a deaf board is revived by the reset pulse after a resync changed nothing', async () => {
    const rig = await createRig({ deaf: true })
    const { ctx, events, capabilities, run, onEvent } = contextFor(rig)
    await capabilities.probe(rig.port)
    const aborts: number[] = []
    expect(await withRecovery(ctx, run, { onEvent, abort: () => aborts.push(events.length) })).toBe('2')
    expect(kinds(events)).toEqual([
      'diagnosis:silent',
      'strategy:resync',
      'retry',
      'diagnosis:silent',
      'capability:resync',
      'strategy:reset-pulse',
      'retry',
    ])
    expect(rig.port.board.resets).toBe(1)
    expect(capabilities.get('resync')).toMatchObject({ verified: 'failed' })
    expect(capabilities.get('reset-pulse')).toMatchObject({ verified: 'working' })
    expect(aborts).toHaveLength(2) // before every strategy, never during the operation
  })

  test('a board in the ROM download mode with BOOT0 released: one reset pulse, then it answers', async () => {
    // decision 17: the banner at open is read, the pulse restarts the chip into its firmware
    // the banner reaches the host 20 ms into the attempt, so the silence watchdog leaves it to the REPL's deadline
    const rig = await createRig({ romDownload: 'until-reset', timeoutMs: 2000 })
    const { ctx, events, capabilities, run, onEvent } = contextFor(rig)
    await capabilities.probe(rig.port)
    expect(await withRecovery(ctx, run, { onEvent })).toBe('2')
    expect(kinds(events)).toEqual(['diagnosis:rom-download', 'strategy:reset-pulse', 'retry'])
    expect(rig.port.board.resets).toBe(1)
    expect(capabilities.get('reset-pulse')).toMatchObject({ verified: 'working' })
  })

  test('a board still in the ROM download mode after the pulse: the ladder stops, the diagnosis names it', async () => {
    const rig = await createRig({ romDownload: 'stuck', timeoutMs: 2000 })
    const { ctx, events, capabilities, run, onEvent } = contextFor(rig)
    await capabilities.probe(rig.port)
    const error = await withRecovery(ctx, run, { onEvent }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RecoveryExhaustedError)
    expect((error as RecoveryExhaustedError).diagnosis).toBe('rom-download')
    expect((error as RecoveryExhaustedError).tried).toEqual(['reset-pulse'])
    expect(kinds(events)).toEqual([
      'diagnosis:rom-download',
      'strategy:reset-pulse',
      'retry',
      'diagnosis:rom-download',
      'capability:reset-pulse',
      'gave-up',
    ])
    expect(rig.port.board.resets).toBe(1) // never the same strategy twice
  })

  test("a port the browser does not list but which says it is connected is not 'port-gone'", async () => {
    // In a real browser a test's fake port is never in navigator.serial.getPorts(); the port's own `connected`
    // decides first, so the ladder diagnoses the board and not the cable.
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    Object.defineProperty(globalThis, 'navigator', {
      value: { serial: { getPorts: () => Promise.resolve([]) } },
      configurable: true,
      writable: true,
    })
    try {
      const rig = await createRig({ romDownload: 'stuck', timeoutMs: 2000 })
      const { ctx, events, capabilities, run, onEvent } = contextFor(rig)
      await capabilities.probe(rig.port)
      const error = await withRecovery(ctx, run, { onEvent }).catch((e: unknown) => e)
      expect((error as RecoveryExhaustedError).diagnosis).toBe('rom-download')
      expect(kinds(events)).not.toContain('diagnosis:port-gone')
      await rig.port.forget()
    } finally {
      if (previous) Object.defineProperty(globalThis, 'navigator', previous)
      else delete (globalThis as { navigator?: unknown }).navigator
    }
  })

  test('a board that stays deaf: two different strategies, then a clear error', async () => {
    const rig = await createRig({ deafForever: true })
    const { ctx, events, run, onEvent } = contextFor(rig)
    const error = await withRecovery(ctx, run, { onEvent }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RecoveryExhaustedError)
    expect((error as RecoveryExhaustedError).tried).toEqual(['resync', 'reset-pulse'])
    expect((error as RecoveryExhaustedError).diagnosis).toBe('silent')
    expect((error as RecoveryExhaustedError).message).toMatch(/2 recovery attempts \(resync, reset-pulse\)/)
    expect(kinds(events).at(-1)).toBe('gave-up')
    expect(rig.port.board.resets).toBe(1) // never the same strategy twice
  })

  test('over a cable that refuses the pulse the ladder finds out when it tries, at no cost, and reports why', async () => {
    const rig = await createRig({ deafForever: true, canSignal: false })
    const { ctx, capabilities, run, onEvent, events } = contextFor(rig)
    await capabilities.probe(rig.port)
    const error = await withRecovery(ctx, run, { onEvent }).catch((e: unknown) => e)
    expect((error as RecoveryExhaustedError).tried).toEqual(['resync', 'reacquire'])
    expect(kinds(events)).toContain('strategy-failed:reset-pulse')
    expect(rig.port.board.resets).toBe(0)
    expect(rig.port.openCount).toBe(2) // reacquire closed and reopened it
    expect(capabilities.get('reset-pulse')).toMatchObject({
      available: false,
      detail: 'this connection does not support the control lines',
    })
  })

  test('policy never: the failure is reported and the board is left alone', async () => {
    const rig = await createRig({ deaf: true })
    const { ctx, events, run, onEvent } = contextFor(rig)
    await expect(withRecovery(ctx, run, { onEvent, policy: 'never' })).rejects.toBeInstanceOf(TimeoutError)
    expect(kinds(events)).toEqual(['diagnosis:silent'])
    expect(rig.port.board.resets).toBe(0)
  })

  test('the unreadable port stops at once with the instruction that works', async () => {
    const rig = await createRig()
    const { ctx, events, onEvent } = contextFor(rig)
    const error = await withRecovery(ctx, () => Promise.reject(deviceLost()), { onEvent }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(UnrecoverableError)
    expect((error as UnrecoverableError).diagnosis).toBe('unreadable-port')
    expect((error as UnrecoverableError).advice).toMatch(
      /replug the board, or run board-firmware\/tools\/serial_ready.py/,
    )
    expect(kinds(events)).toEqual(['diagnosis:unreadable-port'])
    expect(rig.port.board.resets).toBe(0)
  })

  test("an operation's own error is rethrown untouched, the board left alone", async () => {
    const rig = await createRig()
    const { ctx, events, onEvent } = contextFor(rig)
    await expect(withRecovery(ctx, () => Promise.reject(new Error('asset too large')), { onEvent })).rejects.toThrow(
      'asset too large',
    )
    expect(kinds(events)).toEqual(['diagnosis:other'])
    expect(rig.port.board.resets).toBe(0)
  })

  test('a traceback from the board is rethrown untouched', async () => {
    const rig = await createRig()
    const { ctx, events, onEvent } = contextFor(rig)
    await expect(withRecovery(ctx, () => rig.repl.exec('1/0').then(() => 'no'), { onEvent })).rejects.toBeInstanceOf(
      ReplError,
    )
    expect(kinds(events)).toEqual(['diagnosis:board-error'])
  })

  test('the wall clock caps the whole operation', async () => {
    const rig = await createRig({ deafForever: true, timeoutMs: 4000 })
    const { ctx, events, run, onEvent } = contextFor(rig)
    const error = await withRecovery(ctx, run, { onEvent, totalMs: 3000 }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RecoveryExhaustedError)
    expect((error as RecoveryExhaustedError).message).toMatch(/out of time/)
    expect(kinds(events).at(-1)).toBe('gave-up')
  })

  test('an upload to a deaf board starts over after the pulse and lands whole', async () => {
    const rig = await createRig({ deaf: true })
    const { ctx, events, capabilities, onEvent } = contextFor(rig)
    await capabilities.probe(rig.port)
    const result = await withRecovery(ctx, () => uploadProgram(rig.repl, 'print("hello")\n', { clock: rig.clock }), {
      onEvent,
    })
    expect(result.aborted).toBe(false)
    expect(rig.port.board.readText('main.py')).toBe('print("hello")\n')
    expect(rig.port.board.exists('main.py.tmp')).toBe(false)
    expect(kinds(events)).toContain('strategy:reset-pulse')
    expect(rig.port.board.resets).toBe(1)
  })

  test('an abort signal ends the ladder: the attempt is cut short, no strategy runs, the reason is thrown', async () => {
    // Decision 14: closing the connect dialog cancels the identification; nothing may pulse or reopen behind it.
    const rig = await createRig({ deafForever: true })
    const { ctx, events, run, onEvent } = contextFor(rig)
    const abort = new AbortController()
    const pending = withRecovery(ctx, run, { onEvent, signal: abort.signal })
    await settle()
    abort.abort(new Error('cancelled by the user'))
    await expect(pending).rejects.toThrow('cancelled by the user')
    expect(events).toEqual([])
    expect(rig.port.board.resets).toBe(0)
    expect(rig.session.isOpen).toBe(true) // the caller closes the session; the ladder leaves it alone
  })

  test('an abort during a strategy stops the ladder before the next attempt', async () => {
    const rig = await createRig({ deafForever: true })
    const { ctx, events, run, onEvent: record } = contextFor(rig)
    const abort = new AbortController()
    const onEvent = (e: RecoveryEvent): void => {
      record(e)
      if (e.kind === 'strategy' && e.id === 'reset-pulse') abort.abort()
    }
    const error = await withRecovery(ctx, run, { onEvent, signal: abort.signal }).catch((e: unknown) => e)
    expect((error as Error).name).toBe('AbortError')
    expect(kinds(events).at(-1)).toBe('strategy:reset-pulse') // no retry, no gave-up
    expect(rig.port.board.resets).toBe(1) // the pulse under way completed; nothing after it
  })

  test('a signal already aborted runs nothing at all', async () => {
    const rig = await createRig()
    const { ctx, events, onEvent } = contextFor(rig)
    let calls = 0
    const error = await withRecovery(
      ctx,
      () => {
        calls++
        return Promise.resolve('no')
      },
      { onEvent, signal: AbortSignal.abort(new Error('too late')) },
    ).catch((e: unknown) => e)
    expect((error as Error).message).toBe('too late')
    expect(calls).toBe(0)
    expect(events).toEqual([])
  })
})
