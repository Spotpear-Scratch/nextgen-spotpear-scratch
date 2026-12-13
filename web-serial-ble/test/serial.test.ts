import { describe, expect, test } from 'vitest'
import { NAME_PREFIX, NUS, SERVICE_UUID, Serial, SerialPort, createSerial, isSupported, serial } from '../src/index'
import { MockBluetooth, MockBridge } from './mock-gatt'

describe('Serial', () => {
  test('the default instance does not need Web Bluetooth at import time', async () => {
    expect(isSupported()).toBe(false)
    expect(serial).toBeInstanceOf(Serial)
    await expect(serial.requestPort()).rejects.toMatchObject({ name: 'NotSupportedError' })
  })

  test('requestPort() filters on the service UUID and the name prefix and lists both services as optional', async () => {
    const bridge = new MockBridge()
    const bluetooth = new MockBluetooth([bridge.device])
    const api = createSerial(bluetooth.asBluetooth())
    const port = await api.requestPort()
    expect(port).toBeInstanceOf(SerialPort)
    expect(bluetooth.requestLog).toHaveLength(1)
    expect(bluetooth.requestLog[0]).toEqual({
      filters: [{ services: [SERVICE_UUID] }, { namePrefix: NAME_PREFIX }],
      optionalServices: [SERVICE_UUID, NUS.SERVICE],
    })

    await api.requestPort({ acceptNus: true, namePrefix: 'Custom', allowedBluetoothServiceClassIds: [0x1234] })
    expect(bluetooth.requestLog[1]).toEqual({
      filters: [{ services: [SERVICE_UUID] }, { namePrefix: 'Custom' }, { services: [NUS.SERVICE] }],
      optionalServices: [SERVICE_UUID, NUS.SERVICE, 0x1234],
    })

    await api.requestPort({ acceptAllDevices: true })
    expect(bluetooth.requestLog[2]).toEqual({ acceptAllDevices: true, optionalServices: [SERVICE_UUID, NUS.SERVICE] })
  })

  test('requestPort() surfaces a cancelled chooser and returns one port object per device', async () => {
    const bridge = new MockBridge()
    const bluetooth = new MockBluetooth([bridge.device])
    const api = createSerial(bluetooth.asBluetooth())
    const first = await api.requestPort()
    const second = await api.requestPort()
    expect(second).toBe(first)
    bluetooth.chooser = () => null
    await expect(api.requestPort()).rejects.toMatchObject({ name: 'NotFoundError' })
  })

  test('getPorts() lists permitted devices, or nothing when getDevices() is missing', async () => {
    const bridge = new MockBridge()
    const bluetooth = new MockBluetooth([bridge.device])
    const api = createSerial(bluetooth.asBluetooth())
    const ports = await api.getPorts()
    expect(ports).toHaveLength(1)
    expect(ports[0]).toBe(await api.requestPort())
    expect(ports[0].getInfo()).toEqual({ bluetoothServiceClassId: SERVICE_UUID })

    bluetooth.supportsGetDevices = false
    const bare = createSerial(bluetooth.asBluetooth())
    expect(await bare.getPorts()).toEqual([])
  })
})
