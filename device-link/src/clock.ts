/*
 * Time source used by the session, the REPL and the fake port.
 *
 * Everything that waits (read timeouts, the raw REPL's inter-chunk sleeps, the fake port's simulated
 * round-trip latency) goes through a `Clock`, so tests can run against a `VirtualClock` and assert on
 * simulated time without waiting for it.
 */

/** A source of time and timers. */
export interface Clock {
  /** Milliseconds since an arbitrary origin. */
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

/** The platform clock. */
export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/**
 * Resolve after `ms` on the given clock.
 * @param clock The clock to wait on.
 * @param ms How long to wait.
 * @returns Resolves once the time has passed.
 */
export function sleep(clock: Clock, ms: number): Promise<void> {
  return new Promise((resolve) => clock.setTimeout(resolve, ms))
}

interface VirtualTimer {
  time: number
  seq: number
  fn: () => void
}

export interface VirtualClockOptions {
  /**
   * Advance to the next due timer on its own whenever the microtask queue has drained (the default).
   * With it off, call `advance()` or `runNext()` from the test.
   */
  autoAdvance?: boolean
  /** Starting time. Default 0. */
  start?: number
}

/**
 * A clock whose time only moves when a timer fires.
 *
 * In `autoAdvance` mode (the default) the clock schedules a macrotask after every timer registration; when
 * it runs, all promise chains have drained and the earliest pending timer is fired, jumping the time to its
 * deadline. Purely promise-driven code (Web Streams, the session, the fake port) therefore runs at full speed
 * while `now()` reports the simulated time.
 */
export class VirtualClock implements Clock {
  private time: number
  private seq = 0
  private timers: VirtualTimer[] = []
  private pumpScheduled = false
  private readonly autoAdvance: boolean

  constructor(options: VirtualClockOptions = {}) {
    this.time = options.start ?? 0
    this.autoAdvance = options.autoAdvance ?? true
  }

  now(): number {
    return this.time
  }

  setTimeout(fn: () => void, ms: number): unknown {
    const timer: VirtualTimer = { time: this.time + Math.max(0, ms), seq: this.seq++, fn }
    this.timers.push(timer)
    this.schedulePump()
    return timer
  }

  clearTimeout(handle: unknown): void {
    const index = this.timers.indexOf(handle as VirtualTimer)
    if (index >= 0) this.timers.splice(index, 1)
  }

  /**
   * Number of timers still waiting.
   * @returns The count.
   */
  get pending(): number {
    return this.timers.length
  }

  /**
   * Fire the earliest pending timer, moving the time to its deadline.
   * @returns `false` when nothing was pending.
   */
  runNext(): boolean {
    const timer = this.takeEarliest()
    if (!timer) return false
    if (timer.time > this.time) this.time = timer.time
    timer.fn()
    return true
  }

  /**
   * Move the time forward by `ms`, firing every timer due on the way, in order.
   * @param ms How far to advance.
   */
  advance(ms: number): void {
    const target = this.time + ms
    for (;;) {
      const timer = this.peekEarliest()
      if (!timer || timer.time > target) break
      this.runNext()
    }
    this.time = target
  }

  private peekEarliest(): VirtualTimer | undefined {
    let best: VirtualTimer | undefined
    for (const timer of this.timers) {
      if (!best || timer.time < best.time || (timer.time === best.time && timer.seq < best.seq)) best = timer
    }
    return best
  }

  private takeEarliest(): VirtualTimer | undefined {
    const timer = this.peekEarliest()
    if (timer) this.timers.splice(this.timers.indexOf(timer), 1)
    return timer
  }

  private schedulePump(): void {
    if (!this.autoAdvance || this.pumpScheduled) return
    this.pumpScheduled = true
    // Node's setImmediate runs after the microtask queue has drained; browsers get a zero timeout.
    const immediate = (globalThis as { setImmediate?: (fn: () => void) => unknown }).setImmediate
    const later = typeof immediate === 'function' ? immediate : (fn: () => void) => setTimeout(fn, 0)
    later(() => {
      this.pumpScheduled = false
      if (this.runNext() && this.timers.length > 0) this.schedulePump()
    })
  }
}
