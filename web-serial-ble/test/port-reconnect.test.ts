import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { SerialPortEvent } from '../src/index'
import { bytesOf, createRig, getReader, getWriter, readExactly, settle } from './helpers'

describe('reconnect', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  test('a dropped link is reconnected with backoff; streams, line coding and signals survive', async () => {
    const { bridge, port, serial } = await createRig()
    const events: string[] = []
    port.addEventListener('disconnect', () => events.push('port'))
    serial.addEventListener('disconnect', () => events.push('serial'))
    await port.open({ baudRate: 460800 })
    await port.setSignals({ dataTerminalReady: true })
    await settle()
    const reader = getReader(port)
    const writer = getWriter(port)
    const pendingRead = reader.read()

    bridge.forceDisconnect()
    await settle()
    expect(bridge.connected).toBe(false)
    expect(bridge.pins.dtr).toBe(false) // the bridge released the lines on disconnect
    const pendingWrite = writer.write(bytesOf('after the drop'))
    await settle()
    expect(bridge.txdWrites).toEqual([])

    await vi.advanceTimersByTimeAsync(499)
    expect(bridge.connectCount).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    await settle(4)
    expect(bridge.connectCount).toBe(2)
    expect(bridge.lineCodingWrites.map((c) => c.baudRate)).toEqual([460800, 460800])
    expect(bridge.ctrlLinesWrites).toEqual([0, 1, 1])
    expect(bridge.pins.dtr).toBe(true)
    expect(bridge.hostCreditWrites).toEqual([16384, 0, 16384])

    await pendingWrite
    const { value } = await pendingRead
    expect(value).toEqual(bytesOf('after the drop'))
    expect(events).toEqual([])
    expect(port.state).toBe('open')

    reader.releaseLock()
    writer.releaseLock()
    await port.close()
  })

  test('backoff doubles from 500 ms to 4 s and the last failure errors the streams and fires disconnect', async () => {
    const { bridge, port, serial } = await createRig()
    const events: string[] = []
    port.addEventListener('disconnect', () => events.push('port'))
    port.ondisconnect = () => events.push('port.ondisconnect')
    serial.addEventListener('disconnect', (ev) => events.push(`serial:${(ev as SerialPortEvent).port === port}`))
    await port.open({ baudRate: 115200 })
    await settle()
    const reader = getReader(port)
    const writer = getWriter(port)
    const pendingRead = reader.read()
    const pendingWrite = writer.write(bytesOf('never sent'))
    // Both settle with a rejection long before the assertions below look at them.
    pendingRead.catch(() => {})
    pendingWrite.catch(() => {})

    bridge.connectFailures = Infinity
    bridge.forceDisconnect()
    await settle()
    let attempts = 0
    const server = bridge.device.gatt
    const originalConnect = server.connect.bind(server)
    server.connect = async () => {
      attempts++
      return originalConnect()
    }
    for (const [delay, expected] of [
      [500, 1],
      [1000, 2],
      [2000, 3],
      [4000, 4],
      [4000, 5],
    ] as const) {
      await vi.advanceTimersByTimeAsync(delay - 1)
      expect(attempts).toBe(expected - 1)
      await vi.advanceTimersByTimeAsync(1)
      await settle()
      expect(attempts).toBe(expected)
    }
    await settle(2)

    const readError = await pendingRead.then(
      () => null,
      (error: unknown) => error,
    )
    expect(readError).toBeInstanceOf(DOMException)
    expect((readError as DOMException).name).toBe('NetworkError')
    // esptool-js's rawRead() looks for exactly this wording to report a lost device.
    expect((readError as DOMException).message).toContain('device has been lost')
    await expect(pendingWrite).rejects.toMatchObject({ name: 'NetworkError' })
    expect(port.connected).toBe(false)
    expect(port.state).toBe('closed')
    expect(port.readable).toBeNull()
    expect(port.writable).toBeNull()
    expect(events).toEqual(['port.ondisconnect', 'port', 'serial:true'])

    reader.releaseLock()
    writer.releaseLock()
    await expect(port.close()).resolves.toBeUndefined()
    await expect(port.open({ baudRate: 115200 })).rejects.toMatchObject({ name: 'NetworkError' })
  })

  test('close() during a reconnect gives up on the link without a disconnect event', async () => {
    const { bridge, port } = await createRig()
    const events: string[] = []
    port.addEventListener('disconnect', () => events.push('port'))
    await port.open({ baudRate: 115200 })
    bridge.forceDisconnect()
    await settle()
    await port.close()
    await vi.advanceTimersByTimeAsync(20000)
    await settle()
    expect(bridge.connectCount).toBe(1)
    expect(events).toEqual([])
  })

  test('a drop while the link lingers after close() fires disconnect and the next open() reconnects', async () => {
    const { bridge, port } = await createRig()
    const events: string[] = []
    port.addEventListener('disconnect', () => events.push('port'))
    await port.open({ baudRate: 115200 })
    await port.close()
    bridge.forceDisconnect()
    await settle()
    expect(events).toEqual(['port'])
    await port.open({ baudRate: 115200 })
    expect(bridge.connectCount).toBe(2)
    const reader = getReader(port)
    bridge.fromTarget(bytesOf('ok'))
    expect(await readExactly(reader, 2)).toEqual(bytesOf('ok'))
    reader.releaseLock()
    await port.close()
  })
})
