/*
 * Encoders and decoders for the profile's characteristic layouts (profile §1, §3, §4, §5).
 * Everything here is pure and shared by the port, the tests and the mock bridge.
 */
import {
  BAUD_RANGE,
  CTRL_LINES,
  FEATURE,
  FLOW_CONTROL_CODE,
  INFO_LENGTH,
  INFO_OFFSET,
  LINE_CODING_LENGTH,
  LINE_CODING_MAX_LENGTH,
  LINE_CODING_OFFSET,
  LINE_STATUS,
  MODE,
  PARITY_CODE,
  STATUS,
  STOP_BITS_CODE,
} from './profile'
import type { CtrlLineBits, FeatureFlags, InfoRecord, LineCoding, LineStatusBits, StatusBits } from './types'

const BOARD_NAMES: Record<number, string> = {
  0: 'unknown',
  1: 'freenove-esp32s3-wroom-lite bridge',
  2: 'spotpear kit dongle',
  16: 'spotpear-c3-minitv-144 (direct)',
  17: 'spotpear-s3-box-128 (direct)',
}

const STOP_BITS_BY_CODE: Partial<Record<number, LineCoding['stopBits']>> = { 0: 1, 1: 1.5, 2: 2 }
const PARITY_BY_CODE: Partial<Record<number, LineCoding['parity']>> = {
  0: 'none',
  1: 'odd',
  2: 'even',
  3: 'mark',
  4: 'space',
}

/**
 * Accept a `DataView`, `ArrayBuffer` or typed array and return a `Uint8Array` view of it.
 * @param value A `DataView`, `ArrayBuffer`, `SharedArrayBuffer` or typed array.
 * @returns A `Uint8Array` over the same bytes (no copy when `value` already is one).
 */
export function toBytes(value: ArrayBufferView | ArrayBufferLike): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  return new Uint8Array(value)
}

function show(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value)
    case 'number':
    case 'boolean':
    case 'bigint':
      return String(value)
    case 'undefined':
      return 'undefined'
    default:
      return value === null ? 'null' : typeof value
  }
}

/**
 * Web Serial `SerialOptions` -> validated line coding (defaults 8N1, no flow control).
 * @param options The Web Serial open options; `baudRate` is required.
 * @returns The line coding to write, with the defaults filled in.
 */
export function lineCodingFromSerialOptions(options: SerialOptions): LineCoding {
  // Callers from plain JavaScript can pass anything, so validate the values rather than trust the types.
  const raw: { [K in keyof SerialOptions]?: unknown } = options
  const { baudRate, dataBits, stopBits, parity, flowControl } = raw
  if (typeof baudRate !== 'number' || !Number.isInteger(baudRate) || baudRate <= 0) {
    throw new TypeError(`Requested baud rate must be a positive integer, got ${String(baudRate)}`)
  }
  if (baudRate < BAUD_RANGE[0] || baudRate > BAUD_RANGE[1]) {
    throw new RangeError(`invalid Baud Rate ${baudRate} (bridge accepts ${BAUD_RANGE[0]}..${BAUD_RANGE[1]})`)
  }
  if (dataBits !== undefined && dataBits !== 7 && dataBits !== 8) {
    throw new RangeError(`invalid dataBits ${show(dataBits)}`)
  }
  if (stopBits !== undefined && stopBits !== 1 && stopBits !== 2) {
    throw new RangeError(`invalid stopBits ${show(stopBits)}`)
  }
  if (parity !== undefined && parity !== 'none' && parity !== 'even' && parity !== 'odd') {
    throw new RangeError(`invalid parity ${show(parity)}`)
  }
  if (flowControl !== undefined && flowControl !== 'none' && flowControl !== 'hardware') {
    throw new RangeError(`invalid flowControl ${show(flowControl)}`)
  }
  return {
    baudRate,
    dataBits: dataBits ?? 8,
    stopBits: stopBits ?? 1,
    parity: parity ?? 'none',
    flowControl: flowControl ?? 'none',
  }
}

/**
 * LINE_CODING record (8 bytes, the optional flow byte included) — profile §3.
 * @param coding The line coding to encode.
 * @returns The 8-byte LINE_CODING value.
 */
export function encodeLineCoding(coding: LineCoding): Uint8Array {
  const out = new Uint8Array(LINE_CODING_MAX_LENGTH)
  const view = new DataView(out.buffer)
  view.setUint32(LINE_CODING_OFFSET.baud, coding.baudRate, true)
  out[LINE_CODING_OFFSET.stop_bits] = STOP_BITS_CODE[coding.stopBits]
  out[LINE_CODING_OFFSET.parity] = PARITY_CODE[coding.parity]
  out[LINE_CODING_OFFSET.data_bits] = coding.dataBits
  out[LINE_CODING_OFFSET.flow_control] = FLOW_CONTROL_CODE[coding.flowControl]
  return out
}

export function decodeLineCoding(value: ArrayBufferView | ArrayBufferLike): LineCoding {
  const bytes = toBytes(value)
  if (bytes.byteLength < LINE_CODING_LENGTH) {
    throw new RangeError(`LINE_CODING needs ${LINE_CODING_LENGTH} bytes, got ${bytes.byteLength}`)
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const stopBits = STOP_BITS_BY_CODE[bytes[LINE_CODING_OFFSET.stop_bits]]
  const parity = PARITY_BY_CODE[bytes[LINE_CODING_OFFSET.parity]]
  const dataBits = bytes[LINE_CODING_OFFSET.data_bits]
  if (stopBits === undefined) throw new RangeError(`bad stop bits code ${bytes[LINE_CODING_OFFSET.stop_bits]}`)
  if (parity === undefined) throw new RangeError(`bad parity code ${bytes[LINE_CODING_OFFSET.parity]}`)
  if (dataBits < 5 || dataBits > 8) throw new RangeError(`bad data bits ${dataBits}`)
  const flow = bytes.byteLength > LINE_CODING_OFFSET.flow_control ? bytes[LINE_CODING_OFFSET.flow_control] : 0
  return {
    baudRate: view.getUint32(LINE_CODING_OFFSET.baud, true),
    stopBits,
    parity,
    dataBits: dataBits as LineCoding['dataBits'],
    flowControl: flow === FLOW_CONTROL_CODE.hardware ? 'hardware' : 'none',
  }
}

export function decodeFeatures(features: number): FeatureFlags {
  return {
    hasEn: (features & FEATURE.HAS_EN) !== 0,
    hasBoot: (features & FEATURE.HAS_BOOT) !== 0,
    hasPower: (features & FEATURE.HAS_POWER) !== 0,
    hasBreak: (features & FEATURE.HAS_BREAK) !== 0,
    credits: (features & FEATURE.CREDITS) !== 0,
    lineCoding: (features & FEATURE.LINE_CODING) !== 0,
    hwFlow: (features & FEATURE.HW_FLOW) !== 0,
    nusCompat: (features & FEATURE.NUS_COMPAT) !== 0,
    bootloaderCmd: (features & FEATURE.BOOTLOADER_CMD) !== 0,
    usbCdc: (features & FEATURE.USB_CDC) !== 0,
  }
}

/**
 * INFO characteristic (16 bytes, little-endian) — profile §4.
 * @param value The 16-byte INFO value as read from the characteristic.
 * @returns The decoded record.
 */
export function decodeInfo(value: ArrayBufferView | ArrayBufferLike): InfoRecord {
  const bytes = toBytes(value)
  if (bytes.byteLength < INFO_LENGTH) {
    throw new RangeError(`INFO needs ${INFO_LENGTH} bytes, got ${bytes.byteLength}`)
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const features = view.getUint16(INFO_OFFSET.features, true)
  const firmware = {
    major: bytes[INFO_OFFSET.fw_major],
    minor: bytes[INFO_OFFSET.fw_minor],
    patch: bytes[INFO_OFFSET.fw_patch],
  }
  const boardId = bytes[INFO_OFFSET.board_id]
  return {
    protocolVersion: bytes[INFO_OFFSET.protocol_version],
    mode: bytes[INFO_OFFSET.mode] === MODE.DIRECT ? 'direct' : 'bridge',
    maxPayload: view.getUint16(INFO_OFFSET.max_payload, true),
    features,
    featureFlags: decodeFeatures(features),
    rxBuffer: view.getUint16(INFO_OFFSET.rx_buffer, true),
    txBuffer: view.getUint16(INFO_OFFSET.tx_buffer, true),
    firmware,
    firmwareVersion: `${firmware.major}.${firmware.minor}.${firmware.patch}`,
    boardId,
    boardName: BOARD_NAMES[boardId] ?? `unknown (${boardId})`,
  }
}

export interface InfoFields {
  protocolVersion?: number
  mode?: 'bridge' | 'direct'
  maxPayload: number
  features: number
  rxBuffer?: number
  txBuffer?: number
  firmware?: { major: number; minor: number; patch: number }
  boardId?: number
}

/**
 * Build an INFO record; used by the mock bridge and by tests.
 * @param fields The field values; omitted ones take the profile defaults.
 * @returns The 16-byte INFO value.
 */
export function encodeInfo(fields: InfoFields): Uint8Array {
  const out = new Uint8Array(INFO_LENGTH)
  const view = new DataView(out.buffer)
  out[INFO_OFFSET.protocol_version] = fields.protocolVersion ?? 1
  out[INFO_OFFSET.mode] = fields.mode === 'direct' ? MODE.DIRECT : MODE.BRIDGE
  view.setUint16(INFO_OFFSET.max_payload, fields.maxPayload, true)
  view.setUint16(INFO_OFFSET.features, fields.features, true)
  view.setUint16(INFO_OFFSET.rx_buffer, fields.rxBuffer ?? 16384, true)
  view.setUint16(INFO_OFFSET.tx_buffer, fields.txBuffer ?? 16384, true)
  const fw = fields.firmware ?? { major: 0, minor: 0, patch: 0 }
  out[INFO_OFFSET.fw_major] = fw.major
  out[INFO_OFFSET.fw_minor] = fw.minor
  out[INFO_OFFSET.fw_patch] = fw.patch
  out[INFO_OFFSET.board_id] = fields.boardId ?? 0
  view.setUint16(INFO_OFFSET.reserved, 0, true)
  return out
}

/**
 * CREDITS characteristic: u16 LE byte grant — profile §5.
 * @param grant Byte count to grant, 0..65535 (0 resets the bridge->host counter).
 * @returns The 2-byte CREDITS value.
 */
export function encodeCredits(grant: number): Uint8Array {
  if (!Number.isInteger(grant) || grant < 0 || grant > 0xffff) {
    throw new RangeError(`credit grant out of range: ${grant}`)
  }
  const out = new Uint8Array(2)
  new DataView(out.buffer).setUint16(0, grant, true)
  return out
}

export function decodeCredits(value: ArrayBufferView | ArrayBufferLike): number {
  const bytes = toBytes(value)
  if (bytes.byteLength < 2) throw new RangeError(`CREDITS needs 2 bytes, got ${bytes.byteLength}`)
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(0, true)
}

/**
 * CTRL_LINES bit mask from the Web Serial output signals (undefined = leave as is).
 * @param current The current CTRL_LINES bits.
 * @param signals The Web Serial output signals to apply.
 * @returns The new CTRL_LINES bits.
 */
export function mergeCtrlLines(current: number, signals: SerialOutputSignals): number {
  let bits = current
  const set = (mask: number, on: boolean | undefined) => {
    if (on === undefined) return
    bits = on ? bits | mask : bits & ~mask
  }
  set(CTRL_LINES.DTR, signals.dataTerminalReady)
  set(CTRL_LINES.RTS, signals.requestToSend)
  set(CTRL_LINES.BREAK, signals.break)
  return bits & 0xff
}

export function encodeCtrlLines(bits: number): Uint8Array {
  return new Uint8Array([bits & 0xff])
}

export function decodeCtrlLines(value: ArrayBufferView | ArrayBufferLike | number): CtrlLineBits {
  const raw = typeof value === 'number' ? value : toBytes(value)[0]
  return {
    raw,
    dataTerminalReady: (raw & CTRL_LINES.DTR) !== 0,
    requestToSend: (raw & CTRL_LINES.RTS) !== 0,
    break: (raw & CTRL_LINES.BREAK) !== 0,
    power: (raw & CTRL_LINES.POWER) !== 0,
  }
}

export function decodeLineStatus(value: ArrayBufferView | ArrayBufferLike | number): LineStatusBits {
  const raw = typeof value === 'number' ? value : toBytes(value)[0]
  return {
    raw,
    ringIndicator: (raw & LINE_STATUS.RI) !== 0,
    clearToSend: (raw & LINE_STATUS.CTS) !== 0,
    dataSetReady: (raw & LINE_STATUS.DSR) !== 0,
    dataCarrierDetect: (raw & LINE_STATUS.DCD) !== 0,
    targetPowered: (raw & LINE_STATUS.TARGET_POWERED) !== 0,
    targetLinkUp: (raw & LINE_STATUS.TARGET_LINK_UP) !== 0,
  }
}

/**
 * LINE_STATUS -> Web Serial `SerialInputSignals`.
 * @param status Decoded LINE_STATUS.
 * @returns The four RS-232 inputs Web Serial exposes.
 */
export function inputSignalsFromLineStatus(status: LineStatusBits): SerialInputSignals {
  return {
    clearToSend: status.clearToSend,
    dataCarrierDetect: status.dataCarrierDetect,
    dataSetReady: status.dataSetReady,
    ringIndicator: status.ringIndicator,
  }
}

export function decodeStatus(value: ArrayBufferView | ArrayBufferLike | number): StatusBits {
  const raw = typeof value === 'number' ? value : toBytes(value)[0]
  return {
    raw,
    error: (raw & STATUS.ERROR) !== 0,
    dataReady: (raw & STATUS.DATA_READY) !== 0,
    txDone: (raw & STATUS.TX_DONE) !== 0,
    rxOverflow: (raw & STATUS.RX_OVERFLOW) !== 0,
    txOverflow: (raw & STATUS.TX_OVERFLOW) !== 0,
    uartError: (raw & STATUS.UART_ERROR) !== 0,
  }
}
