import { Transport } from 'esptool-js'
import { describe, expect, test } from 'vitest'
import { bytesOf, concat, createRig, getReader, getWriter, settle, textOf } from './helpers'
import { FakeMicroPythonTarget } from './mock-gatt'

describe('esptool-js Transport over the port', () => {
  test('connect, reset signals, write, rawRead, disconnect and a baud change reuse the link', async () => {
    const { bridge, port } = await createRig()
    const transport = new Transport(port, false)
    await transport.connect(115200)
    await settle()
    expect(bridge.decodedLineCoding.baudRate).toBe(115200)
    expect(bridge.ctrlLinesWrites).toEqual([0])

    // esptool's ClassicReset: DTR=0 RTS=1, DTR=1 RTS=0, DTR=0 (setRTS also re-sends the DTR state).
    const before = bridge.pinLog.length
    await transport.setDTR(false)
    await transport.setRTS(true)
    await transport.setDTR(true)
    await transport.setRTS(false)
    await transport.setDTR(false)
    const pins = bridge.pinLog.slice(before).map((p) => `${p.en}/${p.boot}`)
    expect(pins).toContain('low/released')
    expect(pins).toContain('released/low')
    expect(pins[pins.length - 1]).toBe('released/released')
    expect(pins.indexOf('low/released')).toBeLessThan(pins.lastIndexOf('released/low'))

    const payload = bytesOf('\x00\x08\x24\x00\x00\x00\x00\x00\x07\x07\x12\x20' + '\x55'.repeat(32))
    const framed = transport.slipWriter(payload)
    await transport.write(payload)
    const chunks: Uint8Array[] = []
    let got = 0
    await transport.rawRead(
      (chunk) => {
        chunks.push(chunk)
        got += chunk.length
      },
      () => got >= framed.length,
    )
    expect(concat(chunks)).toEqual(framed)
    expect(port.readable?.locked).toBe(false)

    await transport.disconnect()
    expect(port.state).toBe('closed')
    const connects = bridge.connectCount
    const ctrlWrites = bridge.ctrlLinesWrites.length
    const codings = bridge.lineCodingWrites.length

    await transport.connect(921600)
    expect(bridge.connectCount).toBe(connects)
    expect(bridge.ctrlLinesWrites).toHaveLength(ctrlWrites)
    expect(bridge.lineCodingWrites).toHaveLength(codings + 1)
    expect(bridge.decodedLineCoding.baudRate).toBe(921600)
    await transport.disconnect()
  })

  test('the bootloader_cmd sequence reaches a MicroPython target through the port', async () => {
    const target = new FakeMicroPythonTarget()
    const { port } = await createRig({ target })
    await port.open({ baudRate: 115200 })
    const reader = getReader(port)
    const writer = getWriter(port)
    let seen = ''
    const drain = (async () => {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        seen += textOf(value)
      }
    })()

    await writer.write(bytesOf('\x03import os ; print(os.uname().machine)\n\r\n'))
    await settle(3)
    expect(seen).toContain('SpotPear C3 MiniTV with ESP32-C3 (version 1.0.0)\r\n')

    await writer.write(bytesOf('\r\x03\x03'))
    await writer.write(bytesOf('\r\x01'))
    await writer.write(bytesOf('import machine\r\nmachine.bootloader()\r\n\x04'))
    await settle(3)
    expect(target.inBootloader).toBe(true)
    expect(seen.endsWith('OK')).toBe(true)

    writer.releaseLock()
    await reader.cancel()
    await drain
    reader.releaseLock()
    await port.close()
  })
})
