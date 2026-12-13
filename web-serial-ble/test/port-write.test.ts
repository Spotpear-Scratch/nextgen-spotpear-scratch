import { describe, expect, test } from 'vitest'
import { LINK } from '../src/profile'
import { concat, createRig, getWriter, pattern, settle } from './helpers'

describe('SerialPort.writable', () => {
  test('fragments at max_payload (512 with MTU 517)', async () => {
    const { bridge, port } = await createRig()
    await port.open({ baudRate: 115200 })
    const data = pattern(1200)
    const writer = getWriter(port)
    await writer.write(data)
    writer.releaseLock()
    expect(bridge.txdWrites).toEqual([512, 512, 176])
    expect(concat(bridge.receivedFromHost)).toEqual(data)
    expect(bridge.txdViolations).toEqual([])
    await port.close()
  })

  test('fragments at a smaller MTU', async () => {
    const { bridge, port } = await createRig({ mtu: 64 })
    await port.open({ baudRate: 115200 })
    const writer = getWriter(port)
    await writer.write(pattern(150))
    writer.releaseLock()
    expect(bridge.txdWrites).toEqual([61, 61, 28])
    await port.close()
  })

  test('never writes beyond the outstanding credits and resumes on a CREDITS notification', async () => {
    const { bridge, port } = await createRig({ initialTxGrant: 100, autoReplenish: false })
    await port.open({ baudRate: 115200 })
    await settle()
    const data = pattern(300)
    const writer = getWriter(port)
    const done = writer.write(data)
    await settle(3)
    expect(bridge.txdWrites).toEqual([100])
    expect(bridge.txdViolations).toEqual([])
    expect(bridge.hostWriteAllowance).toBe(0)

    bridge.grant(150)
    await settle(3)
    expect(bridge.txdWrites).toEqual([100, 150])

    bridge.grant(1000)
    await done
    writer.releaseLock()
    expect(bridge.txdWrites).toEqual([100, 150, 50])
    expect(concat(bridge.receivedFromHost)).toEqual(data)
    expect(bridge.txdViolations).toEqual([])
    await port.close()
  })

  test('a write rejected for length halves the fragment size, re-reads INFO and retries', async () => {
    const { bridge, port } = await createRig()
    await port.open({ baudRate: 115200 })
    expect(port.getBridgeInfo()?.maxPayload).toBe(512)
    // The bridge renegotiated to a smaller MTU behind our back.
    bridge.setMtu(200)
    const data = pattern(600)
    const writer = getWriter(port)
    await writer.write(data)
    writer.releaseLock()
    // First attempt (512) is rejected, INFO now says 197 -> min(256, 197).
    expect(port.getBridgeInfo()?.maxPayload).toBe(197)
    expect(bridge.txdWrites).toEqual([197, 197, 197, 9])
    expect(concat(bridge.receivedFromHost)).toEqual(data)
    await port.close()
  })

  test('the fragment size never drops below 20 and a persistent rejection surfaces', async () => {
    const { bridge, port } = await createRig({ mtu: 23 })
    await port.open({ baudRate: 115200 })
    expect(port.getBridgeInfo()?.maxPayload).toBe(LINK.minPayload)
    bridge.maxPayload = 10 // a broken bridge that rejects even 20-byte writes
    const writer = getWriter(port)
    await expect(writer.write(pattern(30))).rejects.toMatchObject({ name: 'NetworkError' })
    expect(port.getBridgeInfo()?.maxPayload).toBe(LINK.minPayload)
    writer.releaseLock()
  })

  test('uses writeValue when the characteristic lacks write-without-response', async () => {
    const { bridge, port } = await createRig()
    const svc = bridge.device.gatt.services[0]
    const txd = svc.characteristics.find((c) => c.uuid.startsWith('0000fff8'))
    if (!txd) throw new Error('no TXD characteristic')
    txd.properties.writeWithoutResponse = false
    await port.open({ baudRate: 115200 })
    const writer = getWriter(port)
    await writer.write(pattern(40))
    writer.releaseLock()
    expect(bridge.txdWrites).toEqual([40])
    await port.close()
  })
})
