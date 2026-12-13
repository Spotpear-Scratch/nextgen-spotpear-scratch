/*
 * Transport selection: which Web Serial implementation serves this browser.
 *
 *   native `navigator.serial` → WebUSB polyfill (Android) → `@spotpear/web-serial-ble` (Web Bluetooth)
 *
 * `?transport=serial|usb|ble` or `localStorage['spotpear.transport']` overrides the automatic choice.
 */
import { serial as bleSerial } from '@spotpear/web-serial-ble'
import { serial as usbSerial } from 'web-serial-polyfill'

export type TransportKind = 'serial' | 'usb' | 'ble'

export const TRANSPORT_KINDS: readonly TransportKind[] = ['serial', 'usb', 'ble']

/** What the browser offers, as `selectTransport()` sees it. */
export interface TransportEnv {
  hasSerial?: boolean
  hasUsb?: boolean
  hasBluetooth?: boolean
  hasHid?: boolean
  isAndroid?: boolean
  /** `navigator.userAgentData` high-entropy platform, when known. */
  platform?: string | null
  preference?: TransportKind | null
}

/** Thrown when no transport is available; the message is meant for the user (Firefox, Safari, ...). */
export class TransportUnavailableError extends Error {
  constructor(message = 'This browser supports none of the Web Serial, WebUSB or Web Bluetooth APIs') {
    super(message)
    this.name = 'TransportUnavailableError'
  }
}

/**
 * Decide which transport to use from the browser's capabilities.
 * @param env Capabilities and an optional preference.
 * @returns The transport, or null when nothing usable is available.
 */
export function selectTransport(env: TransportEnv): TransportKind | null {
  const { hasSerial, hasUsb, hasBluetooth, isAndroid, platform, hasHid, preference } = env
  if (preference === 'ble' && hasBluetooth) return 'ble'
  if (preference === 'usb' && hasUsb) return 'usb'
  if (preference === 'serial' && hasSerial) return 'serial'
  if (hasSerial && hasUsb) {
    // Both APIs exist: Android (including "desktop mode", which reports itself as Linux without
    // WebHID) only works through the WebUSB polyfill; everything else prefers the native API.
    return isAndroid || (platform === 'Linux' && !hasHid) ? 'usb' : 'serial'
  }
  if (hasSerial) return 'serial'
  if (hasUsb) return 'usb'
  if (hasBluetooth) return 'ble'
  return null
}

/**
 * The transport the user asked for through `?transport=` or `localStorage['spotpear.transport']`, if any.
 * @returns The preference, or null.
 */
export function getTransportPreference(): TransportKind | null {
  let preference: string | null = null
  try {
    if (typeof location !== 'undefined' && location.search) {
      preference = new URLSearchParams(location.search).get('transport')
    }
    if (!preference && typeof localStorage !== 'undefined') {
      preference = localStorage.getItem('spotpear.transport')
    }
  } catch {
    preference = null
  }
  return (TRANSPORT_KINDS as readonly string[]).includes(preference ?? '') ? (preference as TransportKind) : null
}

/**
 * Read the browser's capabilities.
 * @returns The environment for `selectTransport()`.
 */
export async function detectTransportEnv(): Promise<TransportEnv> {
  if (typeof navigator === 'undefined') {
    throw new TransportUnavailableError('Web Serial requires a browser environment')
  }
  const nav = navigator as Navigator & {
    userAgentData?: { getHighEntropyValues?: (hints: string[]) => Promise<{ platform?: string }> }
  }
  const env: TransportEnv = {
    hasSerial: 'serial' in nav,
    hasUsb: 'usb' in nav,
    hasBluetooth: 'bluetooth' in nav,
    hasHid: 'hid' in nav,
    isAndroid: /Android/i.test(nav.userAgent || ''),
    platform: null,
    preference: getTransportPreference(),
  }
  if (env.hasSerial && env.hasUsb && typeof nav.userAgentData?.getHighEntropyValues === 'function') {
    try {
      env.platform = (await nav.userAgentData.getHighEntropyValues(['platform'])).platform ?? null
    } catch {
      env.platform = null
    }
  }
  return env
}

/**
 * Pick the Web Serial implementation for this browser.
 * @returns The native `navigator.serial`, the WebUSB polyfill, or the BLE polyfill.
 */
let currentTransport: TransportKind | null = null

/**
 * The transport `selectSerialApi()` picked most recently.
 * @returns The kind, or null before the first selection.
 */
export function getCurrentTransport(): TransportKind | null {
  return currentTransport
}

export async function selectSerialApi(): Promise<Serial> {
  const env = await detectTransportEnv()
  const transport = selectTransport(env)
  currentTransport = transport
  if (transport === 'serial') return navigator.serial
  if (transport === 'usb') return usbSerial as unknown as Serial
  if (transport === 'ble') return bleSerial
  throw new TransportUnavailableError()
}

/**
 * Ask the user for a port through the selected transport.
 * @param options Web Serial request options (filters).
 * @returns The chosen port, not yet open.
 */
export async function requestPort(options?: SerialPortRequestOptions): Promise<SerialPort> {
  const api = await selectSerialApi()
  return api.requestPort(options)
}

/**
 * A port for the same physical device as `previous`, after a reset or re-enumeration invalidated it.
 * The browser keeps the permission grant, so `getPorts()` hands out a usable port without a user gesture.
 * @param previous The port that was in use (may be stale, or null).
 * @returns The same object when it is still listed, else one whose USB ids match, else null.
 */
export async function reacquirePort(previous: SerialPort | null | undefined): Promise<SerialPort | null> {
  const api = await selectSerialApi()
  const ports = await api.getPorts()
  if (previous && ports.includes(previous)) return previous
  if (!previous) return ports.length === 1 ? ports[0] : null
  const want = safeInfo(previous)
  const match = ports.find((port) => sameDevice(safeInfo(port), want))
  return match ?? null
}

/**
 * Wait for such a port to appear: a USB device that resets is gone from `getPorts()` for a moment.
 * @param previous The port that was in use.
 * @param options How long and how often to look.
 * @param options.timeoutMs Give up after this long (default 5000).
 * @param options.intervalMs Time between looks (default 250).
 * @param options.sleep Waiter, for tests.
 * @returns The port, or null when none showed up in time.
 */
export async function waitForPort(
  previous: SerialPort | null | undefined,
  options: { timeoutMs?: number; intervalMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<SerialPort | null> {
  const timeoutMs = options.timeoutMs ?? 5000
  const intervalMs = options.intervalMs ?? 250
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const port = await reacquirePort(previous)
    if (port) return port
    if (Date.now() >= deadline) return null
    await sleep(intervalMs)
  }
}

const safeInfo = (port: SerialPort): SerialPortInfo => {
  try {
    return port.getInfo()
  } catch {
    return {}
  }
}

const sameDevice = (a: SerialPortInfo, b: SerialPortInfo): boolean =>
  a.usbVendorId !== undefined &&
  a.usbVendorId === b.usbVendorId &&
  a.usbProductId !== undefined &&
  a.usbProductId === b.usbProductId

/**
 * Pulse the board's reset line through the port's control signals.
 *
 * A board can stop answering on USB (the ESP32 USB-Serial-JTAG goes quiet: reads return end-of-file, which
 * the browser reports as "The device has been lost") while it is perfectly healthy; a reset revives it. This
 * is the classic sequence `esptool` and `mpremote` use: RTS asserted with DTR released pulls EN low.
 * @param port The open port.
 * @param options How long to hold the line.
 * @param options.holdMs How long EN stays low (default 120).
 * @param options.sleep Waiter, for tests.
 */
/**
 * How long to leave a board alone after any reset (a pulse, the flasher's hard reset) before writing to it.
 *
 * On the ESP32-C3's USB-Serial-JTAG a byte that arrives in the first ~0.45 s after a reset (while the ROM
 * and the bootloader run) sits in the RX FIFO before MicroPython arms its interrupt; images before patch
 * 0004 never read it, NAK every later packet and are deaf until a bootloader round trip. The editor used
 * to probe a board right after its post-flash reset, which is how a flash left the MiniTV "stuck"
 * (measured 2026-09-10, docs/design-board-recovery.md). A generous margin over the boot: 1.5 s.
 */
export const POST_RESET_QUIET_MS = 1500

export async function pulseReset(
  port: SerialPort,
  options: { holdMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const holdMs = options.holdMs ?? 120
  await port.setSignals({ dataTerminalReady: false, requestToSend: false })
  await sleep(20)
  await port.setSignals({ dataTerminalReady: false, requestToSend: true })
  await sleep(holdMs)
  await port.setSignals({ dataTerminalReady: false, requestToSend: false })
}
