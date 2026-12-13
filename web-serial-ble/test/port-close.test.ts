import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createRig, getReader, getWriter, settle } from './helpers'

describe('SerialPort.close()', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  test('keeps the GATT link lingering and a reopen reuses it, rewriting only the line coding', async () => {
    const { bridge, port } = await createRig()
    const disconnects: string[] = []
    port.addEventListener('disconnect', () => disconnects.push('port'))
    await port.open({ baudRate: 115200 })
    await settle()
    await port.close()
    expect(port.state).toBe('closed')
    expect(port.readable).toBeNull()
    expect(bridge.connected).toBe(true)
    expect(port.connected).toBe(true)
    expect(bridge.device.gatt.services[0].characteristics.some((c) => c.notifying)).toBe(false)

    await vi.advanceTimersByTimeAsync(1000)
    await port.open({ baudRate: 921600 })
    await settle()
    expect(bridge.connectCount).toBe(1)
    expect(bridge.lineCodingWrites.map((c) => c.baudRate)).toEqual([115200, 921600])
    expect(bridge.ctrlLinesWrites).toEqual([0])
    expect(bridge.hostCreditWrites).toEqual([16384, 16384])
    expect(bridge.grants).toEqual([16384, 16384])

    await port.close()
    await vi.advanceTimersByTimeAsync(2999)
    expect(bridge.connected).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    await settle()
    expect(bridge.connected).toBe(false)
    expect(port.connected).toBe(false)
    expect(disconnects).toEqual([])

    // After the linger expired the next open() connects afresh.
    await port.open({ baudRate: 115200 })
    expect(bridge.connectCount).toBe(2)
    expect(bridge.ctrlLinesWrites).toEqual([0, 0])
    await port.close()
  })

  test('closeLingerMs: 0 disconnects immediately', async () => {
    const { bridge, port } = await createRig({}, { closeLingerMs: 0 })
    await port.open({ baudRate: 115200 })
    await port.close()
    await settle()
    expect(bridge.connected).toBe(false)
  })

  test('rejects while a stream is locked, resolves once unlocked, and is a no-op on a closed port', async () => {
    const { port } = await createRig()
    await port.open({ baudRate: 115200 })
    const reader = getReader(port)
    await expect(port.close()).rejects.toMatchObject({ name: 'InvalidStateError' })
    reader.releaseLock()
    const writer = getWriter(port)
    await expect(port.close()).rejects.toMatchObject({ name: 'InvalidStateError' })
    writer.releaseLock()
    await port.close()
    await expect(port.close()).resolves.toBeUndefined()
  })

  test('forget() drops the link and forgets the device', async () => {
    const { bridge, port } = await createRig()
    await port.open({ baudRate: 115200 })
    await port.forget()
    await settle()
    expect(bridge.device.forgotten).toBe(true)
    expect(bridge.connected).toBe(false)
    expect(port.state).toBe('closed')
  })
})
