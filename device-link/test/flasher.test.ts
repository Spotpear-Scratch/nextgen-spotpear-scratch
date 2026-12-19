import { describe, expect, test } from 'vitest'
import {
  BOOTLOADER_CMD_SEQUENCE,
  chipMatches,
  ChipMismatchError,
  flashBytesOfId,
  FlashSizeError,
  formatFlashBytes,
  parseFlashSize,
  partitionTableEnd,
  FirmwareDownloadError,
  FirmwareIntegrityError,
  chooseFlashStrategy,
  enterBootloaderViaRepl,
  FakeSerialPort,
  flash,
  md5Hex,
  normalizeManifest,
  SerialSession,
  type EsptoolLike,
  VirtualClock,
} from '../src/index'
import { POST_RESET_QUIET_MS } from '../src/transport'
import { createRig, text } from './helpers'

const classic = { connectMode: 'default_reset', after: 'hard_reset', bootloaderCmd: false }
const noEn = { connectMode: 'no_reset', after: 'stub_reboot', bootloaderCmd: true }

describe('chooseFlashStrategy', () => {
  test('follows the bridge INFO features', () => {
    expect(chooseFlashStrategy(null)).toEqual(classic)
    expect(chooseFlashStrategy(undefined)).toEqual(classic)
    expect(
      chooseFlashStrategy({ mode: 'v1', info: { features: 0b11, featureFlags: { hasEn: true, hasBoot: true } } }),
    ).toEqual(classic)
    expect(chooseFlashStrategy({ mode: 'v1', features: 0b11 })).toEqual(classic)
    expect(
      chooseFlashStrategy({
        mode: 'v1',
        info: { features: 0b110000, featureFlags: { hasEn: false, hasBoot: false } },
      }),
    ).toEqual(noEn)
    expect(
      chooseFlashStrategy({ mode: 'v1', info: { features: 0b01, featureFlags: { hasEn: true, hasBoot: false } } }),
    ).toEqual(noEn)
    expect(chooseFlashStrategy({ mode: 'nus', info: null })).toEqual(noEn)
  })
})

describe('normalizeManifest', () => {
  test('accepts the legacy descriptor and the manifest shape', () => {
    const legacy = {
      bootloader: { addr: 0x0, url: 'b.bin' },
      partitionTable: { addr: 0x8000, url: 'p.bin' },
      app: { addr: 0x10000, url: 'a.bin' },
      flashSize: '16MB',
      flashFreq: '40m',
      version: '51c793e3bd',
    }
    expect(normalizeManifest(legacy)).toEqual({
      version: '51c793e3bd',
      flashSize: '16MB',
      flashMode: undefined,
      flashFreq: '40m',
      images: [
        { name: 'bootloader', addr: 0x0, url: 'b.bin' },
        { name: 'partitionTable', addr: 0x8000, url: 'p.bin' },
        { name: 'app', addr: 0x10000, url: 'a.bin' },
      ],
    })
    const manifest = { version: '1', chip: 'esp32c3', images: [{ name: 'app', addr: 0x10000, url: 'a.bin' }] }
    expect(normalizeManifest(manifest)).toEqual(manifest)
    // size and sha256 from the board manifest survive the legacy shape the VM hands over
    const checked = { app: { addr: 0x10000, url: 'a.bin', size: 3, sha256: 'ab'.repeat(32) } }
    expect(normalizeManifest(checked).images).toEqual([
      { name: 'app', addr: 0x10000, url: 'a.bin', size: 3, sha256: 'ab'.repeat(32) },
    ])
    expect(normalizeManifest(manifest)).not.toBe(manifest)
  })
})

describe('enterBootloaderViaRepl', () => {
  test('sends the profile §8 bootloader_cmd byte sequence with its pauses', async () => {
    const { session, port, clock } = await createRig()
    const before = clock.now()
    await enterBootloaderViaRepl(session, { clock })
    expect(port.writes.map(text)).toEqual(['\r\x03\x03', '\r\x01', 'import machine\r\nmachine.bootloader()\r\n\x04'])
    expect(BOOTLOADER_CMD_SEQUENCE.map((s) => s.data)).toEqual(port.writes.map(text))
    expect(clock.now() - before).toBe(650)
    expect(port.board.bootloaderEntered).toBe(true)
    expect(session.available).toBe(0)
  })
})

interface Call {
  name: string
  args: unknown[]
}

/**
 * A recording stand-in for esptool-js.
 * @param failFirstConnect Make the first `main()` throw (manual recovery path).
 * @param flashId What `readFlashId()` answers (JEDEC: manufacturer, type, size ID); default a 16 MB chip.
 * @returns The module and its call log.
 */
function fakeEsptool(
  failFirstConnect = false,
  flashId = 0x184020,
): {
  esptool: EsptoolLike
  calls: Call[]
  portStateAtConnect: string[]
} {
  const calls: Call[] = []
  const portStateAtConnect: string[] = []
  let connects = 0
  class Transport {
    readonly port: FakeSerialPort
    constructor(port: SerialPort) {
      this.port = port as FakeSerialPort
      calls.push({ name: 'Transport', args: [port.constructor.name] })
    }
    setRTS(state: boolean): Promise<void> {
      calls.push({ name: 'setRTS', args: [state] })
      return Promise.resolve()
    }
    disconnect(): Promise<void> {
      calls.push({ name: 'disconnect', args: [] })
      return Promise.resolve()
    }
  }
  class ESPLoader {
    readonly options: { transport: Transport; baudrate: number }
    constructor(options: { transport: Transport; baudrate: number }) {
      this.options = options
      calls.push({ name: 'ESPLoader', args: [options.baudrate] })
    }
    main(mode?: string): Promise<string> {
      portStateAtConnect.push(this.options.transport.port.state)
      calls.push({ name: 'main', args: [mode] })
      if (failFirstConnect && connects++ === 0) return Promise.reject(new Error('Failed to connect'))
      return Promise.resolve('ESP32-C3')
    }
    readFlashId(): Promise<number> {
      calls.push({ name: 'readFlashId', args: [] })
      return Promise.resolve(flashId)
    }
    writeFlash(options: {
      fileArray: { data: Uint8Array; address: number }[]
      flashSize: string
      flashMode: string
      flashFreq: string
      reportProgress?: (fileIndex: number, written: number, total: number) => void
      calculateMD5Hash?: (image: Uint8Array) => string
    }): Promise<void> {
      calls.push({
        name: 'writeFlash',
        args: [
          options.fileArray.map((f) => ({ address: f.address, length: f.data.length })),
          options.flashSize,
          options.flashMode,
          options.flashFreq,
          options.calculateMD5Hash?.(options.fileArray[0].data),
        ],
      })
      options.fileArray.forEach((file, index) => {
        options.reportProgress?.(index, file.data.length / 2, file.data.length)
        options.reportProgress?.(index, file.data.length, file.data.length)
      })
      return Promise.resolve()
    }
    after(mode?: string): Promise<void> {
      calls.push({ name: 'after', args: [mode] })
      return Promise.resolve()
    }
    flashBegin(size: number, offset: number): Promise<number> {
      calls.push({ name: 'flashBegin', args: [size, offset] })
      return Promise.resolve(0)
    }
    flashFinish(reboot?: boolean): Promise<void> {
      calls.push({ name: 'flashFinish', args: [reboot] })
      return Promise.resolve()
    }
  }
  return { esptool: { ESPLoader, Transport } as unknown as EsptoolLike, calls, portStateAtConnect }
}

const manifest = {
  version: '51c793e3bd',
  flashSize: '16MB',
  flashFreq: '40m',
  images: [
    { name: 'bootloader', addr: 0x0, url: 'static/bootloader.bin' },
    { name: 'app', addr: 0x10000, url: 'static/app.bin' },
  ],
}

const fetchImage = (url: string): Promise<Uint8Array> =>
  Promise.resolve(new TextEncoder().encode(url.endsWith('bootloader.bin') ? 'BOOT'.repeat(8) : 'APP!'.repeat(64)))

describe('image integrity (docs/design-repo-migration.md decision 7)', () => {
  const sha256 = async (text: string): Promise<string> =>
    Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).toString('hex')

  test('images whose sha256 matches the manifest are flashed', async () => {
    const { port, clock } = await createRig()
    const { esptool, calls } = fakeEsptool()
    const images = [
      { ...manifest.images[0], sha256: await sha256('BOOT'.repeat(8)) },
      { ...manifest.images[1], sha256: await sha256('APP!'.repeat(64)) },
    ]
    await flash(port, { ...manifest, images }, { esptool, fetchImage, clock })
    expect(calls.map((c) => c.name)).toContain('writeFlash')
  })

  test('a download that does not match its sha256 is refused before the board is touched', async () => {
    const { session, port, clock } = await createRig()
    const { esptool, calls } = fakeEsptool()
    const images = [manifest.images[0], { ...manifest.images[1], sha256: 'f'.repeat(64) }]
    const promise = flash(port, { ...manifest, images }, { session, esptool, fetchImage, clock })
    await expect(promise).rejects.toBeInstanceOf(FirmwareIntegrityError)
    await expect(promise).rejects.toThrow(/static\/app\.bin.*does not match/)
    expect(calls, 'esptool never started').toEqual([])
    expect(session.isOpen, 'the session was not released').toBe(true)
    expect(port.writes, 'no bootloader command').toHaveLength(0)
  })

  test('a failed download is a FirmwareDownloadError naming the file', async () => {
    const { port, clock } = await createRig()
    const { esptool } = fakeEsptool()
    const missing = (url: string): Promise<Uint8Array> =>
      url.endsWith('app.bin') ? Promise.reject(new Error('HTTP 404')) : fetchImage(url)
    const promise = flash(port, manifest, { esptool, fetchImage: missing, clock })
    await expect(promise).rejects.toBeInstanceOf(FirmwareDownloadError)
    await expect(promise).rejects.toMatchObject({ url: 'static/app.bin', reason: 'HTTP 404' })
    await expect(promise).rejects.toThrow(/static\/app\.bin.*HTTP 404/)
  })

  test('a failed download leaves the board running too', async () => {
    const { session, port, clock } = await createRig()
    const { esptool, calls } = fakeEsptool()
    const failing = (): Promise<Uint8Array> =>
      Promise.reject(new Error('Could not download firmware image x (HTTP 404)'))
    await expect(flash(port, manifest, { session, esptool, fetchImage: failing, clock })).rejects.toThrow('HTTP 404')
    expect(calls).toEqual([])
    expect(session.isOpen).toBe(true)
  })
})

describe('chip guard', () => {
  test('chipMatches compares the family esptool reports with the manifest chip', () => {
    expect(chipMatches('ESP32-C3', 'esp32c3')).toBe(true)
    expect(chipMatches('ESP32-S3 (QFN56)', 'esp32s3')).toBe(true)
    expect(chipMatches('ESP32-C3', 'esp32s3')).toBe(false)
    expect(chipMatches('ESP32', 'esp32')).toBe(true)
    expect(chipMatches('ESP32-C3', undefined)).toBe(true)
  })

  test('a manifest for another chip is refused before any write, and the board is reset back', async () => {
    const { port, clock } = await createRig()
    const { esptool, calls } = fakeEsptool() // its loader reports an ESP32-C3
    const log: string[] = []
    const promise = flash(
      port,
      { ...manifest, chip: 'esp32s3' },
      { esptool, fetchImage, clock, onLog: (l) => log.push(l) },
    )
    await expect(promise).rejects.toThrow('This is an ESP32-C3; the selected board needs an ESP32-S3')
    await expect(promise).rejects.toBeInstanceOf(ChipMismatchError)
    expect(calls.map((c) => c.name)).toEqual(['Transport', 'ESPLoader', 'main', 'setRTS', 'after', 'disconnect'])
    expect(log).toContain('Refusing to flash: the manifest is built for esp32s3.')
  })

  test('the matching chip passes the guard', async () => {
    const { port, clock } = await createRig()
    const { esptool, calls } = fakeEsptool()
    await flash(port, { ...manifest, chip: 'esp32c3' }, { esptool, fetchImage, clock })
    expect(calls.map((c) => c.name)).toContain('writeFlash')
  })
})

/**
 * A partition table image: one 32-byte entry per partition, then the end marker.
 * @param parts `[offset, size]` of each partition.
 * @returns The table's bytes.
 */
function partitionTable(parts: [number, number][]): Uint8Array {
  const table = new Uint8Array(0xc00).fill(0xff)
  const view = new DataView(table.buffer)
  parts.forEach(([offset, size], index) => {
    const at = index * 32
    table[at] = 0xaa
    table[at + 1] = 0x50
    view.setUint32(at + 4, offset, true)
    view.setUint32(at + 8, size, true)
  })
  return table
}

describe('flash size guard', () => {
  test('flashBytesOfId reads the size from the JEDEC ID, or null when it is not a known size', () => {
    expect(flashBytesOfId(0x164020)).toBe(4 * 1024 * 1024) // XMC 4 MB, as on the ESP32-C3 Super Mini
    expect(flashBytesOfId(0x184020)).toBe(16 * 1024 * 1024)
    expect(flashBytesOfId(0x1740ef)).toBe(8 * 1024 * 1024)
    expect(flashBytesOfId(0x1240c8)).toBe(256 * 1024)
    expect(flashBytesOfId(0x0040ef)).toBeNull()
    expect(flashBytesOfId(0xffffff)).toBeNull()
  })

  test('parseFlashSize reads the manifest flashSize; keep, detect and nothing give null', () => {
    expect(parseFlashSize('16MB')).toBe(16 * 1024 * 1024)
    expect(parseFlashSize('4MB')).toBe(4 * 1024 * 1024)
    expect(parseFlashSize('512KB')).toBe(512 * 1024)
    expect(parseFlashSize('keep')).toBeNull()
    expect(parseFlashSize('detect')).toBeNull()
    expect(parseFlashSize(undefined)).toBeNull()
  })

  test('formatFlashBytes names a size the way people read it', () => {
    expect(formatFlashBytes(4 * 1024 * 1024)).toBe('4 MB')
    expect(formatFlashBytes(512 * 1024)).toBe('512 KB')
  })

  test('partitionTableEnd is the end of the last partition, or null for bytes that are not a table', () => {
    expect(
      partitionTableEnd(
        partitionTable([
          [0x9000, 0x6000],
          [0x10000, 0x300000],
          [0x310000, 0xcf0000],
        ]),
      ),
    ).toBe(0x1000000)
    expect(partitionTableEnd(new TextEncoder().encode('APP!'.repeat(64)))).toBeNull()
  })

  test('a 16 MB firmware on a 4 MB board is refused before any write, and the board is reset back', async () => {
    const { port, clock } = await createRig()
    const { esptool, calls } = fakeEsptool(false, 0x164020)
    const log: string[] = []
    const promise = flash(port, manifest, { esptool, fetchImage, clock, onLog: (l) => log.push(l) })
    await expect(promise).rejects.toBeInstanceOf(FlashSizeError)
    await expect(promise).rejects.toMatchObject({ detected: 4 * 1024 * 1024, required: 16 * 1024 * 1024 })
    await expect(promise).rejects.toThrow('This board has 4 MB of flash; this firmware needs 16 MB.')
    expect(calls.map((c) => c.name)).toEqual([
      'Transport',
      'ESPLoader',
      'main',
      'readFlashId',
      'setRTS',
      'after',
      'disconnect',
    ])
    expect(log).toContain('Refusing to flash: this board has 4 MB of flash; the firmware needs 16 MB.')
  })

  test('with no flashSize in the manifest, the partition table says what the firmware needs', async () => {
    const { port, clock } = await createRig()
    const { esptool, calls } = fakeEsptool(false, 0x164020)
    const table = partitionTable([
      [0x9000, 0x6000],
      [0x10000, 0x300000],
      [0x310000, 0xcf0000],
    ])
    const withTable = {
      version: '1',
      images: [
        { name: 'partitionTable', addr: 0x8000, url: 'static/partitions.bin' },
        { name: 'app', addr: 0x10000, url: 'static/app.bin' },
      ],
    }
    const fetchWithTable = (url: string): Promise<Uint8Array> =>
      url.endsWith('partitions.bin') ? Promise.resolve(table) : fetchImage(url)
    const promise = flash(port, withTable, { esptool, fetchImage: fetchWithTable, clock })
    await expect(promise).rejects.toMatchObject({ detected: 4 * 1024 * 1024, required: 16 * 1024 * 1024 })
    expect(calls.map((c) => c.name)).not.toContain('writeFlash')
  })

  test('a firmware that fits is written, and a bigger chip is fine', async () => {
    for (const id of [0x184020, 0x194020]) {
      const { port, clock } = await createRig()
      const { esptool, calls } = fakeEsptool(false, id)
      await flash(port, manifest, { esptool, fetchImage, clock })
      expect(calls.map((c) => c.name)).toContain('writeFlash')
    }
    const { port, clock } = await createRig()
    const { esptool, calls } = fakeEsptool(false, 0x164020)
    await flash(port, { ...manifest, flashSize: '4MB' }, { esptool, fetchImage, clock })
    expect(calls.map((c) => c.name)).toContain('writeFlash')
  })

  test('a flash ID that names no size is written anyway, with a note in the log', async () => {
    const { port, clock } = await createRig()
    const { esptool, calls } = fakeEsptool(false, 0xffffff)
    const log: string[] = []
    await flash(port, manifest, { esptool, fetchImage, clock, onLog: (l) => log.push(l) })
    expect(calls.map((c) => c.name)).toContain('writeFlash')
    expect(log).toContain('Could not tell the size of the flash (ID 0xffffff): writing anyway.')
  })
})

describe('flash', () => {
  test('USB port: classic reset, hard reset with RTS asserted first, session released before esptool', async () => {
    const { session, port, clock } = await createRig()
    const { esptool, calls, portStateAtConnect } = fakeEsptool()
    const log: string[] = []
    const progress: [string, number, number][] = []
    const started = clock.now()
    const result = await flash(port, manifest, {
      session,
      esptool,
      fetchImage,
      clock,
      onLog: (line) => log.push(line),
      onProgress: (image, written, total) => progress.push([image, written, total]),
    })
    expect(result.chip).toBe('ESP32-C3')
    expect(result.strategy).toEqual(classic)
    expect(portStateAtConnect).toEqual(['closed'])
    expect(session.isOpen).toBe(false)
    expect(port.writes).toHaveLength(0)
    expect(calls.map((c) => c.name)).toEqual([
      'Transport',
      'ESPLoader',
      'main',
      'readFlashId',
      'writeFlash',
      'setRTS',
      'after',
      'disconnect',
    ])
    expect(calls[2].args).toEqual(['default_reset'])
    expect(calls[4].args).toEqual([
      [
        { address: 0x0, length: 32 },
        { address: 0x10000, length: 256 },
      ],
      '16MB',
      'keep',
      '40m',
      md5Hex(new TextEncoder().encode('BOOT'.repeat(8))),
    ])
    expect(calls[5].args).toEqual([true])
    expect(calls[6].args).toEqual(['hard_reset'])
    expect(progress).toEqual([
      ['bootloader', 16, 32],
      ['bootloader', 32, 32],
      ['app', 128, 256],
      ['app', 256, 256],
    ])
    expect(log).toEqual([
      'Downloading firmware images...',
      'Connecting to the device bootloader...',
      'Connected to ESP32-C3',
      'Flash: 16 MB; the firmware needs 16 MB.',
      'Finished writing the firmware, the device is restarting.',
      'Waiting 1.5 s for the board to boot...',
    ])
    // Nothing may be written to the board while it boots (a byte in the first ~0.45 s makes an unpatched
    // image deaf): flash() returns only after the quiet period.
    expect(clock.now() - started).toBeGreaterThanOrEqual(POST_RESET_QUIET_MS)
    // The caller can reopen the session on the freshly flashed board.
    await session.reopen()
    expect(session.isOpen).toBe(true)
  })

  test('bridge without EN/BOOT: machine.bootloader() through the REPL, no_reset, stub reboot', async () => {
    const bridgeInfo = { mode: 'v1', info: { features: 0b110000, featureFlags: { hasEn: false, hasBoot: false } } }
    const { session, port, clock } = await createRig({ bridgeInfo })
    const { esptool, calls } = fakeEsptool()
    const log: string[] = []
    const result = await flash(port, manifest, {
      session,
      esptool,
      fetchImage,
      clock,
      onLog: (line) => log.push(line),
    })
    expect(result.strategy).toEqual(noEn)
    expect(port.writes.map(text)).toEqual(['\r\x03\x03', '\r\x01', 'import machine\r\nmachine.bootloader()\r\n\x04'])
    expect(port.board.bootloaderEntered).toBe(true)
    expect(calls.map((c) => c.name)).toEqual([
      'Transport',
      'ESPLoader',
      'main',
      'readFlashId',
      'writeFlash',
      'flashBegin',
      'flashFinish',
      'disconnect',
    ])
    expect(calls[2].args).toEqual(['no_reset'])
    expect(calls[5].args).toEqual([0, 0])
    expect(calls[6].args).toEqual([true])
    // the images are downloaded (and checked) before the board is asked into its bootloader
    expect(log.slice(0, 2)).toEqual([
      'Downloading firmware images...',
      'Asking MicroPython to enter the bootloader...',
    ])
    expect(log.slice(-2)).toEqual([
      'Finished writing the firmware. If the device does not restart, tap RESET.',
      'Waiting 1.5 s for the board to boot...',
    ])
  })

  test('manual recovery: a failed no_reset connect is retried after telling the user', async () => {
    const { session, port, clock } = await createRig({ bridgeInfo: { mode: 'nus', info: null } })
    const { esptool, calls } = fakeEsptool(true)
    const log: string[] = []
    await flash(port, manifest, { session, esptool, fetchImage, clock, onLog: (line) => log.push(line) })
    expect(calls.filter((c) => c.name === 'main').map((c) => c.args)).toEqual([['no_reset'], ['no_reset']])
    expect(log).toContain('The board did not enter the bootloader. Hold BOOT, tap RESET, then release BOOT.')
  })

  test('a classic-reset failure is not retried and the transport is still disconnected', async () => {
    const clock = new VirtualClock()
    const port = new FakeSerialPort({ clock })
    const { esptool, calls } = fakeEsptool(true)
    await expect(flash(port, manifest, { esptool, fetchImage, clock })).rejects.toThrow('Failed to connect')
    expect(calls.map((c) => c.name)).toEqual(['Transport', 'ESPLoader', 'main', 'disconnect'])
  })

  test('accepts the legacy descriptor and a session that is not open', async () => {
    const clock = new VirtualClock()
    const port = new FakeSerialPort({ clock })
    const session = new SerialSession(port, { clock })
    const { esptool, calls } = fakeEsptool()
    const legacy = { app: { addr: 0x10000, url: 'static/app.bin' }, flashSize: '4MB' }
    const result = await flash(port, legacy, { session, esptool, fetchImage, clock })
    expect(result.manifest.images).toEqual([{ name: 'app', addr: 0x10000, url: 'static/app.bin' }])
    expect(calls[4].args[0]).toEqual([{ address: 0x10000, length: 256 }])
    expect(calls[4].args[1]).toBe('4MB')
  })

  test('rejects a manifest without images', async () => {
    const port = new FakeSerialPort()
    await expect(flash(port, { images: [] }, { esptool: fakeEsptool().esptool })).rejects.toThrow('no images')
  })
})
