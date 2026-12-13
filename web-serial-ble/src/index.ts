/*
 * @spotpear/web-serial-ble
 *
 * The Web Serial `Serial` / `SerialPort` surface over Web Bluetooth, speaking the SpotPear BLE Serial profile v1
 * (ble-bridge/docs/ble-serial-profile-v1.md) with a Nordic UART Service fallback.
 *
 *   import { serial, isSupported } from '@spotpear/web-serial-ble'
 *   const port = await serial.requestPort()
 *   await port.open({ baudRate: 115200 })
 */
export { Serial, createSerial, isSupported, serial } from './serial'
export { SerialPort, DEFAULT_OPTIONS, resolveOptions, type ResolvedSerialBleOptions } from './port'
export { SerialEventTarget, SerialPortEvent } from './events'
export {
  decodeCredits,
  decodeCtrlLines,
  decodeFeatures,
  decodeInfo,
  decodeLineCoding,
  decodeLineStatus,
  decodeStatus,
  encodeCredits,
  encodeCtrlLines,
  encodeInfo,
  encodeLineCoding,
  inputSignalsFromLineStatus,
  lineCodingFromSerialOptions,
  mergeCtrlLines,
  toBytes,
  type InfoFields,
} from './codec'
export * from './profile'
export type {
  BridgeInfo,
  BridgeMode,
  CtrlLineBits,
  FeatureFlags,
  InfoRecord,
  LineCoding,
  LineStatusBits,
  SerialBleOptions,
  SerialBleRequestOptions,
  StatusBits,
  WebSerial,
  WebSerialPort,
} from './types'
