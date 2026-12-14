/*
 * mpremote-style file operations over the raw REPL. A small helper preamble (`_dl_*` functions) is
 * installed once per board namespace so every operation is a single `exec()`.
 */
import { pyBytes, pyStr } from './py'
import type { Repl } from './repl'

/**
 * A listing with every name once. MicroPython lists the root's mount points and the root file system's own
 * entries, so a file system mounted over a directory of the same name (`/assets` on the S3 boards before
 * their boot script stopped creating the directory) shows up twice; the first entry (the mount) wins.
 * @param entries A directory listing.
 * @returns The entries without repeated names, in order.
 */
export function uniqueEntries(entries: FileEntry[]): FileEntry[] {
  const seen = new Set<string>()
  return entries.filter((entry) => {
    if (seen.has(entry.name)) return false
    seen.add(entry.name)
    return true
  })
}

/** The helper functions installed on the board. Output formats are parsed by the methods below. */
export const DL_PREAMBLE = [
  'import os,binascii',
  'def _dl_ls(p):',
  ' for n in os.listdir(p):',
  "  s=os.stat((p.rstrip('/')+'/'+n) if p else n)",
  '  print(s[0],s[6],n)',
  'def _dl_stat(p):',
  ' s=os.stat(p)',
  ' print(s[0],s[6],s[8])',
  'def _dl_r(p,n=768):',
  " f=open(p,'rb')",
  ' while 1:',
  '  b=f.read(n)',
  '  if not b:break',
  '  print(binascii.b2a_base64(b).decode().rstrip())',
  ' f.close()',
  'def _dl_wo(p):',
  ' global _dl_f',
  " _dl_f=open(p,'wb')",
  'def _dl_w(b):',
  ' _dl_f.write(b)',
  'def _dl_wc():',
  ' _dl_f.close()',
  'def _dl_rm(p):',
  ' try:os.remove(p)',
  ' except OSError:os.rmdir(p)',
  'def _dl_mkdir(p):',
  ' os.mkdir(p)',
  'def _dl_mv(a,b):',
  ' os.rename(a,b)',
  "def _dl_df(p='/'):",
  ' s=os.statvfs(p)',
  ' print(s[1]*s[2],s[1]*s[3])',
  '',
].join('\r\n')

/**
 * The helpers for a board whose MicroPython has no `binascii` and a filesystem without folders, `os.stat`,
 * `os.rename` and `os.statvfs` (the BBC micro:bit: `os` is `listdir`, `remove`, `size`, `uname`). The same names
 * and output formats as `DL_PREAMBLE` where the board can do the thing at all; a file is read as hex digits.
 */
export const DL_FLAT_PREAMBLE = [
  'import os',
  'def _dl_ls(p):',
  ' for n in os.listdir():',
  '  print(32768,os.size(n),n)',
  'def _dl_stat(p):',
  ' print(32768,os.size(p),0)',
  'def _dl_r(p,n=256):',
  " f=open(p,'rb')",
  ' while 1:',
  '  b=f.read(n)',
  '  if not b:break',
  "  print(''.join('%02x'%c for c in b))",
  ' f.close()',
  'def _dl_wo(p):',
  ' global _dl_f',
  " _dl_f=open(p,'wb')",
  'def _dl_w(b):',
  ' _dl_f.write(b)',
  'def _dl_wc():',
  ' _dl_f.close()',
  'def _dl_rm(p):',
  ' os.remove(p)',
  '',
].join('\r\n')

const MODE_DIR = 0x4000

export interface FileEntry {
  name: string
  size: number
  isDir: boolean
}

export interface FileStat {
  size: number
  isDir: boolean
  mtime: number
}

export interface WriteOptions {
  /** Called after every chunk with the bytes written so far. */
  onProgress?: (written: number, total: number) => void
  /** Bytes per `exec()`; each chunk is one flow-controlled raw-paste transfer. Default 4096. */
  chunkSize?: number
  abortSignal?: AbortSignal
  timeoutMs?: number
}

export interface Statvfs {
  total: number
  free: number
}

export interface FilesOptions {
  /** The board's filesystem has no folders and its MicroPython no `binascii` (the micro:bit). Default false. */
  flat?: boolean
}

/** Asked of a filesystem without folders: a path inside a folder, a folder to make, a rename. */
export class FlatFilesystemError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FlatFilesystemError'
  }
}

/**
 * Decode what the flat `_dl_r` helper prints: two hex digits per byte.
 * @param text The digits, whitespace already removed.
 * @returns The file's contents.
 */
export function hexToBytes(text: string): Uint8Array {
  if (text.length % 2 !== 0 || /[^0-9a-fA-F]/.test(text)) throw new Error('Invalid hex digits from the board')
  const out = new Uint8Array(text.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16)
  return out
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/**
 * Decode base64 without relying on `atob` / `Buffer`.
 * @param text Base64 text (whitespace already removed).
 * @returns The decoded bytes.
 */
export function base64ToBytes(text: string): Uint8Array {
  const clean = text.replace(/=+$/, '')
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4))
  let bits = 0
  let acc = 0
  let n = 0
  for (const ch of clean) {
    const value = BASE64.indexOf(ch)
    if (value < 0) throw new Error(`Invalid base64 character ${JSON.stringify(ch)}`)
    acc = (acc << 6) | value
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out[n++] = (acc >> bits) & 0xff
    }
  }
  return out.subarray(0, n)
}

/**
 * Encode bytes as base64 without relying on `btoa` / `Buffer`.
 * @param bytes Binary data.
 * @returns Base64 text.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0
    out += BASE64[a >> 2] + BASE64[((a & 3) << 4) | (b >> 4)]
    out += i + 1 < bytes.length ? BASE64[((b & 15) << 2) | (c >> 6)] : '='
    out += i + 2 < bytes.length ? BASE64[c & 63] : '='
  }
  return out
}

export class Files {
  readonly repl: Repl
  readonly flat: boolean
  private installedEpoch = -1

  constructor(repl: Repl, options: FilesOptions = {}) {
    this.repl = repl
    this.flat = options.flat ?? false
  }

  /**
   * The path as the board takes it. A filesystem without folders names its files without a leading slash.
   * @param path A path as the caller wrote it.
   * @returns The path to send.
   */
  private pathOf(path: string): string {
    if (!this.flat) return path
    const name = path.replace(/^\/+/, '')
    if (name.includes('/')) throw new FlatFilesystemError(`This board has no folders: ${path}`)
    return name
  }

  /** Install the helper preamble unless this board namespace already has it. */
  async ensureHelpers(): Promise<void> {
    if (this.installedEpoch === this.repl.namespaceEpoch) return
    await this.repl.exec(this.flat ? DL_FLAT_PREAMBLE : DL_PREAMBLE)
    this.installedEpoch = this.repl.namespaceEpoch
  }

  /**
   * List a directory.
   * @param path Directory path. Default the root.
   * @returns Its entries.
   */
  async ls(path = '/'): Promise<FileEntry[]> {
    const dir = this.pathOf(path)
    if (this.flat && dir !== '') throw new FlatFilesystemError(`This board has no folders: ${path}`)
    const stdout = await this.call(`_dl_ls(${pyStr(dir)})`)
    return uniqueEntries(
      stdout
        .split(/\r?\n/)
        .filter((line) => line.length > 0)
        .map((line) => {
          const [mode, size, ...name] = line.split(' ')
          return { name: name.join(' '), size: parseInt(size, 10), isDir: (parseInt(mode, 10) & MODE_DIR) !== 0 }
        }),
    )
  }

  /**
   * Stat a path.
   * @param path File or directory.
   * @returns Size, kind and modification time.
   */
  async stat(path: string): Promise<FileStat> {
    const stdout = await this.call(`_dl_stat(${pyStr(this.pathOf(path))})`)
    const [mode, size, mtime] = stdout
      .trim()
      .split(' ')
      .map((v) => parseInt(v, 10))
    return { size, isDir: (mode & MODE_DIR) !== 0, mtime }
  }

  /**
   * Read a whole file (the board prints it as base64 lines; as hex digits on a flat filesystem).
   * @param path File path.
   * @returns Its contents.
   */
  async read(path: string): Promise<Uint8Array> {
    const stdout = await this.call(`_dl_r(${pyStr(this.pathOf(path))})`)
    const text = stdout.replace(/\s+/g, '')
    return this.flat ? hexToBytes(text) : base64ToBytes(text)
  }

  /**
   * Write a file in raw-paste chunks.
   * @param path File path.
   * @param data Contents (text is UTF-8 encoded).
   * @param options Progress, chunk size, abort.
   * @returns Bytes written (less than the total when aborted).
   */
  async write(path: string, data: Uint8Array | string, options: WriteOptions = {}): Promise<number> {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    const chunkSize = options.chunkSize ?? 4096
    const timeoutMs = options.timeoutMs
    const target = this.pathOf(path)
    await this.ensureHelpers()
    await this.repl.exec(`_dl_wo(${pyStr(target)})`, { timeoutMs })
    let written = 0
    try {
      while (written < bytes.length) {
        if (options.abortSignal?.aborted) break
        const chunk = bytes.subarray(written, Math.min(written + chunkSize, bytes.length))
        await this.repl.exec(`_dl_w(${pyBytes(chunk)})`, { timeoutMs })
        written += chunk.length
        options.onProgress?.(written, bytes.length)
      }
    } finally {
      await this.repl.exec('_dl_wc()', { timeoutMs })
    }
    return written
  }

  /**
   * Remove a file or an empty directory.
   * @param path What to remove.
   */
  async remove(path: string): Promise<void> {
    await this.call(`_dl_rm(${pyStr(this.pathOf(path))})`)
  }

  /**
   * Create a directory.
   * @param path Where to create it.
   */
  async mkdir(path: string): Promise<void> {
    if (this.flat) throw new FlatFilesystemError(`This board has no folders: ${path}`)
    await this.call(`_dl_mkdir(${pyStr(path)})`)
  }

  /**
   * Rename (move) a path.
   * @param from Current path.
   * @param to New path.
   */
  async rename(from: string, to: string): Promise<void> {
    if (this.flat) throw new FlatFilesystemError('This board cannot rename a file')
    await this.call(`_dl_mv(${pyStr(from)},${pyStr(to)})`)
  }

  /**
   * Size of the filesystem holding a path (the S3 boards mount a second one at `/assets`).
   * @param path A path on the filesystem to measure. Default the root.
   * @returns Total and free bytes.
   */
  async statvfs(path = '/'): Promise<Statvfs> {
    if (this.flat) throw new FlatFilesystemError('This board does not say how much room it has')
    const stdout = await this.call(`_dl_df(${pyStr(path)})`)
    const [total, free] = stdout
      .trim()
      .split(' ')
      .map((v) => parseInt(v, 10))
    return { total, free }
  }

  private async call(expression: string): Promise<string> {
    await this.ensureHelpers()
    return (await this.repl.exec(`${expression}\r\n`)).stdout
  }
}
