import { describe, expect, test } from 'vitest'
import {
  decodeCredits,
  decodeCtrlLines,
  decodeInfo,
  decodeLineCoding,
  decodeLineStatus,
  decodeStatus,
  encodeCredits,
  encodeInfo,
  encodeLineCoding,
  lineCodingFromSerialOptions,
  mergeCtrlLines,
} from '../src/index'
import { CTRL_LINES, FEATURE, LINE_STATUS, STATUS } from '../src/profile'

describe('codec', () => {
  test('LINE_CODING round trip matches the USB CDC layout', () => {
    const bytes = encodeLineCoding({
      baudRate: 921600,
      dataBits: 8,
      stopBits: 2,
      parity: 'even',
      flowControl: 'hardware',
    })
    expect(Array.from(bytes)).toEqual([0x00, 0x10, 0x0e, 0x00, 2, 2, 8, 1])
    expect(decodeLineCoding(bytes)).toEqual({
      baudRate: 921600,
      dataBits: 8,
      stopBits: 2,
      parity: 'even',
      flowControl: 'hardware',
    })
    // The 7-byte form (no flow byte) decodes as "no flow control".
    expect(decodeLineCoding(bytes.subarray(0, 7)).flowControl).toBe('none')
  })

  test('serial options are validated like the Google polyfill', () => {
    expect(lineCodingFromSerialOptions({ baudRate: 115200 })).toEqual({
      baudRate: 115200,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      flowControl: 'none',
    })
    expect(() => lineCodingFromSerialOptions({} as SerialOptions)).toThrow(TypeError)
    expect(() => lineCodingFromSerialOptions({ baudRate: 115200.5 })).toThrow(TypeError)
    expect(() => lineCodingFromSerialOptions({ baudRate: 4_000_000 })).toThrow(RangeError)
    expect(() => lineCodingFromSerialOptions({ baudRate: 9600, dataBits: 5 as unknown as 8 })).toThrow(RangeError)
    expect(() => lineCodingFromSerialOptions({ baudRate: 9600, stopBits: 3 as unknown as 2 })).toThrow(RangeError)
    expect(() => lineCodingFromSerialOptions({ baudRate: 9600, parity: 'mark' as ParityType })).toThrow(RangeError)
    expect(() => lineCodingFromSerialOptions({ baudRate: 9600, flowControl: 'software' as FlowControlType })).toThrow(
      RangeError,
    )
  })

  test('INFO decodes every field', () => {
    const info = decodeInfo(
      encodeInfo({
        mode: 'direct',
        maxPayload: 244,
        features: FEATURE.CREDITS | FEATURE.LINE_CODING | FEATURE.BOOTLOADER_CMD,
        rxBuffer: 4096,
        txBuffer: 2048,
        firmware: { major: 1, minor: 2, patch: 3 },
        boardId: 16,
      }),
    )
    expect(info.protocolVersion).toBe(1)
    expect(info.mode).toBe('direct')
    expect(info.maxPayload).toBe(244)
    expect(info.featureFlags).toMatchObject({ credits: true, lineCoding: true, bootloaderCmd: true, hasEn: false })
    expect(info.rxBuffer).toBe(4096)
    expect(info.txBuffer).toBe(2048)
    expect(info.firmwareVersion).toBe('1.2.3')
    expect(info.boardId).toBe(16)
    expect(info.boardName).toContain('minitv')
    expect(() => decodeInfo(new Uint8Array(15))).toThrow(RangeError)
  })

  test('credits and bit fields', () => {
    expect(Array.from(encodeCredits(16384))).toEqual([0x00, 0x40])
    expect(decodeCredits(encodeCredits(513))).toBe(513)
    expect(() => encodeCredits(70000)).toThrow(RangeError)

    let bits = mergeCtrlLines(0, { requestToSend: true })
    expect(bits).toBe(CTRL_LINES.RTS)
    bits = mergeCtrlLines(bits, { dataTerminalReady: true, requestToSend: false })
    expect(bits).toBe(CTRL_LINES.DTR)
    bits = mergeCtrlLines(bits | CTRL_LINES.POWER, { break: true })
    expect(decodeCtrlLines(bits)).toEqual({
      raw: 0x0d,
      dataTerminalReady: true,
      requestToSend: false,
      break: true,
      power: true,
    })

    expect(decodeLineStatus(LINE_STATUS.CTS | LINE_STATUS.TARGET_LINK_UP)).toMatchObject({
      clearToSend: true,
      targetLinkUp: true,
      dataSetReady: false,
    })
    expect(decodeStatus(STATUS.RX_OVERFLOW | STATUS.TX_DONE)).toMatchObject({
      rxOverflow: true,
      txDone: true,
      error: false,
    })
  })
})
