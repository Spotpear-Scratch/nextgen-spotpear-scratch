import { describe, expect, test } from 'vitest'
import { NUS } from '../src/profile'
import { bytesOf, concat, createRig, getReader, getWriter, pattern, readExactly, textOf } from './helpers'

describe('NUS fallback', () => {
  test('a NUS-only device opens without credits, line coding or control lines', async () => {
    const { bridge, port } = await createRig({ exposeV1: false })
    await port.open({ baudRate: 115200 })
    expect(port.getInfo()).toEqual({ bluetoothServiceClassId: NUS.SERVICE })
    expect(port.getBridgeInfo()).toMatchObject({ mode: 'nus', info: null, maxPayload: 20 })
    expect(bridge.hostCreditWrites).toEqual([])
    expect(bridge.lineCodingWrites).toEqual([])
    expect(bridge.ctrlLinesWrites).toEqual([])

    await expect(port.setSignals({ dataTerminalReady: true, requestToSend: true })).resolves.toBeUndefined()
    expect(bridge.ctrlLinesWrites).toEqual([])
    expect(await port.getSignals()).toEqual({
      clearToSend: false,
      dataCarrierDetect: false,
      dataSetReady: false,
      ringIndicator: false,
    })
    expect((await port.readStatus()).raw).toBe(0)

    const writer = getWriter(port)
    const reader = getReader(port)
    const data = pattern(70)
    await writer.write(data)
    expect(bridge.txdWrites).toEqual([20, 20, 20, 10])
    expect(await readExactly(reader, 70)).toEqual(data)
    writer.releaseLock()
    reader.releaseLock()
    await port.close()
  })

  test('nusMaxPayload raises the fragment size when the caller knows the MTU', async () => {
    const { bridge, port } = await createRig({ exposeV1: false }, { nusMaxPayload: 100 })
    await port.open({ baudRate: 115200 })
    const writer = getWriter(port)
    await writer.write(bytesOf('x'.repeat(150)))
    writer.releaseLock()
    expect(bridge.txdWrites).toEqual([100, 50])
    expect(textOf(concat(bridge.receivedFromHost))).toBe('x'.repeat(150))
    await port.close()
  })
})
