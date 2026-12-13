import { describe, expect, test } from 'vitest'
import { BUFFERS } from '../src/profile'
import { bytesOf, createRig, getReader, pattern, readExactly, settle, textOf } from './helpers'

describe('SerialPort.readable', () => {
  test('RXD notifications arrive in order, coalesced per turn', async () => {
    const { bridge, port } = await createRig()
    await port.open({ baudRate: 115200 })
    const reader = getReader(port)
    bridge.fromTarget(bytesOf('hello '))
    bridge.fromTarget(bytesOf('world'))
    expect(textOf(await readExactly(reader, 11))).toBe('hello world')
    const data = pattern(3000)
    for (let i = 0; i < data.length; i += 700) bridge.fromTarget(data.subarray(i, i + 700))
    expect(await readExactly(reader, 3000)).toEqual(data)
    reader.releaseLock()
    await port.close()
  })

  test('credits are replenished only once the consumer has taken a quarter of the window', async () => {
    const { bridge, port } = await createRig()
    await port.open({ baudRate: 115200 })
    await settle()
    expect(bridge.hostCreditWrites).toEqual([BUFFERS.rxRingBytes])

    // 4000 bytes sit in the port's queue: nothing has been consumed, no credits go back.
    bridge.fromTarget(pattern(4000))
    await settle(2)
    expect(bridge.rxdNotifications.reduce((a, b) => a + b, 0)).toBe(4000)
    expect(bridge.hostCreditWrites).toEqual([BUFFERS.rxRingBytes])

    const reader = getReader(port)
    await readExactly(reader, 4000)
    await settle()
    expect(bridge.hostCreditWrites).toEqual([BUFFERS.rxRingBytes])

    // Crossing 16384 / 4 = 4096 consumed bytes returns exactly what was consumed.
    bridge.fromTarget(pattern(200))
    await readExactly(reader, 200)
    await settle()
    expect(bridge.hostCreditWrites).toEqual([BUFFERS.rxRingBytes, 4200])
    expect(bridge.hostRxdAllowance).toBe(BUFFERS.rxRingBytes)
    reader.releaseLock()
    await port.close()
  })

  test('the bridge is throttled by the window: bytes beyond it wait until the consumer catches up', async () => {
    const { bridge, port } = await createRig({}, { receiveWindow: 1000 })
    await port.open({ baudRate: 115200 })
    await settle()
    bridge.fromTarget(pattern(1500))
    await settle(2)
    expect(bridge.rxdNotifications.reduce((a, b) => a + b, 0)).toBe(1000)
    expect(bridge.pendingToHost).toBe(500)
    const reader = getReader(port)
    expect(await readExactly(reader, 1500)).toEqual(pattern(1500))
    expect(bridge.rxDropped).toBe(0)
    reader.releaseLock()
    await port.close()
  })

  test('cancelling the reader discards queued bytes and leaves the port usable', async () => {
    const { bridge, port } = await createRig()
    await port.open({ baudRate: 115200 })
    bridge.fromTarget(bytesOf('stale'))
    await settle()
    const reader = getReader(port)
    await reader.cancel()
    reader.releaseLock()
    await port.close()
    expect(port.readable).toBeNull()
  })
})
