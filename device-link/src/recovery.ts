/*
 * Recovering a board that stops answering (docs/design-board-recovery.md).
 *
 * One place decides what went wrong and what to do about it, so every operation that talks to a board --
 * scan, upload, the file operations -- recovers the same way instead of the scan being the only lucky one.
 *
 * The shape of it: `withRecovery()` runs an operation; if it fails in a way a board can be recovered from,
 * it diagnoses the failure, picks a strategy that has not been tried yet and that this hardware can
 * actually perform, runs it, and starts the operation again from the beginning. Two recovery actions per
 * operation and a wall-clock cap, because a board that ignored two different strategies will ignore a
 * third. The *next attempt* is the verification of the strategy before it: the same diagnosis again means
 * that strategy changed nothing, so it is marked failed, reported, and never tried again this session.
 *
 * Deadlines follow evidence rather than the clock: a board that has produced no bytes at all is declared
 * unresponsive quickly, while a board that keeps producing bytes is alive and gets the operation's own
 * patience. There is no software reset in the ladder -- it needs the board to be listening, which is
 * exactly what is missing, and the C3's panel does not survive one.
 */
import { type Clock, realClock } from './clock'
import type { Repl } from './repl'
import { type SerialSession, TimeoutError } from './session'
import { POST_RESET_QUIET_MS, pulseReset, waitForPort } from './transport'

/** How long a board may say nothing at all before it counts as unresponsive. */
export const SILENCE_MS = 1500
/** Recovery actions per operation. A third attempt on a board that ignored two strategies is not sensible. */
export const MAX_ACTIONS = 2
/** Wall clock for one operation including its recoveries. */
export const TOTAL_MS = 10_000

/** What the ladder can do. No software reset: see the file comment. */
export type StrategyId = 'resync' | 'reset-pulse' | 'reacquire' | 'user-action'

export const STRATEGY_IDS: readonly StrategyId[] = ['resync', 'reset-pulse', 'reacquire', 'user-action']

/** Strategies every board has, whatever its manifest says: they need nothing from the hardware. */
export const ALWAYS_AVAILABLE: readonly StrategyId[] = ['resync']

/**
 * What went wrong, because the remedies differ.
 *
 * - `unreadable-port`: the port opens and the first read fails having delivered nothing. On Linux this is
 *   the tty's VMIN left at 0 by esptool or another pyserial program; nothing inside a browser can fix it
 *   (`board-firmware/tools/serial_ready.py`, or a replug).
 * - `port-gone`: the device is no longer on the bus.
 * - `silent`: the port is fine, the board said nothing at all.
 * - `desync`: bytes arrived but not what the protocol expected; the conversation is out of step.
 * - `busy`: the board is answering, just not finished.
 * - `board-error`: the board answered with a Python traceback. Not a recovery case.
 * - `other`: the operation failed on its own terms, before or beside the board (a bad argument, a file that
 *   does not exist, a size limit). Not a recovery case either: resetting the board would not change it.
 * - `rom-download`: the chip sits in the ROM's download mode (its boot banner `boot:0x… (DOWNLOAD…)` /
 *   `waiting for download` was seen): BOOT0 (GPIO0) was low when it was reset. One reset pulse restarts
 *   it, on the assumption that the key has been released; the same banner again means it is still held
 *   (decision 17).
 */
export type Diagnosis =
  'unreadable-port' | 'port-gone' | 'silent' | 'desync' | 'busy' | 'board-error' | 'other' | 'rom-download'

/** The ESP32 ROM's download-mode banner (`rst:… ,boot:0x2 (DOWNLOAD(USB/UART0))` then `waiting for download`). */
const ROM_DOWNLOAD_BANNER = /boot:0x[0-9a-f]+\s*\(DOWNLOAD|waiting for download/i

/**
 * Whether text from the board contains the ROM's download-mode banner.
 * @param text What the board sent.
 * @returns True for the banner.
 */
export function isRomDownloadBanner(text: string): boolean {
  return ROM_DOWNLOAD_BANNER.test(text)
}

/** What the caller knows about the attempt that just failed. */
export interface Evidence {
  /** Bytes received from the board during the attempt. */
  bytesSeen: number
  /** Whether the device is still listed by the browser. */
  portListed: boolean
  /** Whether the session still believes it is open. */
  portOpen: boolean
  /** The fatal read error that closed the session before the operation failed, if any. */
  lastError?: unknown
  /** Text received since the attempt began, or since the strategy that preceded it (the ROM banner arrives then). */
  recent?: string
}

/** One strategy's standing for this board on this connection. */
export interface CapabilityState {
  id: StrategyId
  /** The board's manifest says the hardware has it. */
  declared: boolean
  /** The transport can actually perform it right now. */
  available: boolean
  /** Whether using it ever changed anything. */
  verified: 'unknown' | 'working' | 'failed'
  /** Why it is unavailable, or how it failed. */
  detail?: string
}

const isDomError = (error: unknown, name: string): boolean =>
  typeof error === 'object' && error !== null && (error as { name?: string }).name === name

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * A read error the Web Serial spec reports when the device is gone -- and, on Linux, when the tty is
 * merely configured so that a read with no data returns zero bytes.
 * @param error The failure.
 * @returns Whether it is Chromium's "device has been lost".
 */
export function isDeviceLost(error: unknown): boolean {
  return isDomError(error, 'NetworkError') && /device has been lost/i.test(message(error))
}

/**
 * Classify a failed attempt.
 * @param error What the operation threw.
 * @param evidence What was seen during the attempt.
 * @returns The diagnosis the ladder acts on.
 */
export function diagnose(error: unknown, evidence: Evidence): Diagnosis {
  if (!evidence.portListed) return 'port-gone'
  if (isDeviceLost(error) || isDeviceLost(evidence.lastError)) {
    return evidence.bytesSeen === 0 ? 'unreadable-port' : 'port-gone'
  }
  if (evidence.recent && isRomDownloadBanner(evidence.recent)) return 'rom-download'
  if (isDomError(error, 'ReplError')) return 'board-error'
  if (error instanceof TimeoutError || isDomError(error, 'TimeoutError')) {
    return evidence.bytesSeen === 0 ? 'silent' : 'desync'
  }
  if (!evidence.portOpen) return 'port-gone'
  // Only a failure while waiting on the board says something about the board. Anything else is the
  // operation's own error and is handed back untouched.
  return 'other'
}

/** Diagnoses no strategy on the ladder can change. */
const TERMINAL: ReadonlySet<Diagnosis> = new Set<Diagnosis>(['unreadable-port', 'board-error', 'other'])

/** Which strategies are worth trying for a diagnosis, best first. */
const LADDER: Record<Diagnosis, readonly StrategyId[]> = {
  // Out of step, not deaf: interrupt and re-establish the prompt before reaching for the reset line.
  desync: ['resync', 'reset-pulse', 'reacquire'],
  // Nothing at all came back: a resync costs 0.2 s and sometimes wakes it, then the hardware reset.
  silent: ['resync', 'reset-pulse', 'reacquire'],
  // The device went off the bus, usually because something reset it: wait for it to come back.
  'port-gone': ['reacquire', 'reset-pulse'],
  // The ROM is waiting for a download: a reset with BOOT0 released boots the firmware. Once only (decision 3).
  'rom-download': ['reset-pulse'],
  busy: [],
  'unreadable-port': [],
  'board-error': [],
  other: [],
}

/**
 * What each strategy can do for a board, and whether it has been shown to work.
 *
 * Declared comes from the board's manifest, because some facts cannot be discovered: a panel that dies on
 * a soft reset, a button a human has to press. Available is asked of the transport, because the same board
 * may be reached through an unknown adapter, a bridge or a cable that does not wire the reset line. Both
 * have to hold before a strategy is used, and a strategy that runs without changing anything is marked
 * failed so the budget is never spent on it twice.
 */
export class Capabilities {
  private readonly states = new Map<StrategyId, CapabilityState>()

  constructor(declared?: readonly StrategyId[] | null) {
    const wanted = declared ?? STRATEGY_IDS // no manifest: an unknown board may have everything
    for (const id of STRATEGY_IDS) {
      this.states.set(id, {
        id,
        declared: wanted.includes(id) || ALWAYS_AVAILABLE.includes(id),
        available: true,
        verified: 'unknown',
      })
    }
  }

  /**
   * Ask the connection what it can really do, without touching the board: on an ESP32 USB-Serial-JTAG,
   * changing the control lines one after the other passes through the reset condition and reboots it
   * (measured on the C3), so nothing is driven here. A USB port that has `setSignals` is taken at its word
   * and a pulse that the port then refuses is discovered when it is tried, at no cost to the budget; the
   * BLE bridge says up front whether its EN line is wired.
   * @param port The port in use, or null when there is none.
   * @returns This, for chaining.
   */
  async probe(port: SerialPort | null | undefined): Promise<this> {
    if (!port) {
      this.setUnavailable('reset-pulse', 'no port')
      this.setUnavailable('reacquire', 'no port')
      return this
    }
    if (typeof port.setSignals !== 'function') {
      this.setUnavailable('reset-pulse', 'this connection cannot drive the control lines')
      return this
    }
    const bridge = await bridgeInfoOf(port)
    if (bridge?.hasEn === false) {
      this.setUnavailable('reset-pulse', 'the bridge has no EN line to the board')
    }
    return this
  }

  /**
   * The state of one strategy.
   * @param id The strategy.
   * @returns Its state.
   */
  get(id: StrategyId): CapabilityState {
    const state = this.states.get(id)
    if (!state) throw new Error(`unknown recovery strategy ${id}`)
    return state
  }

  /**
   * Whether a strategy may be used: the board has it, the connection can do it, and it has not already
   * been shown to do nothing.
   * @param id The strategy.
   * @returns Whether to try it.
   */
  usable(id: StrategyId): boolean {
    const s = this.get(id)
    return s.declared && s.available && s.verified !== 'failed'
  }

  /**
   * Record that a connection cannot perform a strategy.
   * @param id The strategy.
   * @param detail Why.
   */
  setUnavailable(id: StrategyId, detail: string): void {
    const s = this.get(id)
    s.available = false
    s.detail = detail
  }

  /**
   * Record what using a strategy achieved. A declared strategy that changes nothing is a hardware claim
   * that did not hold: it is reported and not tried again.
   * @param id The strategy.
   * @param worked Whether the board behaved differently afterwards.
   * @param detail What was seen.
   */
  setVerified(id: StrategyId, worked: boolean, detail?: string): void {
    const s = this.get(id)
    s.verified = worked ? 'working' : 'failed'
    if (detail !== undefined) s.detail = detail
  }

  /**
   * Every strategy's standing, for the editor to show and for a bug report to record.
   * @returns The states, in ladder order.
   */
  report(): CapabilityState[] {
    return STRATEGY_IDS.map((id) => ({ ...this.get(id) }))
  }

  /**
   * One line for a log or a banner: each strategy with whether the board has it, the connection can do it
   * and whether it has worked.
   * @returns For example `resync: failed; reset-pulse: working; reacquire: not on this board; …`.
   */
  summary(): string {
    return this.report()
      .map((s) => {
        const mark = !s.declared ? 'not on this board' : !s.available ? `unavailable (${s.detail})` : s.verified
        return `${s.id}: ${mark}`
      })
      .join('; ')
  }
}

/**
 * Everything the ladder needs to act on a board.
 *
 * The session and the REPL are read through functions because recovery can replace them: a board that
 * re-enumerates comes back as a different port, and the caller that owns the connection (the editor's
 * socket) builds a new session for it.
 */
export interface RecoveryContext {
  session: () => SerialSession
  repl: () => Repl
  capabilities: Capabilities
  /**
   * Re-establish the connection after a reset took the device off the bus. The default closes the
   * session, waits for the same device to come back and reopens it; the editor passes its own, which
   * builds a fresh session around whatever port the browser hands back.
   */
  reacquire?: () => Promise<void>
  clock?: Clock
  sleep?: (ms: number) => Promise<void>
}

export type RecoveryEvent =
  | { kind: 'diagnosis'; diagnosis: Diagnosis; detail: string }
  | { kind: 'strategy'; id: StrategyId; attempt: number }
  | { kind: 'strategy-failed'; id: StrategyId; detail: string }
  | { kind: 'capability'; id: StrategyId; detail: string }
  | { kind: 'retry'; attempt: number }
  | { kind: 'gave-up'; reason: string }

export interface RecoveryOptions {
  /** `restart` runs the operation again from the beginning; `never` reports the failure untouched. */
  policy?: 'restart' | 'never'
  maxActions?: number
  totalMs?: number
  /** A board that has sent nothing at all for this long is declared unresponsive (decision 6). */
  silenceMs?: number
  /** Told about every step, for the `[link] …` lines the user reads. */
  onEvent?: (event: RecoveryEvent) => void
  /** Aborts an in-flight operation before a strategy runs, so nothing writes into a rebooting board. */
  abort?: () => void
  /**
   * Cancels the whole thing (decision 14): the running attempt is cut short (its pending reads fail with the
   * signal's reason), no further strategy runs, and `withRecovery` rejects with that reason. The session is
   * left as it is for the caller to close.
   */
  signal?: AbortSignal
}

/** A failure the ladder cannot do anything about; `advice` is what to tell the user. */
export class UnrecoverableError extends Error {
  readonly diagnosis: Diagnosis
  readonly advice: string
  readonly cause?: unknown

  constructor(diagnosis: Diagnosis, advice: string, cause?: unknown) {
    super(advice)
    this.name = 'UnrecoverableError'
    this.diagnosis = diagnosis
    this.advice = advice
    this.cause = cause
  }
}

/** The budget ran out: what was tried is in `tried`, the last failure in `cause`. */
export class RecoveryExhaustedError extends Error {
  readonly tried: StrategyId[]
  readonly diagnosis: Diagnosis
  readonly cause: unknown

  constructor(message: string, diagnosis: Diagnosis, tried: StrategyId[], cause: unknown) {
    super(message)
    this.name = 'RecoveryExhaustedError'
    this.diagnosis = diagnosis
    this.tried = tried
    this.cause = cause
  }
}

const ADVICE: Partial<Record<Diagnosis, string>> = {
  'unreadable-port':
    'the port is in a state this browser cannot read: replug the board, or run board-firmware/tools/serial_ready.py',
  'port-gone': 'the board is no longer on USB: plug it back in and try again',
}

const adviceFor = (diagnosis: Diagnosis): string =>
  ADVICE[diagnosis] ?? `the board could not be recovered (${diagnosis})`

/**
 * Run an operation, recovering the board and starting the operation over when it stops answering.
 * @param ctx The board's session, REPL and capabilities.
 * @param run The operation. It is given the attempt number and must be safe to start again from scratch.
 * @param options Policy, budget and the event callback.
 * @returns Whatever the operation returned.
 */
export async function withRecovery<T>(
  ctx: RecoveryContext,
  run: (attempt: number) => Promise<T>,
  options: RecoveryOptions = {},
): Promise<T> {
  const clock = ctx.clock ?? realClock
  const sleep = ctx.sleep ?? ((ms: number) => new Promise<void>((resolve) => clock.setTimeout(resolve, ms)))
  const policy = options.policy ?? 'restart'
  const maxActions = options.maxActions ?? MAX_ACTIONS
  const totalMs = options.totalMs ?? TOTAL_MS
  const emit = options.onEvent ?? (() => undefined)
  const deadline = clock.now() + totalMs
  const tried: StrategyId[] = []
  let lastDiagnosis: Diagnosis | null = null
  const signal = options.signal
  const abortReason = (): Error => reasonOf(signal)
  // Where the text a diagnosis may read starts: everything the session still holds for the first attempt,
  // then whatever arrived since the last strategy began (a reset pulse's boot banner arrives during it).
  let recentMark = 0

  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw abortReason()
    const before = ctx.session().bytesReceived
    const watchdog = silenceWatchdog(ctx, before, options.silenceMs ?? SILENCE_MS, clock)
    // A cancellation fails the attempt's pending reads at once, the way the silence watchdog does.
    const onAbort = (): void => ctx.session().cancelReads(abortReason())
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const result = await run(attempt).finally(() => {
        watchdog.stop()
        signal?.removeEventListener('abort', onAbort)
      })
      // The attempt that follows a strategy is that strategy's verification.
      if (tried.length) ctx.capabilities.setVerified(tried[tried.length - 1], true, 'the board answered afterwards')
      return result
    } catch (error) {
      if (signal?.aborted) throw abortReason()
      const evidence: Evidence = {
        bytesSeen: ctx.session().bytesReceived - before,
        portListed: await portStillListed(ctx),
        portOpen: ctx.session().isOpen,
        lastError: ctx.session().lastError,
        recent: ctx.session().recentText(ctx.session().bytesReceived - recentMark),
      }
      const diagnosis = diagnose(error, evidence)
      emit({ kind: 'diagnosis', diagnosis, detail: message(error) })

      if (tried.length) {
        // Same diagnosis as before means the strategy we just ran changed nothing.
        const last = tried[tried.length - 1]
        const changed = diagnosis !== lastDiagnosis
        ctx.capabilities.setVerified(last, changed, changed ? 'the board behaved differently' : 'nothing changed')
        if (!changed) {
          emit({ kind: 'capability', id: last, detail: `${last} did not change anything on this board` })
        }
      }
      lastDiagnosis = diagnosis

      if (TERMINAL.has(diagnosis)) {
        if (diagnosis === 'board-error' || diagnosis === 'other') throw error
        throw new UnrecoverableError(diagnosis, adviceFor(diagnosis), error)
      }
      if (policy === 'never') throw error
      if (tried.length >= maxActions) {
        emit({ kind: 'gave-up', reason: `no answer after ${tried.length} recovery attempts (${tried.join(', ')})` })
        throw new RecoveryExhaustedError(
          `the board did not answer after ${tried.length} recovery attempts (${tried.join(', ')})`,
          diagnosis,
          tried,
          error,
        )
      }
      const strategy = pick(diagnosis, ctx.capabilities, tried)
      if (!strategy) {
        const reason = `nothing left to try for a board that is ${diagnosis} (${ctx.capabilities.summary()})`
        emit({ kind: 'gave-up', reason })
        if (diagnosis === 'port-gone') throw new UnrecoverableError(diagnosis, adviceFor(diagnosis), error)
        throw new RecoveryExhaustedError(reason, diagnosis, tried, error)
      }
      if (clock.now() >= deadline) {
        const reason = `out of time after ${tried.length} recovery attempts`
        emit({ kind: 'gave-up', reason })
        throw new RecoveryExhaustedError(reason, diagnosis, tried, error)
      }

      if (signal?.aborted) throw abortReason()
      options.abort?.()
      // A strategy the connection turns out not to support is reported and costs nothing: pick the next one.
      let applied: StrategyId | null = null
      for (let next: StrategyId | null = strategy; next; next = pick(diagnosis, ctx.capabilities, tried)) {
        emit({ kind: 'strategy', id: next, attempt: tried.length + 1 })
        recentMark = ctx.session().bytesReceived
        try {
          await apply(next, ctx, sleep)
          tried.push(next)
          applied = next
          break
        } catch (failure) {
          const detail = isDomError(failure, 'NotSupportedError')
            ? 'this connection does not support the control lines'
            : message(failure)
          ctx.capabilities.setUnavailable(next, detail)
          emit({ kind: 'strategy-failed', id: next, detail })
        }
      }
      if (!applied) {
        const reason = `nothing left to try for a board that is ${diagnosis} (${ctx.capabilities.summary()})`
        emit({ kind: 'gave-up', reason })
        throw new RecoveryExhaustedError(reason, diagnosis, tried, error)
      }
      // Cancelled while the strategy ran: it completed (a pulse is not interruptible), nothing follows it.
      if (signal?.aborted) throw abortReason()
      ctx.repl().reset()
      emit({ kind: 'retry', attempt: attempt + 1 })
    }
  }
}

/**
 * The error a cancelled operation ends with: the signal's reason when it is one (an `AbortError` when the
 * caller gave none), or an error carrying it.
 * @param signal The cancellation signal.
 * @returns An error.
 */
function reasonOf(signal: AbortSignal | undefined): Error {
  const reason: unknown = signal?.reason
  if (reason instanceof Error) return reason
  return typeof reason === 'string'
    ? new Error(reason)
    : Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
}

/**
 * Cut an attempt short when the board has said nothing at all for `silenceMs`. A board that has produced
 * bytes is alive and busy and keeps the operation's own deadline, so the watchdog only ever fires while the
 * count of bytes received in this attempt is still zero.
 * @param ctx The board's session.
 * @param before Bytes received when the attempt started.
 * @param silenceMs The silence budget.
 * @param clock Time source.
 * @returns A handle to stop the watchdog once the attempt has ended.
 */
function silenceWatchdog(
  ctx: RecoveryContext,
  before: number,
  silenceMs: number,
  clock: Clock,
): { stop: () => void } {
  let handle: unknown = null
  const check = (): void => {
    handle = null
    const session = ctx.session()
    if (!session.isOpen) return
    if (session.bytesReceived === before) {
      session.cancelReads(new TimeoutError(`the board sent nothing for ${silenceMs} ms`, new Uint8Array()))
      return
    }
    // Bytes arrived: the board is alive, leave the operation to its own deadline.
  }
  handle = clock.setTimeout(check, silenceMs)
  return {
    stop: () => {
      if (handle !== null) clock.clearTimeout(handle)
      handle = null
    },
  }
}

/**
 * The best untried strategy for a diagnosis that this board and connection can actually perform.
 * @param diagnosis What is wrong.
 * @param capabilities What may be used.
 * @param tried What has been used already.
 * @returns The strategy, or null when nothing is left.
 */
export function pick(
  diagnosis: Diagnosis,
  capabilities: Capabilities,
  tried: readonly StrategyId[],
): StrategyId | null {
  for (const id of LADDER[diagnosis]) {
    if (!tried.includes(id) && capabilities.usable(id)) return id
  }
  return null
}

/**
 * Perform one strategy.
 * @param id Which one.
 * @param ctx The board's session and REPL.
 * @param sleep Waiter, for tests.
 */
async function apply(id: StrategyId, ctx: RecoveryContext, sleep: (ms: number) => Promise<void>): Promise<void> {
  switch (id) {
    case 'resync': {
      ctx.session().discard()
      await ctx.repl().interrupt()
      await sleep(200)
      return
    }
    case 'reset-pulse': {
      const session = ctx.session()
      if (!session.isOpen) await session.reopen()
      await pulseReset(session.port, { sleep })
      await sleep(POST_RESET_QUIET_MS) // the board boots; a byte sent before that makes an unpatched image deaf
      return
    }
    case 'reacquire': {
      await (ctx.reacquire ?? (() => defaultReacquire(ctx, sleep)))()
      return
    }
    case 'user-action':
      throw new Error('this board needs a replug or a press of RESET')
  }
}

/**
 * What the BLE bridge (web-serial-ble's port) says about its lines, or null for a plain USB port.
 * @param port The port in use; only a bridge port has `getBridgeInfo()`.
 * @returns `{hasEn}` when the port is a bridge that reports its feature flags.
 */
async function bridgeInfoOf(port: SerialPort): Promise<{ hasEn?: boolean } | null> {
  const getInfo = (port as { getBridgeInfo?: () => unknown }).getBridgeInfo
  if (typeof getInfo !== 'function') return null
  try {
    const raw = (await getInfo.call(port)) as {
      featureFlags?: { hasEn?: boolean }
      info?: { featureFlags?: { hasEn?: boolean } } | null
    } | null
    const flags = raw?.featureFlags ?? raw?.info?.featureFlags
    return flags ? { hasEn: flags.hasEn } : null
  } catch {
    return null
  }
}

/**
 * Close the connection, wait for the same device to come back on the bus and open it again.
 * @param ctx The board's session.
 * @param sleep Waiter, for tests.
 */
async function defaultReacquire(ctx: RecoveryContext, sleep: (ms: number) => Promise<void>): Promise<void> {
  const session = ctx.session()
  await session.release().catch(() => undefined)
  const port = await waitForPort(session.port, { sleep })
  if (!port) throw new Error('the board did not come back on the bus')
  await session.reopen()
}

/**
 * Whether the device is still listed by the browser, which separates a board that went away from one
 * that is merely not answering.
 * @param ctx The board's session.
 * @returns Whether it is listed (true when the question cannot be asked).
 */
async function portStillListed(ctx: RecoveryContext): Promise<boolean> {
  const port = ctx.session().port
  // Web Serial's `connected` (Chrome 117+) is the port's own word and also covers ports that never came from
  // `getPorts()`, such as a test's fake port in a real browser; only a port without it is looked up.
  const connected = (port as { connected?: unknown }).connected
  if (typeof connected === 'boolean') return connected
  const serial = (globalThis as { navigator?: { serial?: { getPorts?: () => Promise<SerialPort[]> } } }).navigator
    ?.serial
  if (!serial?.getPorts) return true
  try {
    const ports = await serial.getPorts()
    return ports.includes(port)
  } catch {
    return true
  }
}
