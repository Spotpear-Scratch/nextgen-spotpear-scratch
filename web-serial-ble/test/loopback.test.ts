import { describe, expect, test } from 'vitest'
import { concat, createRig, getReader, getWriter, pattern } from './helpers'

describe('loopback', () => {
  test('1 MB through the bridge and back without loss or reordering', async () => {
    const { bridge, port } = await createRig()
    await port.open({ baudRate: 921600 })
    const total = 1024 * 1024
    const data = pattern(total, 7)

    const reader = getReader(port)
    const received: Uint8Array[] = []
    const readAll = (async () => {
      let got = 0
      while (got < total) {
        const { value, done } = await reader.read()
        if (done) break
        received.push(value)
        got += value.length
      }
    })()

    const writer = getWriter(port)
    for (let offset = 0; offset < total; offset += 4096) {
      await writer.write(data.subarray(offset, Math.min(total, offset + 4096)))
    }
    await readAll
    writer.releaseLock()
    reader.releaseLock()

    expect(concat(received)).toEqual(data)
    expect(concat(bridge.receivedFromHost)).toEqual(data)
    expect(bridge.rxDropped).toBe(0)
    expect(bridge.txDropped).toBe(0)
    expect(bridge.txdViolations).toEqual([])
    expect(Math.max(...bridge.txdWrites)).toBeLessThanOrEqual(512)
    expect(Math.max(...bridge.rxdNotifications)).toBeLessThanOrEqual(512)
    expect((await port.readStatus()).rxOverflow).toBe(false)
    await port.close()
  }, 60000)
})
