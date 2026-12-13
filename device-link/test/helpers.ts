import { FakeSerialPort, type FakeSerialPortOptions, Repl, SerialSession, VirtualClock } from '../src/index'

export interface Rig {
  clock: VirtualClock
  port: FakeSerialPort
  session: SerialSession
  repl: Repl
}

export interface RigOptions extends Omit<FakeSerialPortOptions, 'clock'> {
  /** REPL deadline. Default 10 000 ms of simulated time. */
  timeoutMs?: number
}

/**
 * A fake board behind a fake port on a virtual clock (20 ms simulated round trip unless overridden), with an
 * open session and a REPL on it.
 * @param options Port / board options.
 * @returns The assembled rig.
 */
export async function createRig(options: RigOptions = {}): Promise<Rig> {
  const { timeoutMs, ...portOptions } = options
  const clock = new VirtualClock()
  const port = new FakeSerialPort({ rttMs: 20, ...portOptions, clock })
  const session = await SerialSession.open(port, { clock })
  const repl = new Repl(session, { clock, timeoutMs: timeoutMs ?? 10000 })
  return { clock, port, session, repl }
}

export const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

/**
 * Let every pending microtask and virtual-clock pump run.
 * @param turns How many macrotask turns to wait.
 * @returns Resolves after the turns.
 */
export function settle(turns = 3): Promise<void> {
  let p: Promise<void> = Promise.resolve()
  for (let i = 0; i < turns; i++) {
    p = p.then(() => new Promise<void>((resolve) => setImmediate(resolve)))
  }
  return p
}

/**
 * Deterministic pseudo-random bytes.
 * @param length How many.
 * @param seed PRNG seed.
 * @returns Bytes from a linear congruential generator.
 */
export function randomBytes(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length)
  let state = seed >>> 0
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    out[i] = state >>> 24
  }
  return out
}

/**
 * A Python program of roughly `bytes` bytes made of assignment lines.
 * @param bytes Target size.
 * @returns Python source text.
 */
export function makeProgram(bytes: number): string {
  const lines: string[] = ['# generated program', 'import time']
  let size = lines.join('\n').length
  let i = 0
  while (size < bytes) {
    const line = `v${i} = 'line ${i} ${'x'.repeat(20)}'`
    lines.push(line)
    size += line.length + 1
    i++
  }
  return `${lines.join('\n')}\n`
}
