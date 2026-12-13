import { createSerial, type Serial, type SerialBleOptions, type SerialPort } from '../src/index'
import { MockBluetooth, MockBridge, type MockBridgeOptions } from './mock-gatt'

export interface Rig {
  bridge: MockBridge
  bluetooth: MockBluetooth
  serial: Serial
  port: SerialPort
}

/**
 * A bridge, a Bluetooth stack exposing it, a `Serial` over that and the port for the bridge (not yet open).
 * @param bridgeOptions Bridge model configuration.
 * @param serialOptions Options for the `Serial` and its ports.
 * @returns The assembled rig.
 */
export async function createRig(
  bridgeOptions: MockBridgeOptions = {},
  serialOptions: SerialBleOptions = {},
): Promise<Rig> {
  const bridge = new MockBridge(bridgeOptions)
  const bluetooth = new MockBluetooth([bridge.device])
  const serial = createSerial(bluetooth.asBluetooth(), serialOptions)
  const port = await serial.requestPort()
  return { bridge, bluetooth, serial, port }
}

/**
 * Let every pending microtask (the mock's GATT completions and notifications) run. Safe under fake timers.
 * @param turns How many macrotask turns to wait.
 * @returns Resolves after the turns.
 */
export function settle(turns = 1): Promise<void> {
  let p: Promise<void> = Promise.resolve()
  for (let i = 0; i < turns; i++) {
    p = p.then(() => new Promise<void>((resolve) => setImmediate(resolve)))
  }
  return p
}

/**
 * The readable side of an open port.
 * @param port An open port.
 * @returns A reader on its readable stream.
 */
export function getReader(port: SerialPort): ReadableStreamDefaultReader<Uint8Array> {
  if (!port.readable) throw new Error('port has no readable stream')
  return port.readable.getReader()
}

/**
 * The writable side of an open port.
 * @param port An open port.
 * @returns A writer on its writable stream.
 */
export function getWriter(port: SerialPort): WritableStreamDefaultWriter<Uint8Array> {
  if (!port.writable) throw new Error('port has no writable stream')
  return port.writable.getWriter()
}

export function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

export function textOf(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes)
}

export function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.length
  }
  return out
}

/**
 * Read from `reader` until `n` bytes have arrived.
 * @param reader The reader to drain.
 * @param n How many bytes to collect.
 * @returns The bytes, concatenated.
 */
export async function readExactly(reader: ReadableStreamDefaultReader<Uint8Array>, n: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let got = 0
  while (got < n) {
    const { value, done } = await reader.read()
    if (done) throw new Error(`stream ended after ${got} of ${n} bytes`)
    chunks.push(value)
    got += value.length
  }
  return concat(chunks)
}

/**
 * A deterministic byte pattern that exposes reordering and loss.
 * @param length Byte count.
 * @param seed Generator seed.
 * @returns Pseudo-random bytes derived from `seed`.
 */
export function pattern(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length)
  let x = seed >>> 0
  for (let i = 0; i < length; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    out[i] = (x >>> 24) ^ (i & 0xff)
  }
  return out
}
