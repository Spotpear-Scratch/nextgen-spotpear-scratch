import { describe, expect, test } from 'vitest'
import { BUFFERS, CHAR_UUID, LINK, SERVICE_UUID } from '../src/profile'
import { createRig, settle } from './helpers'

describe('SerialPort.open()', () => {
  test('writes the line coding, releases the control lines, never asserts DTR and grants the receive window', async () => {
    const { bridge, port } = await createRig()
    expect(port.readable).toBeNull()
    expect(port.writable).toBeNull()
    expect(port.getBridgeInfo()).toBeNull()

    await port.open({ baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' })
    await settle()

    expect(port.state).toBe('open')
    expect(port.connected).toBe(true)
    expect(port.readable).toBeInstanceOf(ReadableStream)
    expect(port.writable).toBeInstanceOf(WritableStream)

    expect(bridge.lineCodingWrites).toEqual([
      { baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' },
    ])
    expect(bridge.ctrlLinesWrites).toEqual([0])
    expect(bridge.pins).toEqual({ dtr: false, rts: false, en: 'released', boot: 'released' })
    // The initial RXD grant is the whole receive window; the bridge's initial TXD grant reached the port.
    expect(bridge.hostCreditWrites).toEqual([BUFFERS.rxRingBytes])
    expect(bridge.grants).toEqual([BUFFERS.txRingBytes])

    const info = port.getBridgeInfo()
    expect(info?.mode).toBe('v1')
    expect(info?.deviceName).toBe('SpotPear-Bridge-1A2B')
    expect(info?.maxPayload).toBe(LINK.maxPayload)
    expect(info?.info?.featureFlags.hasEn).toBe(true)
    expect(port.getInfo()).toEqual({ bluetoothServiceClassId: SERVICE_UUID })

    // Subscriptions: RXD, STATUS, LINE_STATUS and CREDITS are notifying.
    const svc = bridge.device.gatt.services.find((s) => s.uuid === SERVICE_UUID)
    const notifying = (svc?.characteristics ?? []).filter((c) => c.notifying).map((c) => c.uuid)
    expect(notifying.sort()).toEqual(
      [CHAR_UUID.RXD, CHAR_UUID.STATUS, CHAR_UUID.LINE_STATUS, CHAR_UUID.CREDITS].sort(),
    )
    await port.close()
  })

  test('a second open() rejects with InvalidStateError', async () => {
    const { port } = await createRig()
    await port.open({ baudRate: 115200 })
    await expect(port.open({ baudRate: 115200 })).rejects.toMatchObject({ name: 'InvalidStateError' })
    await port.close()
  })

  test('invalid options reject before touching the radio', async () => {
    const { bridge, port } = await createRig()
    await expect(port.open({ baudRate: 9600, dataBits: 6 as unknown as 8 })).rejects.toThrow(RangeError)
    await expect(port.open({} as SerialOptions)).rejects.toThrow(TypeError)
    expect(bridge.connectCount).toBe(0)
    expect(port.state).toBe('closed')
  })

  test('max_payload follows the negotiated MTU read after subscribing', async () => {
    const { port } = await createRig({ mtu: 100 })
    await port.open({ baudRate: 115200 })
    expect(port.getBridgeInfo()?.maxPayload).toBe(97)
    await port.close()
  })

  test('a device without either service rejects with NotFoundError and drops the link', async () => {
    const { bridge, port } = await createRig({ exposeV1: false, exposeNus: false })
    await expect(port.open({ baudRate: 115200 })).rejects.toMatchObject({ name: 'NotFoundError' })
    await settle()
    expect(bridge.connected).toBe(false)
    expect(port.state).toBe('closed')
  })

  test('a link failure while opening leaves the port closed and reopenable', async () => {
    const { bridge, port } = await createRig()
    bridge.connectFailures = 1
    await expect(port.open({ baudRate: 115200 })).rejects.toMatchObject({ name: 'NetworkError' })
    expect(port.state).toBe('closed')
    await port.open({ baudRate: 115200 })
    expect(port.state).toBe('open')
    await port.close()
  })
})
