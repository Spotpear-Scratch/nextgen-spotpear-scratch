/*
 * Public types of @spotpear/web-serial-ble.
 *
 * This file deliberately declares no `Serial` / `SerialPort` of its own so the aliases below resolve to the
 * ambient Web Serial interfaces from `@types/w3c-web-serial`.
 */

/** The ambient Web Serial `SerialPort` interface our port implements. */
export type WebSerialPort = SerialPort
/** The ambient Web Serial `Serial` interface (`navigator.serial`). */
export type WebSerial = Serial

/** Which GATT service the port is talking to. */
export type BridgeMode = 'v1' | 'nus'

/** Options accepted by `createSerial()` and applied to every port it creates. */
export interface SerialBleOptions {
  /** How long `close()` keeps the GATT link alive so a reopen (baud change) can reuse it. Default 3000 ms. */
  closeLingerMs?: number
  /** Reconnect attempts after an unexpected `gattserverdisconnected` while open. Default 5. */
  reconnectAttempts?: number
  /** First reconnect delay; doubles per attempt. Default 500 ms. */
  reconnectBackoffMs?: number
  /** Cap for the reconnect delay. Default 4000 ms. */
  reconnectBackoffMaxMs?: number
  /** RXD credit window granted to the bridge (bytes). Default 16384 (the bridge's ring size). */
  receiveWindow?: number
  /** TX fragment size in NUS mode, where no INFO characteristic tells us the MTU. Default 20. */
  nusMaxPayload?: number
}

/** Extra `requestPort()` options on top of the Web Serial ones (whose USB filters are ignored). */
export interface SerialBleRequestOptions extends SerialPortRequestOptions {
  /** Advertised name prefix to accept next to the service UUID filter. Default `SpotPear`. */
  namePrefix?: string
  /** Also accept devices that only advertise the Nordic UART Service. */
  acceptNus?: boolean
  /** Show every BLE device (Web Bluetooth `acceptAllDevices`); the services stay in `optionalServices`. */
  acceptAllDevices?: boolean
}

/** Decoded INFO characteristic (profile §4). */
export interface InfoRecord {
  protocolVersion: number
  /** 0 bridge, 1 direct. */
  mode: 'bridge' | 'direct'
  /** Largest TXD write / RXD notification the bridge accepts, as reported by the bridge. */
  maxPayload: number
  /** Raw feature bit mask; see `FEATURE` and `decodeFeatures()`. */
  features: number
  featureFlags: FeatureFlags
  rxBuffer: number
  txBuffer: number
  firmware: { major: number; minor: number; patch: number }
  firmwareVersion: string
  boardId: number
  boardName: string
}

export interface FeatureFlags {
  hasEn: boolean
  hasBoot: boolean
  hasPower: boolean
  hasBreak: boolean
  credits: boolean
  lineCoding: boolean
  hwFlow: boolean
  nusCompat: boolean
  bootloaderCmd: boolean
  usbCdc: boolean
}

/** What `SerialPort.getBridgeInfo()` returns once the port has been opened. */
export interface BridgeInfo {
  mode: BridgeMode
  deviceName: string | undefined
  /** The fragment size the port is currently using for TXD writes. */
  maxPayload: number
  /** Decoded INFO in v1 mode; `null` in NUS mode. */
  info: InfoRecord | null
}

/** Decoded STATUS characteristic (profile §1). Sticky bits clear when the bridge is read. */
export interface StatusBits {
  raw: number
  error: boolean
  dataReady: boolean
  txDone: boolean
  rxOverflow: boolean
  txOverflow: boolean
  uartError: boolean
}

/** Decoded LINE_STATUS characteristic. */
export interface LineStatusBits {
  raw: number
  ringIndicator: boolean
  clearToSend: boolean
  dataSetReady: boolean
  dataCarrierDetect: boolean
  targetPowered: boolean
  targetLinkUp: boolean
}

/** Decoded CTRL_LINES characteristic. */
export interface CtrlLineBits {
  raw: number
  dataTerminalReady: boolean
  requestToSend: boolean
  break: boolean
  power: boolean
}

/** A LINE_CODING record in Web Serial vocabulary. */
export interface LineCoding {
  baudRate: number
  dataBits: 5 | 6 | 7 | 8
  stopBits: 1 | 1.5 | 2
  parity: 'none' | 'odd' | 'even' | 'mark' | 'space'
  flowControl: 'none' | 'hardware'
}
