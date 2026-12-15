import { describe, expect, it } from 'vitest'
import { dapjsOf } from '../src/daplink'
import {
  DAPLINK_VENDOR_ID,
  daplinkBoardId,
  DaplinkError,
  fakeDaplink,
  FakeBoard,
  FirmwareDownloadError,
  FirmwareIntegrityError,
  flashHex,
  type HexFirmware,
  imageForDevice,
  requestDaplinkDevice,
  sha256Hex,
  type UsbDeviceLike,
} from '../src/index'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const V1 = text(':v1 hex\n')
const V2 = text(':v2 hex, a longer one\n')

const firmwareWith = async (): Promise<HexFirmware> => ({
  images: [
    { name: 'v1', url: 'fw/v1.hex', sha256: await sha256Hex(V1), usbBoardIds: ['9900', '9901'] },
    { name: 'v2', url: 'fw/v2.hex', sha256: await sha256Hex(V2), usbBoardIds: ['9903', '9904', '9905', '9906'] },
  ],
})
const files: Record<string, Uint8Array> = { 'fw/v1.hex': V1, 'fw/v2.hex': V2 }
const fetchImage = (url: string): Promise<Uint8Array> =>
  url in files ? Promise.resolve(files[url]) : Promise.reject(new Error('HTTP 404'))

describe('the dapjs library', () => {
  it('is loaded when none is given, and its own error is reported as the interface not answering', async () => {
    const { device } = fakeDaplink()
    const lines: string[] = []
    // the fake USB device has none of WebUSB's methods: the real dapjs fails at its first step, the connection
    const failure = await flashHex(device, await firmwareWith(), {
      fetchImage,
      onLog: (line) => lines.push(line),
    }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(DaplinkError)
    expect((failure as DaplinkError).stage).toBe('connect')
    expect((failure as DaplinkError).touched).toBe(false)
    expect(lines).toContain("Connecting to DAPLink, the board's USB interface...")
  })

  it('is found whether the loader gives its exports directly or under `default`', () => {
    const { dapjs } = fakeDaplink()
    // a bundler takes the package's ES module; Node's own import() of its UMD build gives only `default`
    expect(dapjsOf(dapjs)).toBe(dapjs)
    expect(dapjsOf({ default: dapjs })).toBe(dapjs)
  })
})

describe('the board behind a DAPLink interface', () => {
  it('is known by the first four characters of the serial number', async () => {
    const firmware = await firmwareWith()
    expect(daplinkBoardId({ serialNumber: '9906360200052833' })).toBe('9906')
    expect(daplinkBoardId({ serialNumber: null })).toBe('')
    expect(imageForDevice(firmware, { serialNumber: '9901000012345678' })?.name).toBe('v1')
    expect(imageForDevice(firmware, { serialNumber: '9906360200052833' })?.name).toBe('v2')
    expect(imageForDevice(firmware, { serialNumber: '0240000012345678' })).toBeNull()
  })
})

describe('requestDaplinkDevice', () => {
  const other: UsbDeviceLike = { vendorId: 0x303a, serialNumber: 'x' }
  const one: UsbDeviceLike = { vendorId: DAPLINK_VENDOR_ID, serialNumber: '9904aa' }
  const two: UsbDeviceLike = { vendorId: DAPLINK_VENDOR_ID, serialNumber: '9900bb' }

  it('takes the one interface the page may already use, without a list', async () => {
    let asked = 0
    const usb = {
      getDevices: () => Promise.resolve([other, one]),
      requestDevice: () => {
        asked += 1
        return Promise.resolve(two)
      },
    }
    expect(await requestDaplinkDevice(usb)).toBe(one)
    expect(asked).toBe(0)
  })

  it('shows the list when there is none, or more than one', async () => {
    const filters: unknown[] = []
    const usbWith = (allowed: UsbDeviceLike[]) => ({
      getDevices: () => Promise.resolve(allowed),
      requestDevice: (options: unknown) => {
        filters.push(options)
        return Promise.resolve(two)
      },
    })
    expect(await requestDaplinkDevice(usbWith([]))).toBe(two)
    expect(await requestDaplinkDevice(usbWith([one, two]))).toBe(two)
    expect(filters).toEqual(Array(2).fill({ filters: [{ vendorId: DAPLINK_VENDOR_ID }] }))
  })

  it('says so when nothing was chosen', async () => {
    const usb = {
      getDevices: () => Promise.resolve([]),
      requestDevice: () => Promise.reject(new Error('No device selected.')),
    }
    const error = await requestDaplinkDevice(usb).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(DaplinkError)
    expect((error as DaplinkError).stage).toBe('choose')
    expect((error as DaplinkError).touched).toBe(false)
    expect((error as DaplinkError).message).toBe("No board was chosen in the browser's list (No device selected.)")
  })
})

describe('flashHex', () => {
  it('writes the image for the board it finds and reports the progress', async () => {
    const firmware = await firmwareWith()
    const link = fakeDaplink({ serialNumber: '9900000012345678' })
    const lines: string[] = []
    const progress: [string, number, number][] = []
    const result = await flashHex(link.device, firmware, {
      dapjs: link.dapjs,
      fetchImage,
      onLog: (line) => lines.push(line),
      onProgress: (image, written, total) => progress.push([image, written, total]),
    })
    expect(result).toEqual({ image: 'v1', boardId: '9900', bytes: V1.length })
    expect(link.flashed).toEqual([V1])
    expect(lines).toEqual([
      'Downloading firmware image v1...',
      "Connecting to DAPLink, the board's USB interface...",
      'Finished writing; the board is restarting.',
    ])
    expect(progress).toEqual([
      ['v1', V1.length / 2, V1.length],
      ['v1', V1.length, V1.length],
    ])
  })

  it('a V2 gets the V2 image, and a fake board without MicroPython has it afterwards', async () => {
    const firmware = await firmwareWith()
    const board = new FakeBoard({ micropython: false, flat: true, machine: 'micro:bit with nRF52833' })
    const link = fakeDaplink({ onFlashed: () => board.installMicropython() })
    expect(board.micropython).toBe(false)
    await flashHex(link.device, firmware, { dapjs: link.dapjs, fetchImage })
    expect(link.flashed).toEqual([V2])
    expect(board.micropython).toBe(true)
  })

  it('refuses a board no image is for, before downloading anything', async () => {
    const firmware = await firmwareWith()
    const link = fakeDaplink({ serialNumber: '0240000012345678' })
    let fetched = 0
    const error = await flashHex(link.device, firmware, {
      dapjs: link.dapjs,
      fetchImage: (url) => {
        fetched += 1
        return fetchImage(url)
      },
    }).catch((e: unknown) => e)
    expect((error as DaplinkError).stage).toBe('board')
    expect((error as DaplinkError).message).toBe(
      'The board\'s USB interface reports the board id "0240", and there is no image for it ' +
        '(only for 9900, 9901, 9903, 9904, 9905, 9906)',
    )
    expect(fetched).toBe(0)
  })

  it('a .hex that cannot be downloaded, or is not the one named, leaves the board alone', async () => {
    const firmware = await firmwareWith()
    const link = fakeDaplink()
    const missing = await flashHex(link.device, firmware, {
      dapjs: link.dapjs,
      fetchImage: () => Promise.reject(new Error('HTTP 404')),
    }).catch((e: unknown) => e)
    expect(missing).toBeInstanceOf(FirmwareDownloadError)
    expect((missing as FirmwareDownloadError).reason).toBe('HTTP 404')
    const wrong = await flashHex(link.device, firmware, {
      dapjs: link.dapjs,
      fetchImage: () => Promise.resolve(text(':something else\n')),
    }).catch((e: unknown) => e)
    expect(wrong).toBeInstanceOf(FirmwareIntegrityError)
    expect(link.flashed).toEqual([])
  })

  it('an interface that does not answer: the board was not touched', async () => {
    const firmware = await firmwareWith()
    const link = fakeDaplink({ failAt: 'connect' })
    const error = await flashHex(link.device, firmware, { dapjs: link.dapjs, fetchImage }).catch((e: unknown) => e)
    expect((error as DaplinkError).stage).toBe('connect')
    expect((error as DaplinkError).touched).toBe(false)
    expect((error as DaplinkError).message).toBe(
      "The board's USB interface did not answer (Unable to claim interface)",
    )
  })

  it('a write that stops part-way says the board was touched', async () => {
    const firmware = await firmwareWith()
    const link = fakeDaplink({ failAt: 'write' })
    const lines: string[] = []
    const error = await flashHex(link.device, firmware, {
      dapjs: link.dapjs,
      fetchImage,
      onLog: (line) => lines.push(line),
    }).catch((e: unknown) => e)
    expect((error as DaplinkError).stage).toBe('write')
    expect((error as DaplinkError).touched).toBe(true)
    expect((error as DaplinkError).message).toBe('Writing v2 failed part-way (Flash error)')
    expect(lines).not.toContain('Finished writing; the board is restarting.')
  })
})
