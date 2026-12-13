import { describe, expect, test } from 'vitest'
import { LINE_STATUS, STATUS } from '../src/profile'
import { createRig, settle } from './helpers'

describe('control lines', () => {
  test("esptool's classic reset maps onto CTRL_LINES writes and NodeMCU pin transitions", async () => {
    const { bridge, port } = await createRig()
    await port.open({ baudRate: 115200 })
    const openWrites = bridge.ctrlLinesWrites.length
    const openPins = bridge.pinLog.length

    await port.setSignals({ dataTerminalReady: false, requestToSend: true }) // EN low
    await port.setSignals({ dataTerminalReady: true, requestToSend: false }) // EN released, BOOT low
    await port.setSignals({ dataTerminalReady: false }) // BOOT released

    expect(bridge.ctrlLinesWrites.slice(openWrites)).toEqual([0b10, 0b01, 0b00])
    expect(bridge.pinLog.slice(openPins).map((p) => [p.en, p.boot])).toEqual([
      ['low', 'released'],
      ['released', 'low'],
      ['released', 'released'],
    ])

    await port.setSignals({ break: true })
    expect(bridge.ctrlLines).toBe(0b100)
    await port.setSignals({ requestToSend: true })
    expect(bridge.ctrlLines).toBe(0b110)
    await port.close()
  })

  test('setSignals() needs at least one signal and an open port', async () => {
    const { port } = await createRig()
    await expect(port.setSignals({ dataTerminalReady: true })).rejects.toMatchObject({ name: 'InvalidStateError' })
    await port.open({ baudRate: 115200 })
    await expect(port.setSignals({})).rejects.toThrow(TypeError)
    await port.close()
  })

  test('getSignals() decodes LINE_STATUS', async () => {
    const { bridge, port } = await createRig()
    await port.open({ baudRate: 115200 })
    expect(await port.getSignals()).toEqual({
      clearToSend: false,
      dataCarrierDetect: false,
      dataSetReady: false,
      ringIndicator: false,
    })
    bridge.setLineStatus(LINE_STATUS.CTS | LINE_STATUS.DSR | LINE_STATUS.TARGET_LINK_UP)
    await settle()
    expect(port.lastLineStatus.targetLinkUp).toBe(true)
    expect(await port.getSignals()).toEqual({
      clearToSend: true,
      dataCarrierDetect: false,
      dataSetReady: true,
      ringIndicator: false,
    })
    await port.close()
  })

  test('readStatus() returns and clears the sticky bits', async () => {
    const { bridge, port } = await createRig()
    await port.open({ baudRate: 115200 })
    bridge.setStatus(STATUS.RX_OVERFLOW | STATUS.DATA_READY)
    await settle()
    expect(port.lastStatus.rxOverflow).toBe(true)
    expect((await port.readStatus()).rxOverflow).toBe(true)
    expect((await port.readStatus()).rxOverflow).toBe(false)
    await port.close()
  })
})
