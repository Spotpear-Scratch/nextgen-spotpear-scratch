import { afterEach, describe, expect, test } from 'vitest'
import {
  describeConnection,
  getCurrentTransport,
  getTransportPreference,
  pulseReset,
  reacquirePort,
  waitForPort,
  requestPort,
  selectSerialApi,
  selectTransport,
  TRANSPORT_KINDS,
  TransportUnavailableError,
} from '../src/index'

describe('selectTransport', () => {
  test('picks by capability and honours a preference', () => {
    expect(selectTransport({ hasSerial: true, hasUsb: false, hasBluetooth: false })).toBe('serial')
    expect(selectTransport({ hasSerial: false, hasUsb: true, hasBluetooth: false })).toBe('usb')
    // Bluefy / WebBLE: only Web Bluetooth
    expect(selectTransport({ hasSerial: false, hasUsb: false, hasBluetooth: true })).toBe('ble')
    expect(selectTransport({ hasSerial: false, hasUsb: false, hasBluetooth: false })).toBeNull()
    // Desktop Chrome has all three: native serial wins.
    expect(
      selectTransport({ hasSerial: true, hasUsb: true, hasBluetooth: true, hasHid: true, platform: 'Linux' }),
    ).toBe('serial')
    // Android Chrome: WebUSB polyfill.
    expect(selectTransport({ hasSerial: true, hasUsb: true, hasBluetooth: true, isAndroid: true })).toBe('usb')
    // Android desktop mode
    expect(
      selectTransport({ hasSerial: true, hasUsb: true, hasBluetooth: true, platform: 'Linux', hasHid: false }),
    ).toBe('usb')
    // Explicit preference.
    expect(
      selectTransport({ hasSerial: true, hasUsb: true, hasBluetooth: true, hasHid: true, preference: 'ble' }),
    ).toBe('ble')
    // unavailable preference falls through
    expect(
      selectTransport({ hasSerial: true, hasUsb: true, hasBluetooth: false, hasHid: true, preference: 'ble' }),
    ).toBe('serial')
    expect(
      selectTransport({ hasSerial: true, hasUsb: true, hasBluetooth: true, hasHid: true, preference: 'usb' }),
    ).toBe('usb')
    expect(
      selectTransport({ hasSerial: true, hasUsb: true, hasBluetooth: true, isAndroid: true, preference: 'serial' }),
    ).toBe('serial')
  })

  test('getTransportPreference is null outside a browser', () => {
    expect(getTransportPreference()).toBeNull()
    expect(TRANSPORT_KINDS).toEqual(['serial', 'usb', 'ble'])
  })

  test('selectSerialApi and requestPort fail with a clear message where nothing is available', async () => {
    await expect(selectSerialApi()).rejects.toBeInstanceOf(TransportUnavailableError)
    await expect(requestPort()).rejects.toThrow(/Web Serial|Web Bluetooth|browser/)
  })
})

describe('reacquirePort / waitForPort', () => {
  const nav = globalThis as { navigator?: unknown }
  const had = 'navigator' in globalThis
  const original = nav.navigator
  const fakePort = (usbVendorId?: number, usbProductId?: number) =>
    ({ getInfo: () => ({ usbVendorId, usbProductId }) }) as unknown as SerialPort
  const withPorts = (ports: SerialPort[]) => {
    Object.defineProperty(globalThis, 'navigator', {
      value: { serial: { getPorts: () => Promise.resolve(ports), requestPort: () => Promise.resolve(ports[0]) } },
      configurable: true,
      writable: true,
    })
  }
  afterEach(() => {
    if (had) Object.defineProperty(globalThis, 'navigator', { value: original, configurable: true, writable: true })
    else delete (globalThis as { navigator?: unknown }).navigator
  })

  test('keeps the same port while it is listed, and matches by USB ids after a re-enumeration', async () => {
    const before = fakePort(0x303a, 0x1001)
    withPorts([before])
    expect(await reacquirePort(before)).toBe(before)

    const after = fakePort(0x303a, 0x1001)
    withPorts([after])
    expect(await reacquirePort(before)).toBe(after)

    withPorts([fakePort(0x1234, 0x5678)])
    expect(await reacquirePort(before)).toBeNull()

    withPorts([fakePort(undefined, undefined)])
    expect(await reacquirePort(fakePort(undefined, undefined))).toBeNull()
  })

  test('waitForPort polls until the device comes back, and gives up at the deadline', async () => {
    const before = fakePort(0x303a, 0x1001)
    const after = fakePort(0x303a, 0x1001)
    let calls = 0
    Object.defineProperty(globalThis, 'navigator', {
      value: { serial: { getPorts: () => Promise.resolve(++calls < 3 ? [] : [after]) } },
      configurable: true,
      writable: true,
    })
    expect(await waitForPort(before, { intervalMs: 1, sleep: () => Promise.resolve() })).toBe(after)
    expect(calls).toBe(3)

    withPorts([])
    expect(await waitForPort(before, { timeoutMs: 0, sleep: () => Promise.resolve() })).toBeNull()
  })
})

describe('pulseReset', () => {
  test('drives EN low with RTS while DTR stays released, then lets it go', async () => {
    const signals: Record<string, boolean | undefined>[] = []
    const port = {
      setSignals: (s: Record<string, boolean>) => Promise.resolve(void signals.push({ ...s })),
    } as unknown as SerialPort
    await pulseReset(port, { sleep: () => Promise.resolve() })
    expect(signals).toEqual([
      { dataTerminalReady: false, requestToSend: false },
      { dataTerminalReady: false, requestToSend: true },
      { dataTerminalReady: false, requestToSend: false },
    ])
  })
})

describe('choosing the transport', () => {
  const nav = globalThis as { navigator?: unknown }
  const had = 'navigator' in globalThis
  const original = nav.navigator
  afterEach(() => {
    if (had) Object.defineProperty(globalThis, 'navigator', { value: original, configurable: true, writable: true })
    else delete (globalThis as { navigator?: unknown }).navigator
  })
  const browser = (api: Record<string, unknown>) =>
    Object.defineProperty(globalThis, 'navigator', {
      value: { userAgent: '', ...api },
      configurable: true,
      writable: true,
    })

  test('requestPort takes the transport the person chose, and refuses one the browser lacks', async () => {
    const usbPort = { getInfo: () => ({}) } as unknown as SerialPort
    browser({ serial: { requestPort: () => Promise.resolve(usbPort), getPorts: () => Promise.resolve([usbPort]) } })
    expect(await requestPort(undefined, 'serial')).toBe(usbPort)
    expect(getCurrentTransport()).toBe('serial')
    await expect(requestPort(undefined, 'ble')).rejects.toThrow('This browser cannot connect by Bluetooth')
    await expect(selectSerialApi('usb')).rejects.toBeInstanceOf(TransportUnavailableError)
  })

  test('describeConnection tells a direct Bluetooth link from one through a bridge', () => {
    const blePort = (mode: 'bridge' | 'direct' | null, deviceName = 'SpotPear-BOX-3F2A') =>
      ({
        getBridgeInfo: () => ({
          mode: mode ? 'v1' : 'nus',
          deviceName,
          maxPayload: 244,
          info: mode ? { mode } : null,
        }),
      }) as unknown as SerialPort
    expect(describeConnection(blePort('direct'), 'ble')).toEqual({
      transport: 'ble',
      bluetooth: { via: 'direct', name: 'SpotPear-BOX-3F2A' },
    })
    expect(describeConnection(blePort('bridge', 'SpotPear-Bridge-1C07'), 'ble')).toEqual({
      transport: 'ble',
      bluetooth: { via: 'bridge', name: 'SpotPear-Bridge-1C07' },
    })
    // the Nordic UART Service: a board's own service
    expect(describeConnection(blePort(null), 'ble').bluetooth?.via).toBe('direct')
    expect(describeConnection({} as SerialPort, 'serial')).toEqual({ transport: 'serial', bluetooth: null })
  })
})
