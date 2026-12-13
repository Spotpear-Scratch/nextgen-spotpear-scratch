/*
 * Firmware flashing with esptool-js 0.6, driven by a manifest of images fetched at flash time.
 *
 * How the target gets into the ROM bootloader and back out follows profile §8: a USB port or a bridge with
 * EN and BOOT wired uses the classic DTR/RTS sequence and a hard reset afterwards; a bridge without those
 * lines asks the running MicroPython for `machine.bootloader()` through the raw REPL and reboots via the
 * flasher stub (`FLASH_END` with reboot) at the end, with manual recovery (BOOT + RESET) as the fallback.
 */
import SparkMD5 from 'spark-md5'
import { type Clock, realClock, sleep } from './clock'
import type { SerialSession } from './session'
import { POST_RESET_QUIET_MS } from './transport'

export interface FlashImage {
  name: string
  addr: number
  url: string
  /** Size in bytes, when the manifest records it. */
  size?: number
  /** SHA-256 of the image (lower-case hex): a download that does not match is refused. */
  sha256?: string
}

/** The flasher's manifest. */
export interface FlashManifest {
  version?: string
  chip?: string
  flashSize?: string
  flashMode?: string
  flashFreq?: string
  images: FlashImage[]
}

/** The descriptor shape the VM devices carry today (`FIRMWARE` in devices/spotpear/spotpear.js). */
export interface LegacyFirmwareDescriptor {
  bootloader?: { addr: number; url: string; size?: number; sha256?: string }
  partitionTable?: { addr: number; url: string; size?: number; sha256?: string }
  app?: { addr: number; url: string; size?: number; sha256?: string }
  flashSize?: string
  flashMode?: string
  flashFreq?: string
  version?: string
}

export type FirmwareDescriptor = FlashManifest | LegacyFirmwareDescriptor

/**
 * Accept either manifest shape.
 * @param descriptor A manifest with `images`, or the legacy `{bootloader, partitionTable, app}` descriptor.
 * @returns A manifest with `images`.
 */
export function normalizeManifest(descriptor: FirmwareDescriptor): FlashManifest {
  if ('images' in descriptor && Array.isArray(descriptor.images)) {
    return { ...descriptor, images: descriptor.images.map((image) => ({ ...image })) }
  }
  const legacy = descriptor as LegacyFirmwareDescriptor
  const images: FlashImage[] = []
  for (const name of ['bootloader', 'partitionTable', 'app'] as const) {
    const image = legacy[name]
    if (image) images.push({ ...image, name })
  }
  return {
    version: legacy.version,
    flashSize: legacy.flashSize,
    flashMode: legacy.flashMode,
    flashFreq: legacy.flashFreq,
    images,
  }
}

export interface FlashStrategy {
  /** esptool-js `main()` mode. */
  connectMode: 'default_reset' | 'no_reset'
  /** `hard_reset` pulses EN through RTS; `stub_reboot` is FLASH_END with reboot from the flasher stub. */
  after: 'hard_reset' | 'stub_reboot'
  /** Ask MicroPython for `machine.bootloader()` before connecting. */
  bootloaderCmd: boolean
}

/** The subset of `BridgeInfo` (from `@spotpear/web-serial-ble`) the strategy looks at; a bare INFO record works too. */
export interface BridgeInfoLike {
  mode?: string
  info?: { features?: number; featureFlags?: { hasEn?: boolean; hasBoot?: boolean } } | null
  features?: number
  featureFlags?: { hasEn?: boolean; hasBoot?: boolean }
}

/**
 * Pick how to get the target into the ROM bootloader and back out of it.
 * @param bridgeInfo `port.getBridgeInfo()` from the BLE polyfill, or null for a USB-attached port.
 * @returns Connect mode, reset method and whether to ask for `machine.bootloader()`.
 */
export function chooseFlashStrategy(bridgeInfo: BridgeInfoLike | null | undefined): FlashStrategy {
  if (!bridgeInfo) {
    return { connectMode: 'default_reset', after: 'hard_reset', bootloaderCmd: false }
  }
  const info = bridgeInfo.info ?? bridgeInfo
  const flags = info.featureFlags ?? {}
  const mask = typeof info.features === 'number' ? info.features : 0
  const hasEn = (flags.hasEn ?? false) || (mask & (1 << 0)) !== 0
  const hasBoot = (flags.hasBoot ?? false) || (mask & (1 << 1)) !== 0
  if (bridgeInfo.mode === 'v1' && hasEn && hasBoot) {
    return { connectMode: 'default_reset', after: 'hard_reset', bootloaderCmd: false }
  }
  return { connectMode: 'no_reset', after: 'stub_reboot', bootloaderCmd: true }
}

/** The bytes of the profile §8 `bootloader_cmd` sequence, in order, with the pauses between them. */
export const BOOTLOADER_CMD_SEQUENCE: { data: string; pauseMs: number }[] = [
  { data: '\r\x03\x03', pauseMs: 100 },
  { data: '\r\x01', pauseMs: 50 },
  { data: 'import machine\r\nmachine.bootloader()\r\n\x04', pauseMs: 500 },
]

/**
 * Ask a running MicroPython for `machine.bootloader()` through the raw REPL (profile §8 `bootloader_cmd`).
 * Needs an image built with `MICROPY_BOARD_ENTER_BOOTLOADER`; older images ignore it.
 * @param session An open session on the board.
 * @param options Timing.
 * @param options.clock Clock for the pauses (tests use a virtual one).
 */
export async function enterBootloaderViaRepl(session: SerialSession, options: { clock?: Clock } = {}): Promise<void> {
  const clock = options.clock ?? realClock
  for (const step of BOOTLOADER_CMD_SEQUENCE) {
    await session.write(step.data)
    await sleep(clock, step.pauseMs)
  }
  session.discard()
}

/** What the flasher needs from esptool-js; injectable so tests (and Node) never load the real module. */
export interface EsptoolLike {
  ESPLoader: new (options: {
    transport: unknown
    baudrate: number
    terminal?: { clean(): void; writeLine(data: string): void; write(data: string): void }
    debugLogging?: boolean
  }) => EspLoaderLike
  Transport: new (port: SerialPort, tracing?: boolean) => TransportLike
}

export interface EspLoaderLike {
  main(mode?: string): Promise<string>
  writeFlash(options: {
    fileArray: { data: Uint8Array; address: number }[]
    flashSize: string
    flashMode: string
    flashFreq: string
    eraseAll: boolean
    compress: boolean
    reportProgress?: (fileIndex: number, written: number, total: number) => void
    calculateMD5Hash?: (image: Uint8Array) => string
  }): Promise<void>
  after(mode?: string): Promise<void>
  flashBegin(size: number, offset: number): Promise<number>
  flashFinish(reboot?: boolean): Promise<void>
}

export interface TransportLike {
  setRTS(state: boolean): Promise<void>
  disconnect(): Promise<void>
}

export interface FlashOptions {
  /** Progress per image. */
  onProgress?: (image: string, written: number, total: number) => void
  /** Human-readable progress lines. */
  onLog?: (line: string) => void
  /** esptool-js's own terminal output. */
  onTerminal?: (line: string) => void
  /** Bridge INFO; when omitted, `port.getBridgeInfo()` is consulted (null for USB). */
  bridgeInfo?: BridgeInfoLike | null
  /** The session holding the port; released (and asked for `machine.bootloader()` when needed) before flashing. */
  session?: SerialSession
  /** Baud rate for the transfer. Default 921600. */
  baudRate?: number
  /** esptool-js module; default: `import('esptool-js')`. */
  esptool?: EsptoolLike
  /** Image fetcher; default: `fetch()`. */
  fetchImage?: (url: string) => Promise<Uint8Array>
  clock?: Clock
}

export interface FlashResult {
  chip: string
  strategy: FlashStrategy
  manifest: FlashManifest
}

/** A downloaded image is not the one the manifest names (its SHA-256 differs): nothing was written. */
export class FirmwareIntegrityError extends Error {
  readonly url: string
  readonly expected: string
  readonly actual: string
  constructor(url: string, expected: string, actual: string) {
    super(`The firmware image ${url} does not match the board's manifest (sha256 ${actual}, expected ${expected})`)
    this.name = 'FirmwareIntegrityError'
    this.url = url
    this.expected = expected
    this.actual = actual
  }
}

/** An image could not be fetched (the network, a 404, a file the user did not choose): nothing was written. */
export class FirmwareDownloadError extends Error {
  readonly url: string
  /** Why the download failed (`HTTP 404`, `Failed to fetch`), for a dialog that names the image itself. */
  readonly reason: string
  constructor(url: string, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    super(`The firmware image ${url} could not be downloaded: ${reason}`)
    this.name = 'FirmwareDownloadError'
    this.url = url
    this.reason = reason
  }
}

/**
 * SHA-256 of bytes, as lower-case hex (WebCrypto, in browsers and Node alike).
 * @param data The bytes.
 * @returns The digest.
 */
export async function sha256Hex(data: Uint8Array): Promise<string> {
  const copy = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', copy))
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Download every image of a manifest and check each against its `sha256` (when the manifest has one).
 * @param manifest The flasher's manifest.
 * @param getImage The fetcher.
 * @returns The bytes, in the manifest's order.
 * @throws {FirmwareDownloadError} when an image cannot be fetched.
 * @throws {FirmwareIntegrityError} when an image does not match.
 */
export async function downloadImages(
  manifest: FlashManifest,
  getImage: (url: string) => Promise<Uint8Array>,
): Promise<Uint8Array[]> {
  const data = await Promise.all(
    manifest.images.map((image) =>
      getImage(image.url).catch((error: unknown) => {
        throw new FirmwareDownloadError(image.url, error)
      }),
    ),
  )
  for (const [index, image] of manifest.images.entries()) {
    if (!image.sha256) continue
    const actual = await sha256Hex(data[index])
    if (actual !== image.sha256.toLowerCase()) throw new FirmwareIntegrityError(image.url, image.sha256, actual)
  }
  return data
}

/**
 * Fetch one image with `fetch()`.
 * @param url Where the image lives.
 * @returns Its bytes.
 */
export async function fetchImage(url: string): Promise<Uint8Array> {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Could not download firmware image ${url} (HTTP ${response.status})`)
  }
  return new Uint8Array(await response.arrayBuffer())
}

/**
 * MD5 of an image, as esptool-js expects it.
 * @param image Image bytes.
 * @returns Hex digest.
 */
export function md5Hex(image: Uint8Array): string {
  return SparkMD5.ArrayBuffer.hash(
    image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength) as ArrayBuffer,
  )
}

/**
 * Flash the images of a manifest onto the board behind `port`.
 * @param port The port (closed, or held by `options.session`, which is released first).
 * @param descriptor The manifest or legacy descriptor.
 * @param options Callbacks, session, bridge info, esptool injection.
 * @returns The chip name and the strategy used. The port is closed afterwards; reopen the session yourself.
 */
/** The flasher refused to write because the chip on the port is not the one the manifest is built for. */
export class ChipMismatchError extends Error {
  readonly chip: string
  readonly expected: string
  constructor(chip: string, expected: string) {
    super(
      `This is an ${chip}; the selected board needs an ${expected.toUpperCase().replace(/^ESP32(?=[A-Z])/, 'ESP32-')}. ` +
        'Select the right board and try again.',
    )
    this.name = 'ChipMismatchError'
    this.chip = chip
    this.expected = expected
  }
}

/**
 * Whether the chip esptool reports (`ESP32-S3`, `ESP32-C3`, `ESP32 (QFN…)`) is the manifest's (`esp32s3`, …).
 * @param chip esptool's chip name.
 * @param expected The manifest's `chip`.
 * @returns true when they name the same family, or when the manifest names none.
 */
export function chipMatches(chip: string, expected: string | undefined): boolean {
  if (!expected) return true
  const norm = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, '')
  const reported = norm(chip.split('(')[0])
  return reported === norm(expected)
}

export async function flash(
  port: SerialPort,
  descriptor: FirmwareDescriptor,
  options: FlashOptions = {},
): Promise<FlashResult> {
  const manifest = normalizeManifest(descriptor)
  if (manifest.images.length === 0) throw new Error('The firmware manifest has no images')
  const log = options.onLog ?? (() => undefined)
  const bridgeInfo =
    options.bridgeInfo !== undefined
      ? options.bridgeInfo
      : ((port as { getBridgeInfo?: () => BridgeInfoLike | null }).getBridgeInfo?.() ?? null)
  const strategy = chooseFlashStrategy(bridgeInfo)

  // Download and check every image before the board is touched: a missing or wrong file leaves it running.
  log('Downloading firmware images...')
  const data = await downloadImages(manifest, options.fetchImage ?? fetchImage)
  const fileArray = manifest.images.map((image, index) => ({ data: data[index], address: image.addr }))

  if (options.session) {
    if (strategy.bootloaderCmd && options.session.isOpen) {
      log('Asking MicroPython to enter the bootloader...')
      await enterBootloaderViaRepl(options.session, { clock: options.clock })
    }
    await options.session.release()
  }

  const { ESPLoader, Transport } = options.esptool ?? ((await import('esptool-js')) as unknown as EsptoolLike)
  const transport = new Transport(port, false)
  const terminal = {
    clean: () => undefined,
    writeLine: (line: string) => options.onTerminal?.(line),
    write: (text: string) => options.onTerminal?.(text),
  }
  const loader = new ESPLoader({ transport, baudrate: options.baudRate ?? 921600, terminal, debugLogging: false })
  let chip: string
  try {
    log('Connecting to the device bootloader...')
    try {
      chip = await loader.main(strategy.connectMode)
    } catch (error) {
      if (strategy.connectMode !== 'no_reset') throw error
      // No EN/BOOT lines and the firmware did not take machine.bootloader(): manual recovery.
      log('The board did not enter the bootloader. Hold BOOT, tap RESET, then release BOOT.')
      chip = await loader.main('no_reset')
    }
    log(`Connected to ${chip}`)
    const expectedChip = manifest.chip
    if (expectedChip && !chipMatches(chip, expectedChip)) {
      // Nothing is written: the board is sent back to whatever it runs, then the caller hears why.
      log(`Refusing to flash: the manifest is built for ${expectedChip}.`)
      await transport.setRTS(true)
      await loader.after('hard_reset')
      throw new ChipMismatchError(chip, expectedChip)
    }
    await loader.writeFlash({
      fileArray,
      flashSize: manifest.flashSize ?? 'keep',
      flashMode: manifest.flashMode ?? 'keep',
      flashFreq: manifest.flashFreq ?? 'keep',
      eraseAll: false,
      compress: true,
      reportProgress: (fileIndex, written, total) =>
        options.onProgress?.(manifest.images[fileIndex].name, written, total),
      calculateMD5Hash: md5Hex,
    })
    if (strategy.after === 'hard_reset') {
      // esptool-js only drives RTS low here; assert it first so EN actually pulses.
      await transport.setRTS(true)
      await loader.after('hard_reset')
    } else {
      // No EN line: FLASH_END with reboot makes the stub do a software system reset.
      await loader.flashBegin(0, 0)
      await loader.flashFinish(true)
    }
  } finally {
    await transport.disconnect().catch(() => undefined)
  }
  log(
    strategy.after === 'hard_reset'
      ? 'Finished writing the firmware, the device is restarting.'
      : 'Finished writing the firmware. If the device does not restart, tap RESET.',
  )
  // A byte sent while the board boots makes an unpatched image deaf (POST_RESET_QUIET_MS): the caller may
  // only talk to the board once this returns.
  log(`Waiting ${POST_RESET_QUIET_MS / 1000} s for the board to boot...`)
  await sleep(options.clock ?? realClock, POST_RESET_QUIET_MS)
  return { chip, strategy, manifest }
}
