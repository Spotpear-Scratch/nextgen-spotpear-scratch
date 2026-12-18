/*
 * A scripted MicroPython emulator: friendly REPL with echo and `>>> ` prompt, Ctrl-C / Ctrl-D, the raw REPL
 * and raw-paste protocol (following shared/runtime/pyexec.c), `os.uname()`, `spotpear_board.info()`, and an
 * in-memory filesystem driven by the `_dl_*` helper names of `files.ts`. It runs no Python; statements are
 * matched by pattern, unknown ones raise `NameError` like a board would.
 */
import { bytesToBase64 } from './files'
import { parsePyArgs } from './py'

export type FakeBoardMode = 'friendly' | 'raw' | 'rawpaste' | 'bootloader'

export interface FakeBoardOptions {
  /** `os.uname().machine`. Default `Spotpear C3-1.44 MiniTV (version 51c793e3bd)`. */
  machine?: string
  /** `os.uname().release`. Default `1.24.1`. */
  release?: string
  /** `os.uname().version`. Default `v1.24.1 on 2024-11-29`. */
  version?: string
  /** What `spotpear_board.info()` returns; `null` (the default) means the module does not exist. */
  boardInfo?: Record<string, unknown> | null
  /** What `spotpear_board.api()` returns; `null` (the default) means the build has no `api()` (AttributeError). */
  boardApi?: Record<string, unknown> | null
  /** Whether `spotpear_board.api_lines()` exists (API 1.1); false plays an API 1.0 board that only has `api()`. */
  boardApiLines?: boolean
  /**
   * What `spotpear_board.probe()` finds: the I2C devices per bus number (`{addrs, regs: {addr: {reg: bytes}}}`)
   * and the OneWire ROMs per GPIO. Buses / pins absent from the table scan empty. `null` (the default) means
   * the build has no `probe()`.
   */
  probe?: FakeProbeTable | null
  /**
   * `sys.implementation._mpy` (`.mpy` on 1.18): the `.mpy` files the firmware loads; `null` (the default) means it loads
   * none, as the official micro:bit firmware.
   */
  mpy?: number | null
  /**
   * `sys.implementation.version` (major, minor, micro); `null` makes `getattr(sys.implementation,'version',None)`
   * print `None`. Default: from `version` (`MicroPython v1.18` in a micro:bit's, else a leading `v1.24.1`).
   */
  micropythonVersion?: readonly [number, number, number] | null
  /** `false`: nothing answers on the port at all (no MicroPython). Default true. */
  micropython?: boolean
  /**
   * Text a board without MicroPython keeps printing (a vendor firmware's log, a boot loop's banner): the fake
   * port emits it every `chatterMs` while open. Bytes keep arriving, so the host's silence watchdog never
   * fires and only its own deadline ends an attempt. Ignored when `micropython` is true.
   */
  chatter?: string
  /** Period of `chatter` in milliseconds. Default 100. */
  chatterMs?: number
  /** `true`: raw-paste supported; `false`: an old raw REPL that ignores `\x05`; `'refused'`: answers `R\x00`. */
  rawPaste?: boolean | 'refused'
  /** Raw-paste flow-control window (MICROPY_REPL_STDIN_BUFFER_MAX / 2). Default 128. */
  rawPasteWindow?: number
  /** Initial files, keyed by path. */
  files?: Record<string, string | Uint8Array>
  /** Filesystem size reported by `os.statvfs()`. Default 2 MiB. */
  fsTotal?: number
  /** Block size for `statvfs`. Default 4096. */
  fsBlockSize?: number
  /** `os.rename` over an existing file: `true` replaces it (LittleFS), `false` raises EEXIST (FAT). Default true. */
  renameOverwrites?: boolean
  /**
   * A micro:bit's MicroPython, as measured on a V2 with v2.1.2: no `binascii`, an `os` without `rename`, `mkdir`
   * and `statvfs`, and a filesystem without folders where opening a file for writing deletes the old one at once.
   * Default false.
   */
  flat?: boolean
  /**
   * Start deaf: the board accepts everything the host writes and answers nothing, the way an ESP32
   * USB-Serial-JTAG that has stopped delivering input does (docs/design-board-recovery.md). `reset()`
   * -- which the fake port calls when the control lines pulse EN -- brings it back.
   */
  deaf?: boolean
  /** Stay deaf even through a reset, for the board that cannot be recovered at all. Default false. */
  deafForever?: boolean
  /**
   * Start in the ROM's download mode, as a chip whose BOOT0 (GPIO0) was low at reset does: it prints the ROM
   * banner when the port is opened (the browser's line transitions reset it) and after every `reset()`, and
   * answers nothing. `until-reset`: the key has been released, the first reset boots the firmware. `stuck`: the
   * key is still held, every reset lands in download mode again.
   */
  romDownload?: 'until-reset' | 'stuck'
  /** Banner printed on `reset()`, as a real board prints its boot log. Default the MicroPython banner. */
  bootBanner?: string
  /**
   * Modules of the firmware's own beyond the usual ones (`spotpear_ble`): they import, and a call of one of their
   * functions as a statement (`spotpear_ble.set_security(3)`) does nothing but is recorded in `calls`.
   */
  modules?: string[]
}

export interface FakeProbeTable {
  i2c?: Record<number, { addrs: number[]; regs?: Record<number, Record<number, number[]>>; error?: string }>
  onewire?: Record<number, string[] | { error: string }>
}

const RAW_BANNER = 'raw REPL; CTRL-B to exit\r\n'
/** What the ESP32-S3 ROM prints when it boots with BOOT0 low (measured on the AMOLED, 2026-09-11). */
export const ROM_DOWNLOAD_BANNER =
  'ESP-ROM:esp32s3-20210327\r\nBuild:Mar 27 2021\r\n' +
  'rst:0x15 (USB_UART_CHIP_RESET),boot:0x2 (DOWNLOAD(USB/UART0))\r\nSaved PC:0x40041a76\r\nwaiting for download\r\n'
const KNOWN_MODULES = new Set(['os', 'sys', 'json', 'binascii', 'machine', 'time', 'gc', 'micropython'])
/** What a micro:bit's MicroPython does not have, of the modules above. */
const FLAT_MISSING_MODULES = new Set(['json', 'binascii'])
/** The `_dl_*` helpers a board without folders, `os.rename` and `os.statvfs` cannot define. */
const FLAT_MISSING_HELPERS = new Set(['mkdir', 'mv', 'df'])
const MODE_FILE = 0x8000
const MODE_DIR = 0x4000

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/**
 * Normalise a MicroPython path to an absolute one without a trailing slash.
 * @param path The path as given.
 * @returns The normalised path.
 */
export function normalizePath(path: string): string {
  let p = path.replace(/^\.\//, '')
  if (!p.startsWith('/')) p = `/${p}`
  p = p.replace(/\/+/g, '/')
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1)
  return p
}

const parentOf = (path: string): string => {
  const at = path.lastIndexOf('/')
  return at <= 0 ? '/' : path.slice(0, at)
}

const baseOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

class PyError extends Error {
  readonly type: string

  constructor(type: string, message: string) {
    super(message)
    this.type = type
  }
}

const enoent = (): PyError => new PyError('OSError', '[Errno 2] ENOENT')

/**
 * The MicroPython version in an `os.uname().version`.
 * @param version E.g. `v1.24.1 on 2024-11-29`, or a micro:bit's `micro:bit v2.1.2+0697c6d on 2023-10-30; MicroPython
 * v1.18 on 2023-10-30`.
 * @returns Major, minor and micro; null when the text names none.
 */
const versionFromBanner = (version: string): [number, number, number] | null => {
  const match = /MicroPython v(\d+)\.(\d+)(?:\.(\d+))?/.exec(version) ?? /^v(\d+)\.(\d+)(?:\.(\d+))?/.exec(version)
  if (!match) return null
  const [, major, minor, micro = '0'] = match
  return [Number(major), Number(minor), Number(micro)]
}

export class FakeBoard {
  readonly machine: string
  readonly release: string
  readonly version: string
  readonly boardInfo: Record<string, unknown> | null
  readonly boardApi: Record<string, unknown> | null
  readonly boardApiLines: boolean
  readonly mpy: number | null
  readonly micropythonVersion: readonly [number, number, number] | null
  probe: FakeProbeTable | null
  micropython: boolean
  chatter: string | null
  readonly chatterMs: number
  /** Every probe request the host sent, parsed. */
  readonly probeRequests: Record<string, unknown>[] = []
  readonly rawPaste: boolean | 'refused'
  readonly rawPasteWindow: number
  readonly files = new Map<string, Uint8Array>()
  readonly dirs = new Set<string>(['/'])
  readonly fsTotal: number
  readonly fsBlockSize: number
  readonly renameOverwrites: boolean
  readonly flat: boolean

  mode: FakeBoardMode = 'friendly'
  /** Accepts writes, answers nothing (see FakeBoardOptions.deaf). */
  deaf: boolean
  readonly deafForever: boolean
  /** In the ROM's download mode (see FakeBoardOptions.romDownload); null once the firmware boots. */
  romDownload: 'until-reset' | 'stuck' | null
  readonly bootBanner: string
  /** How often the control lines reset the board. */
  resets = 0
  /** Whether the `_dl_*` helpers are defined in the current namespace. */
  helpersInstalled = false
  /** How often `main.py` was started by a friendly-mode soft reboot. */
  mainRuns = 0
  bootloaderEntered = false
  /** Bytes the next closed file loses at its end (a short write the host's size check must catch); then 0. */
  loseBytesOnClose = 0
  readonly stats = { acks: 0, execs: 0, softReboots: 0, rawPasteEntries: 0 }
  /** The firmware's own modules (FakeBoardOptions.modules). */
  readonly modules: ReadonlySet<string>
  /** Every call of a function of `modules`, in order, with its arguments. */
  readonly calls: { module: string; name: string; args: unknown[] }[] = []
  // Where output goes; the fake port sets this.
  output: (bytes: Uint8Array) => void = () => undefined

  private rawLine: number[] = []
  private friendlyLine = ''
  private lastByte = -1
  private windowRemain = 0
  private openWrite: { path: string; chunks: Uint8Array[] } | null = null
  private mtimeCounter = 1_700_000_000

  constructor(options: FakeBoardOptions = {}) {
    this.machine = options.machine ?? 'Spotpear C3-1.44 MiniTV (version 51c793e3bd)'
    this.release = options.release ?? '1.24.1'
    this.version = options.version ?? 'v1.24.1 on 2024-11-29'
    this.boardInfo = options.boardInfo ?? null
    this.boardApi = options.boardApi ?? null
    this.boardApiLines = options.boardApiLines ?? true
    this.mpy = options.mpy ?? null
    this.micropythonVersion =
      options.micropythonVersion === undefined ? versionFromBanner(this.version) : options.micropythonVersion
    this.probe = options.probe ?? null
    this.micropython = options.micropython ?? true
    this.chatter = !this.micropython && options.chatter ? options.chatter : null
    this.chatterMs = options.chatterMs ?? 100
    this.rawPaste = options.rawPaste ?? true
    this.rawPasteWindow = options.rawPasteWindow ?? 128
    this.fsTotal = options.fsTotal ?? 2 * 1024 * 1024
    this.fsBlockSize = options.fsBlockSize ?? 4096
    this.renameOverwrites = options.renameOverwrites ?? true
    this.flat = options.flat ?? false
    this.deafForever = options.deafForever ?? false
    this.deaf = options.deaf ?? this.deafForever
    this.romDownload = options.romDownload ?? null
    if (this.romDownload) this.mode = 'bootloader'
    this.bootBanner = options.bootBanner ?? `\r\nMicroPython ${this.version}; ${this.machine}\r\n>>> `
    this.modules = new Set(options.modules ?? [])
    for (const [path, data] of Object.entries(options.files ?? {})) this.writeFile(path, data)
  }

  /**
   * The friendly REPL banner MicroPython prints on start and after Ctrl-B.
   * @returns The banner text.
   */
  get friendlyBanner(): string {
    return `MicroPython ${this.version}; ${this.machine} with ESP32C3\r\nType "help()" for more information.\r\n`
  }

  /**
   * What `print(os.uname())` shows.
   * @returns The tuple repr.
   */
  get unameRepr(): string {
    return `(sysname='esp32', nodename='esp32', release='${this.release}', version='${this.version}', machine='${this.machine}')`
  }

  // ---- filesystem helpers for tests ----

  writeFile(path: string, data: string | Uint8Array): void {
    const p = normalizePath(path)
    let dir = parentOf(p)
    while (!this.dirs.has(dir)) {
      this.dirs.add(dir)
      dir = parentOf(dir)
    }
    this.files.set(p, typeof data === 'string' ? encoder.encode(data) : new Uint8Array(data))
  }

  readFile(path: string): Uint8Array | undefined {
    return this.files.get(normalizePath(path))
  }

  readText(path: string): string | undefined {
    const bytes = this.readFile(path)
    return bytes ? decoder.decode(bytes) : undefined
  }

  exists(path: string): boolean {
    const p = normalizePath(path)
    return this.files.has(p) || this.dirs.has(p)
  }

  /**
   * Bytes the files occupy, rounded up to whole blocks (what `statvfs` subtracts from the total).
   * @returns The sum over all files, in whole blocks.
   */
  usedBytes(): number {
    let used = 0
    for (const f of this.files.values()) used += Math.ceil(f.length / this.fsBlockSize) * this.fsBlockSize
    return used
  }

  // ---- byte protocol ----

  /**
   * Feed bytes from the host.
   * @param bytes What the host wrote.
   */
  /**
   * Restart the board, as pulsing EN through the control lines does: a deaf board starts answering
   * again (unless it is deaf for good), the REPL is back in friendly mode and the banner is printed.
   */
  reset(): void {
    this.resets += 1
    if (this.romDownload === 'until-reset') this.romDownload = null
    if (this.romDownload === 'stuck') {
      // BOOT0 still low: the ROM waits for a download again.
      this.mode = 'bootloader'
      this.rawLine = []
      this.friendlyLine = ''
      this.output(encoder.encode(ROM_DOWNLOAD_BANNER))
      return
    }
    if (!this.deafForever) this.deaf = false
    this.mode = 'friendly'
    this.rawLine = []
    this.friendlyLine = ''
    this.lastByte = -1
    this.helpersInstalled = false
    this.openWrite = null
    if (!this.deaf && this.micropython) this.output(encoder.encode(this.bootBanner))
  }

  /** MicroPython was installed (through the board's interface chip): the board restarts and answers as one. */
  installMicropython(): void {
    this.micropython = true
    this.chatter = null
    this.reset()
  }

  /** The port was opened: a chip in download mode shows its ROM banner, as the open's line transitions reset it. */
  portOpened(): void {
    if (this.romDownload) this.output(encoder.encode(ROM_DOWNLOAD_BANNER))
  }

  receive(bytes: Uint8Array): void {
    if (!this.micropython || this.deaf) return
    for (const byte of bytes) {
      this.receiveByte(byte)
      this.lastByte = byte
    }
  }

  private send(text: string | Uint8Array): void {
    if (this.mode === 'bootloader') return
    this.output(typeof text === 'string' ? encoder.encode(text) : text)
  }

  private receiveByte(c: number): void {
    switch (this.mode) {
      case 'friendly':
        this.friendlyByte(c)
        break
      case 'raw':
        this.rawByte(c)
        break
      case 'rawpaste':
        this.rawPasteByte(c)
        break
      case 'bootloader':
        break
    }
  }

  private friendlyByte(c: number): void {
    if (c === 0x01) {
      this.mode = 'raw'
      this.rawLine = []
      this.send(`${RAW_BANNER}>`)
    } else if (c === 0x03) {
      this.friendlyLine = ''
      this.send('\r\n>>> ')
    } else if (c === 0x04) {
      this.softReboot()
    } else if (c === 0x0d || c === 0x0a) {
      if (c === 0x0a && this.lastByte === 0x0d) return
      this.send('\r\n')
      const line = this.friendlyLine
      this.friendlyLine = ''
      const stderr = this.execute(line)
      if (stderr) this.send(stderr)
      this.send('>>> ')
    } else if (c === 0x02 || c === 0x05) {
      // Ctrl-B redraws the prompt; paste mode (Ctrl-E) is not emulated.
      if (c === 0x02) this.send('\r\n>>> ')
    } else if (c >= 0x20) {
      this.friendlyLine += String.fromCharCode(c)
      this.send(String.fromCharCode(c))
    }
  }

  private rawByte(c: number): void {
    if (c === 0x01) {
      if (this.rawLine.length === 2 && this.rawLine[0] === 0x05 && this.rawPaste !== false) {
        this.rawLine = []
        if (this.rawPaste === 'refused') {
          this.send('R\x00')
          this.send('>')
          return
        }
        this.stats.rawPasteEntries++
        this.windowRemain = this.rawPasteWindow
        this.mode = 'rawpaste'
        this.send(new Uint8Array([0x52, 0x01, this.rawPasteWindow & 0xff, (this.rawPasteWindow >> 8) & 0xff, 0x01]))
        return
      }
      this.rawLine = []
      this.send(`${RAW_BANNER}>`)
    } else if (c === 0x02) {
      this.rawLine = []
      this.mode = 'friendly'
      this.send('\r\n')
      this.send(this.friendlyBanner)
      this.send('>>> ')
    } else if (c === 0x03) {
      this.rawLine = []
    } else if (c === 0x04) {
      this.send('OK')
      if (this.rawLine.length === 0) {
        this.send('\r\n')
        this.softReboot()
        return
      }
      const code = decoder.decode(new Uint8Array(this.rawLine))
      this.rawLine = []
      this.runAndReport(code)
    } else {
      this.rawLine.push(c)
    }
  }

  private rawPasteByte(c: number): void {
    if (c === 0x03 || c === 0x04) {
      this.send('\x04')
      this.mode = 'raw'
      const code = decoder.decode(new Uint8Array(this.rawLine))
      this.rawLine = []
      if (c === 0x03) {
        this.send(`\x04${this.traceback('KeyboardInterrupt', '')}\x04`)
        this.send('>')
        return
      }
      this.runAndReport(code)
      return
    }
    this.rawLine.push(c)
    if (--this.windowRemain === 0) {
      this.stats.acks++
      this.windowRemain = this.rawPasteWindow
      this.send('\x01')
    }
  }

  private runAndReport(code: string): void {
    const stderr = this.execute(code)
    this.send('\x04')
    if (stderr) this.send(stderr)
    this.send('\x04')
    this.send('>')
  }

  private softReboot(): void {
    this.stats.softReboots++
    this.helpersInstalled = false
    this.openWrite = null
    this.friendlyLine = ''
    this.rawLine = []
    this.send('MPY: soft reboot\r\n')
    if (this.mode === 'friendly') {
      const main = this.readText('/main.py')
      if (main !== undefined) {
        this.mainRuns++
        const stderr = this.execute(main)
        if (stderr) this.send(stderr)
      }
      this.send(this.friendlyBanner)
      this.send('>>> ')
    } else {
      this.send(`${RAW_BANNER}>`)
    }
  }

  // ---- the "interpreter" ----

  private traceback(type: string, message: string, line = 1): string {
    return `Traceback (most recent call last):\r\n  File "<stdin>", line ${line}, in <module>\r\n${type}: ${message}\r\n`
  }

  /**
   * "Run" a program: stdout is sent as it is produced, the traceback (if any) is returned.
   * @param code The source.
   * @returns The traceback text, or an empty string.
   */
  execute(code: string): string {
    this.stats.execs++
    if (this.mode === 'bootloader') return ''
    if (code.includes('def _dl_')) {
      if (this.flat && /^import .*\bbinascii\b/m.test(code)) {
        return this.traceback('ImportError', "no module named 'binascii'", 1)
      }
      this.helpersInstalled = true
      return ''
    }
    const lines = code.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trimEnd()
      if (line.length === 0 || line.startsWith('#') || /^\s/.test(line)) continue
      try {
        this.statement(line)
        if ((this.mode as FakeBoardMode) === 'bootloader') return ''
      } catch (error) {
        if (error instanceof PyError) return this.traceback(error.type, error.message, i + 1)
        throw error
      }
    }
    return ''
  }

  private statement(line: string): void {
    let match: RegExpExecArray | null
    if ((match = /^import\s+(.+)$/.exec(line)) !== null) {
      for (const name of match[1].split(',').map((n) => n.trim())) {
        const known =
          (KNOWN_MODULES.has(name) && !(this.flat && FLAT_MISSING_MODULES.has(name))) ||
          (name === 'spotpear_board' && this.boardInfo !== null) ||
          this.modules.has(name)
        if (!known) throw new PyError('ImportError', `no module named '${name}'`)
      }
      return
    }
    if (line === '_dl_r=spotpear_board.info()') {
      if (this.boardInfo === null) throw new PyError('NameError', "name 'spotpear_board' isn't defined")
      return
    }
    if ((match = /^for (\w+) in spotpear_board\.api_lines\(\): print\(\1\)$/.exec(line)) !== null) {
      if (this.boardInfo === null) throw new PyError('NameError', "name 'spotpear_board' isn't defined")
      if (this.boardApi === null || !this.boardApiLines) {
        throw new PyError('AttributeError', "'module' object has no attribute 'api_lines'")
      }
      // Like the firmware: the compact JSON in pieces of at most 120 characters, one per line.
      const text = JSON.stringify(this.boardApi)
      for (let i = 0; i < text.length; i += 120) this.send(`${text.slice(i, i + 120)}\r\n`)
      return
    }
    if ((match = /^print\((.*)\)$/.exec(line)) !== null) {
      this.send(`${this.evaluate(match[1].trim())}\r\n`)
      return
    }
    if ((match = /^_dl_(\w+)\((.*)\)$/.exec(line)) !== null) {
      if (!this.helpersInstalled) throw new PyError('NameError', `name '_dl_${match[1]}' isn't defined`)
      this.helper(match[1], parsePyArgs(match[2]))
      return
    }
    if ((match = /^raise\s+(\w+)(?:\((.*)\))?$/.exec(line)) !== null) {
      const args = match[2] ? parsePyArgs(match[2]) : []
      throw new PyError(match[1], args.length > 0 ? String(args[0]) : '')
    }
    if ((match = /^([A-Za-z_]\w*)\.([A-Za-z_]\w*)\((.*)\)$/.exec(line)) !== null && this.modules.has(match[1])) {
      const text = match[3].trim()
      const args = text === 'None' ? [null] : text ? parsePyArgs(text) : []
      this.calls.push({ module: match[1], name: match[2], args })
      return
    }
    if (line === 'machine.bootloader()') {
      this.bootloaderEntered = true
      this.mode = 'bootloader'
      return
    }
    if (line === 'pass' || /^[A-Za-z_]\w*\s*=/.test(line) || /^(time\.sleep|gc\.collect)\(/.test(line)) return
    const ident = /^[A-Za-z_]\w*/.exec(line)
    throw new PyError(
      ident ? 'NameError' : 'SyntaxError',
      ident ? `name '${ident[0]}' isn't defined` : 'invalid syntax',
    )
  }

  private evaluate(expression: string): string {
    if (expression === 'os.uname()') return this.unameRepr
    if (expression === 'os.uname().machine') return this.machine
    if (expression === 'os.uname().release') return this.release
    if (expression === "getattr(sys.implementation,'_mpy',getattr(sys.implementation,'mpy',None))") {
      return this.mpy === null ? 'None' : String(this.mpy)
    }
    if (expression === "getattr(sys.implementation,'version',None)") {
      const v = this.micropythonVersion
      if (v === null) return 'None'
      // From MicroPython 1.22 the tuple has a fourth item, the release level ('' for a release).
      return v[0] > 1 || v[1] >= 22 ? `(${v.join(', ')}, '')` : `(${v.join(', ')})`
    }
    // Like the firmware, `info()` returns a JSON line (a `str`); `json.dumps` of it double-encodes.
    if (expression === 'spotpear_board.info()' || expression === 'json.dumps(spotpear_board.info())') {
      if (this.boardInfo === null) throw new PyError('NameError', "name 'spotpear_board' isn't defined")
      const line = JSON.stringify(this.boardInfo)
      return expression.startsWith('json.dumps') ? JSON.stringify(line) : line
    }
    if (/^_dl_r if isinstance\(_dl_r,str\) else json\.dumps\(_dl_r\)$/.test(expression)) {
      return this.evaluate('spotpear_board.info()')
    }
    if (expression === 'spotpear_board.api()') {
      if (this.boardInfo === null) throw new PyError('NameError', "name 'spotpear_board' isn't defined")
      if (this.boardApi === null) throw new PyError('AttributeError', "'module' object has no attribute 'api'")
      return JSON.stringify(this.boardApi)
    }
    const probeCall = /^spotpear_board\.probe\((.*)\)$/.exec(expression)
    if (probeCall) {
      if (this.boardInfo === null) throw new PyError('NameError', "name 'spotpear_board' isn't defined")
      if (this.probe === null) throw new PyError('AttributeError', "'module' object has no attribute 'probe'")
      const [arg] = parsePyArgs(probeCall[1])
      return JSON.stringify(this.runProbe(typeof arg === 'string' ? arg : ''))
    }
    if (expression === '') return ''
    if (/^-?\d+$/.test(expression)) return expression
    if (/^b?['"]/.test(expression)) {
      const [value] = parsePyArgs(expression)
      return value instanceof Uint8Array ? decoder.decode(value) : String(value)
    }
    const ident = /^[A-Za-z_]\w*/.exec(expression)
    throw new PyError(
      ident ? 'NameError' : 'SyntaxError',
      ident ? `name '${ident[0]}' isn't defined` : 'invalid syntax',
    )
  }

  /**
   * Answer a probe request from the probe table the way `spotpear_board.probe_dict()` would.
   * @param requestJson The request as JSON text.
   * @returns The result object.
   */
  private runProbe(requestJson: string): Record<string, unknown> {
    const result: Record<string, unknown> = {}
    let request: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(requestJson)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
      request = parsed as Record<string, unknown>
    } catch {
      return { error: 'probe request must be a JSON object', ms: 1 }
    }
    this.probeRequests.push(request)
    const table = this.probe ?? {}
    if (Array.isArray(request.i2c)) {
      result.i2c = (request.i2c as { bus?: number; ids?: { addr: number; reg?: number; len?: number }[] }[]).map(
        (req) => {
          const bus = req.bus ?? 0
          const entry = table.i2c?.[bus]
          if (entry?.error) return { bus, addrs: [], ids: [], error: entry.error }
          const addrs = [...(entry?.addrs ?? [])].sort((a, b) => a - b)
          const ids = (req.ids ?? []).map((ident) => {
            const out: Record<string, unknown> = { addr: ident.addr, reg: ident.reg ?? null, value: null }
            if (!addrs.includes(ident.addr)) {
              out.error = 'no device'
            } else {
              const bytes = entry?.regs?.[ident.addr]?.[ident.reg ?? -1]
              if (bytes) out.value = bytes.slice(0, ident.len ?? 1)
              else out.error = 'ENODEV'
            }
            return out
          })
          return { bus, addrs, ids, error: null }
        },
      )
    }
    if (Array.isArray(request.onewire)) {
      result.onewire = (request.onewire as { pin: number }[]).map((req) => {
        const entry = table.onewire?.[req.pin]
        if (entry && !Array.isArray(entry)) return { pin: req.pin, roms: [], error: entry.error }
        return { pin: req.pin, roms: [...(entry ?? [])], error: null }
      })
    }
    if ('sd' in request) {
      result.sd = request.sd ? { present: false, error: 'no SD card support in this firmware' } : { present: false }
    }
    result.ms = 5
    return result
  }

  private helper(name: string, args: (string | number | Uint8Array)[]): void {
    const str = (i: number): string => String(args[i] ?? '')
    if (this.flat && FLAT_MISSING_HELPERS.has(name))
      throw new PyError('NameError', `name '_dl_${name}' isn't defined`)
    switch (name) {
      case 'ls': {
        const dir = normalizePath(str(0))
        if (!this.dirs.has(dir)) throw enoent()
        const prefix = dir === '/' ? '/' : `${dir}/`
        const names = new Set<string>()
        for (const d of this.dirs) if (d !== '/' && parentOf(d) === dir) names.add(baseOf(d))
        for (const f of this.files.keys()) if (parentOf(f) === dir) names.add(baseOf(f))
        for (const n of [...names].sort()) {
          const full = `${prefix}${n}`
          const file = this.files.get(full)
          this.send(`${file ? MODE_FILE : MODE_DIR} ${file ? file.length : 0} ${n}\r\n`)
        }
        return
      }
      case 'stat': {
        const p = normalizePath(str(0))
        const file = this.files.get(p)
        if (file) this.send(`${MODE_FILE} ${file.length} ${this.mtimeCounter}\r\n`)
        else if (this.dirs.has(p)) this.send(`${MODE_DIR} 0 ${this.mtimeCounter}\r\n`)
        else throw enoent()
        return
      }
      case 'r': {
        const file = this.files.get(normalizePath(str(0)))
        if (!file) throw enoent()
        const n = typeof args[1] === 'number' ? args[1] : this.flat ? 256 : 768
        for (let i = 0; i < file.length; i += n) {
          const piece = file.subarray(i, i + n)
          // without binascii the helper prints the bytes as hex digits
          this.send(
            `${this.flat ? [...piece].map((b) => b.toString(16).padStart(2, '0')).join('') : bytesToBase64(piece)}\r\n`,
          )
        }
        return
      }
      case 'wo': {
        const p = normalizePath(str(0))
        if (!this.dirs.has(parentOf(p))) throw enoent()
        if (this.flat) this.files.delete(p)
        this.openWrite = { path: p, chunks: [] }
        return
      }
      case 'w': {
        if (!this.openWrite) throw new PyError('NameError', "name '_dl_f' isn't defined")
        const chunk = args[0]
        const bytes = chunk instanceof Uint8Array ? chunk : encoder.encode(String(chunk))
        const pending = this.openWrite.chunks.reduce((n, c) => n + c.length, 0) + bytes.length
        if (this.usedBytes() + Math.ceil(pending / this.fsBlockSize) * this.fsBlockSize > this.fsTotal) {
          throw new PyError('OSError', '[Errno 28] ENOSPC')
        }
        this.openWrite.chunks.push(bytes)
        return
      }
      case 'wc': {
        if (!this.openWrite) throw new PyError('NameError', "name '_dl_f' isn't defined")
        const total = this.openWrite.chunks.reduce((n, c) => n + c.length, 0)
        const data = new Uint8Array(total)
        let at = 0
        for (const c of this.openWrite.chunks) {
          data.set(c, at)
          at += c.length
        }
        this.files.set(this.openWrite.path, data.subarray(0, Math.max(0, total - this.loseBytesOnClose)))
        this.loseBytesOnClose = 0
        this.mtimeCounter++
        this.openWrite = null
        return
      }
      case 'rm': {
        const p = normalizePath(str(0))
        if (this.files.delete(p)) return
        if (!this.dirs.has(p) || p === '/') throw enoent()
        for (const f of this.files.keys()) if (parentOf(f) === p) throw new PyError('OSError', '[Errno 39] ENOTEMPTY')
        for (const d of this.dirs)
          if (parentOf(d) === p && d !== p) throw new PyError('OSError', '[Errno 39] ENOTEMPTY')
        this.dirs.delete(p)
        return
      }
      case 'mkdir': {
        const p = normalizePath(str(0))
        if (this.dirs.has(p) || this.files.has(p)) throw new PyError('OSError', '[Errno 17] EEXIST')
        if (!this.dirs.has(parentOf(p))) throw enoent()
        this.dirs.add(p)
        return
      }
      case 'mv': {
        const from = normalizePath(str(0))
        const to = normalizePath(str(1))
        const file = this.files.get(from)
        if (!file) throw enoent()
        if (!this.dirs.has(parentOf(to))) throw enoent()
        if (!this.renameOverwrites && (this.files.has(to) || this.dirs.has(to))) {
          throw new PyError('OSError', '[Errno 17] EEXIST')
        }
        this.files.delete(from)
        this.files.set(to, file)
        return
      }
      case 'df': {
        this.send(`${this.fsTotal} ${Math.max(0, this.fsTotal - this.usedBytes())}\r\n`)
        return
      }
      default:
        throw new PyError('NameError', `name '_dl_${name}' isn't defined`)
    }
  }
}
