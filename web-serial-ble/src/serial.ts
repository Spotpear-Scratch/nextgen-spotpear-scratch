/*
 * `Serial` (the `navigator.serial` counterpart) over Web Bluetooth.
 */
import { SerialEventTarget, SerialPortEvent } from './events'
import { SerialPort, resolveOptions, type ResolvedSerialBleOptions } from './port'
import { NAME_PREFIX, NUS, SERVICE_UUID } from './profile'
import type { SerialBleOptions, SerialBleRequestOptions, WebSerial } from './types'

type BluetoothLike = Pick<Bluetooth, 'requestDevice'> & Partial<Pick<Bluetooth, 'getDevices'>>

function navigatorBluetooth(): Bluetooth | undefined {
  const nav = (globalThis as { navigator?: Partial<Navigator> }).navigator
  return nav?.bluetooth
}

/**
 * `true` when this browser exposes Web Bluetooth.
 * @returns `true` when `navigator.bluetooth` exists.
 */
export function isSupported(): boolean {
  return navigatorBluetooth() !== undefined
}

/**
 * The Web Serial `Serial` surface. `requestPort()` shows the Web Bluetooth chooser filtered on the SpotPear
 * service UUID and name prefix; `getPorts()` lists the devices the page already has permission for.
 */
export class Serial extends SerialEventTarget implements WebSerial {
  readonly #bluetooth: BluetoothLike | undefined
  readonly #options: ResolvedSerialBleOptions
  readonly #ports = new Map<string, SerialPort>()

  /**
   * @param bluetooth The Web Bluetooth entry point; defaults to `navigator.bluetooth`, looked up on every call
   * so importing this module never throws outside a browser.
   * @param options Applied to every port created by this instance.
   */
  constructor(bluetooth?: BluetoothLike, options: SerialBleOptions = {}) {
    super()
    this.#bluetooth = bluetooth
    this.#options = resolveOptions(options)
  }

  get #bt(): BluetoothLike {
    const bluetooth = this.#bluetooth ?? navigatorBluetooth()
    if (!bluetooth) throw new DOMException('Web Bluetooth is not available.', 'NotSupportedError')
    return bluetooth
  }

  async requestPort(options: SerialBleRequestOptions = {}): Promise<SerialPort> {
    const bluetooth = this.#bt
    const optionalServices: BluetoothServiceUUID[] = [SERVICE_UUID, NUS.SERVICE]
    for (const id of options.allowedBluetoothServiceClassIds ?? []) {
      if (!optionalServices.includes(id)) optionalServices.push(id)
    }
    let request: RequestDeviceOptions
    if (options.acceptAllDevices) {
      request = { acceptAllDevices: true, optionalServices }
    } else {
      const filters: BluetoothLEScanFilter[] = [
        { services: [SERVICE_UUID] },
        { namePrefix: options.namePrefix ?? NAME_PREFIX },
      ]
      if (options.acceptNus) filters.push({ services: [NUS.SERVICE] })
      request = { filters, optionalServices }
    }
    const device = await bluetooth.requestDevice(request)
    return this.#portFor(device)
  }

  async getPorts(): Promise<SerialPort[]> {
    const bluetooth = this.#bt
    if (typeof bluetooth.getDevices !== 'function') return []
    const devices = await bluetooth.getDevices()
    return devices.map((device) => this.#portFor(device))
  }

  /**
   * The port for a device this page already holds (one `SerialPort` per device id).
   * @param device A Web Bluetooth device, e.g. from `bluetooth.getDevices()`.
   * @returns The port for that device.
   */
  portForDevice(device: BluetoothDevice): SerialPort {
    return this.#portFor(device)
  }

  #portFor(device: BluetoothDevice): SerialPort {
    const key = device.id || `${device.name ?? ''}#${this.#ports.size}`
    const existing = this.#ports.get(key)
    if (existing?.device === device) return existing
    const port = new SerialPort(device, this.#options)
    port.bubbleTo((event) => this.emit(new SerialPortEvent(event.type, port)))
    this.#ports.set(key, port)
    return port
  }
}

/**
 * Build a `Serial` over a given `Bluetooth` (for tests and dependency injection) or over `navigator.bluetooth`.
 * @param bluetooth The `Bluetooth` to use; omit for `navigator.bluetooth`.
 * @param options Applied to every port the instance creates.
 * @returns A new `Serial`.
 */
export function createSerial(bluetooth?: BluetoothLike, options?: SerialBleOptions): Serial {
  return new Serial(bluetooth, options)
}

/** The default instance, bound lazily to `navigator.bluetooth`. */
export const serial: Serial = createSerial()
