/*
 * Installing a .hex on a board through its DAPLink interface chip over WebUSB (the BBC micro:bit).
 *
 * An nRF51 or nRF52 has no serial bootloader for esptool: the board's second chip, running DAPLink, takes a .hex
 * and programs the target with it. dapjs speaks DAPLink's flash commands over WebUSB; this module chooses the
 * .hex for the board on the port (a micro:bit V1 and a V2 take different files, told apart by the board id that
 * starts the interface's serial number), downloads and checks it like any other image, and reports the failures a
 * dialog can act on. DAPLink restarts the target itself when the write ends.
 */
import { fetchImage, FirmwareDownloadError, FirmwareIntegrityError, sha256Hex } from './flasher'

/** The USB vendor id of an Arm DAPLink interface (the micro:bit's is 0D28:0204). */
export const DAPLINK_VENDOR_ID = 0x0d28

/** One .hex and the boards it is for. */
export interface HexImage {
  name: string
  url: string
  size?: number
  /** SHA-256 of the file (lower-case hex): a download that does not match is refused. */
  sha256?: string
  /** The board ids (the first four characters of the interface's serial number) this .hex is for. */
  usbBoardIds: string[]
}

/** The part of a firmware descriptor this flasher reads. */
export interface HexFirmware {
  images: HexImage[]
}

/** What this module reads of a WebUSB `USBDevice`; dapjs gets the device whole. */
export interface UsbDeviceLike {
  vendorId?: number
  serialNumber?: string | null
  productName?: string | null
}

/** `navigator.usb`, as far as it is used here. */
export interface UsbLike {
  getDevices(): Promise<UsbDeviceLike[]>
  requestDevice(options: { filters: { vendorId: number }[] }): Promise<UsbDeviceLike>
}

/** dapjs's `DAPLink`, as far as it is used here. */
export interface DapLinkLike {
  on(event: string, listener: (progress: number) => void): unknown
  connect(): Promise<void>
  flash(data: ArrayBuffer): Promise<void>
  disconnect(): Promise<void>
}

/** The dapjs module, as far as it is used here. */
export interface DapjsLike {
  WebUSB: new (device: never) => unknown
  DAPLink: (new (transport: never) => DapLinkLike) & { EVENT_PROGRESS: string }
}

/**
 * Where an install through DAPLink stopped: `unavailable` the browser has no WebUSB; `choose` no board was chosen
 * in the browser's list; `board` no image is for this board; `connect` the interface did not answer; `write` the
 * write failed part-way.
 */
export type DaplinkStage = 'unavailable' | 'choose' | 'board' | 'connect' | 'write'

/** An install through DAPLink failed for a reason of the USB side (not the download, not the file). */
export class DaplinkError extends Error {
  readonly stage: DaplinkStage
  /** Whether the board's flash may hold part of the image: true once the write has begun. */
  readonly touched: boolean
  constructor(stage: DaplinkStage, message: string) {
    super(message)
    this.name = 'DaplinkError'
    this.stage = stage
    this.touched = stage === 'write'
  }
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * The board id a DAPLink interface reports: the first four characters of its USB serial number.
 * @param device The interface's USB device.
 * @returns The id in lower case (`9904`), or `` when the device has no serial number.
 */
export function daplinkBoardId(device: UsbDeviceLike): string {
  return String(device.serialNumber ?? '')
    .slice(0, 4)
    .toLowerCase()
}

/**
 * The .hex for the board behind a DAPLink interface.
 * @param firmware The descriptor's images.
 * @param device The interface's USB device.
 * @returns The image whose `usbBoardIds` has the device's board id, or null.
 */
export function imageForDevice(firmware: HexFirmware, device: UsbDeviceLike): HexImage | null {
  const id = daplinkBoardId(device)
  return firmware.images.find((image) => image.usbBoardIds.some((boardId) => boardId.toLowerCase() === id)) ?? null
}

/**
 * The DAPLink interface to install through: the one this page may already use when there is exactly one, else the
 * one the person picks in the browser's list (which needs the click that started this to be recent).
 * @param usb `navigator.usb`; omitted, the browser's.
 * @returns The interface's USB device.
 * @throws {DaplinkError} `unavailable` without WebUSB, `choose` when nothing was picked.
 */
export async function requestDaplinkDevice(usb?: UsbLike): Promise<UsbDeviceLike> {
  const api = usb ?? (globalThis.navigator as { usb?: UsbLike } | undefined)?.usb
  if (!api) {
    throw new DaplinkError('unavailable', "This browser cannot reach the board's USB interface (it has no WebUSB)")
  }
  const allowed = (await api.getDevices()).filter((device) => device.vendorId === DAPLINK_VENDOR_ID)
  if (allowed.length === 1) return allowed[0]
  try {
    return await api.requestDevice({ filters: [{ vendorId: DAPLINK_VENDOR_ID }] })
  } catch (error) {
    throw new DaplinkError('choose', `No board was chosen in the browser's list (${reasonOf(error)})`)
  }
}

/**
 * The dapjs library out of what `import('dapjs')` gave: a bundler loads the package's ES module, whose exports
 * are the library; Node loads its UMD build, and gives the library as `default`.
 * @param loaded The loaded module.
 * @returns The library.
 */
export function dapjsOf(loaded: unknown): DapjsLike {
  const module = loaded as { DAPLink?: unknown; default: DapjsLike }
  return module.DAPLink ? (loaded as DapjsLike) : module.default
}

export interface FlashHexOptions {
  /** Progress of the write. */
  onProgress?: (image: string, written: number, total: number) => void
  /** Human-readable progress lines. */
  onLog?: (line: string) => void
  /** dapjs module; default: `import('dapjs')`. */
  dapjs?: DapjsLike
  /** Image fetcher; default: `fetch()`. */
  fetchImage?: (url: string) => Promise<Uint8Array>
}

export interface FlashHexResult {
  /** The name of the image that was written. */
  image: string
  boardId: string
  bytes: number
}

/**
 * Install the .hex a firmware descriptor has for the board behind a DAPLink interface.
 * @param device The interface's USB device (`requestDaplinkDevice`).
 * @param firmware The descriptor's images.
 * @param options Callbacks, the fetcher, dapjs injection.
 * @returns Which image was written. The board restarts by itself.
 * @throws {DaplinkError} `board`, `connect` or `write`.
 * @throws {FirmwareDownloadError} when the .hex cannot be fetched: the board was not touched.
 * @throws {FirmwareIntegrityError} when the .hex is not the one the descriptor names: the board was not touched.
 */
export async function flashHex(
  device: UsbDeviceLike,
  firmware: HexFirmware,
  options: FlashHexOptions = {},
): Promise<FlashHexResult> {
  const log = options.onLog ?? (() => undefined)
  const boardId = daplinkBoardId(device)
  const image = imageForDevice(firmware, device)
  if (!image) {
    const known = firmware.images.flatMap((entry) => entry.usbBoardIds).join(', ')
    throw new DaplinkError(
      'board',
      `The board's USB interface reports the board id "${boardId}", and there is no image for it (only for ${known})`,
    )
  }

  // Download and check the image before the board is touched: a missing or wrong file leaves it running.
  log(`Downloading firmware image ${image.name}...`)
  const data = await (options.fetchImage ?? fetchImage)(image.url).catch((error: unknown) => {
    throw new FirmwareDownloadError(image.url, error)
  })
  if (image.sha256) {
    const actual = await sha256Hex(data)
    if (actual !== image.sha256.toLowerCase()) throw new FirmwareIntegrityError(image.url, image.sha256, actual)
  }

  const dapjs = options.dapjs ?? dapjsOf(await import('dapjs'))
  log("Connecting to DAPLink, the board's USB interface...")
  const target = new dapjs.DAPLink(new dapjs.WebUSB(device as never) as never)
  target.on(dapjs.DAPLink.EVENT_PROGRESS, (progress) => {
    options.onProgress?.(image.name, Math.round(progress * data.length), data.length)
  })
  try {
    await target.connect()
  } catch (error) {
    throw new DaplinkError('connect', `The board's USB interface did not answer (${reasonOf(error)})`)
  }
  try {
    await target.flash(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer)
  } catch (error) {
    throw new DaplinkError('write', `Writing ${image.name} failed part-way (${reasonOf(error)})`)
  } finally {
    await target.disconnect().catch(() => undefined)
  }
  log('Finished writing; the board is restarting.')
  return { image: image.name, boardId, bytes: data.length }
}

export interface FakeDaplinkOptions {
  /** The interface's serial number; the first four characters are the board id. Default a micro:bit V2's. */
  serialNumber?: string
  /** Fail at this step, as an interface that does not answer or a write that stops does. */
  failAt?: 'connect' | 'write'
  /** The progress reported during the write, before its end (0..1 each). Default one report, at half. */
  progress?: number[]
  /** Called when a write has ended, with the bytes: the place to make a fake board run what was installed. */
  onFlashed?: (data: Uint8Array) => void
}

/** A DAPLink interface in memory, for tests: a USB device, a `navigator.usb` that offers it and a dapjs to match. */
export interface FakeDaplink {
  device: UsbDeviceLike
  usb: UsbLike
  dapjs: DapjsLike
  /** Every image written, in order. */
  flashed: Uint8Array[]
  /** How often `requestDevice` showed its list. */
  choosers: number
}

/**
 * A DAPLink interface in memory.
 * @param options The board id it reports, a step to fail at, what a finished write does.
 * @returns The fake device with the `usb` and `dapjs` that go with it.
 */
export function fakeDaplink(options: FakeDaplinkOptions = {}): FakeDaplink {
  const device: UsbDeviceLike = {
    vendorId: DAPLINK_VENDOR_ID,
    serialNumber: options.serialNumber ?? '9904360259082e6e0000000000000000',
    productName: 'BBC micro:bit CMSIS-DAP',
  }
  const fake: FakeDaplink = {
    device,
    flashed: [],
    choosers: 0,
    usb: {
      getDevices: () => Promise.resolve([]),
      requestDevice: () => {
        fake.choosers += 1
        return Promise.resolve(device)
      },
    },
    dapjs: undefined as unknown as DapjsLike,
  }
  class Transport {
    readonly usbDevice: UsbDeviceLike
    constructor(usbDevice: UsbDeviceLike) {
      this.usbDevice = usbDevice
    }
  }
  class Link implements DapLinkLike {
    static EVENT_PROGRESS = 'progress'
    private listener: (progress: number) => void = () => undefined
    on(_event: string, listener: (progress: number) => void): void {
      this.listener = listener
    }
    connect(): Promise<void> {
      return options.failAt === 'connect' ? Promise.reject(new Error('Unable to claim interface')) : Promise.resolve()
    }
    flash(data: ArrayBuffer): Promise<void> {
      for (const progress of options.progress ?? [0.5]) this.listener(progress)
      if (options.failAt === 'write') return Promise.reject(new Error('Flash error'))
      const bytes = new Uint8Array(data)
      fake.flashed.push(bytes)
      this.listener(1)
      options.onFlashed?.(bytes)
      return Promise.resolve()
    }
    disconnect(): Promise<void> {
      return Promise.resolve()
    }
  }
  fake.dapjs = { WebUSB: Transport, DAPLink: Link }
  return fake
}
