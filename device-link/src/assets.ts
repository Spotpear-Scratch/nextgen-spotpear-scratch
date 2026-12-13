/*
 * The flash asset store: a directory on the board (`/assets`, its own LittleFS partition on the S3 boards, a
 * plain directory on the C3's single FAT) holding converted costumes and sounds plus an `index.json` that
 * names them. Every write is a temporary file renamed into place, and the index is rewritten last, so a lost
 * connection never leaves an index pointing at a half-written file. Entries are de-duplicated by MD5: a
 * second asset with the same bytes shares the file.
 *
 * `index.json`:
 *   { "version": 1,
 *     "assets": [ { "name", "kind": "image"|"sound", "file", "width", "height",
 *                   "format": "rgb565"|"gif"|"wav", "bytes", "md5",
 *                   "source": { "scratchAssetId", "md5ext" } } ] }
 */
import { type Files, type WriteOptions } from './files'
import { md5Hex } from './flasher'
import { ReplError } from './repl'

export const ASSET_INDEX_VERSION = 1
export const DEFAULT_ASSET_ROOT = '/assets'
export const ASSET_INDEX_FILE = 'index.json'

export type AssetKind = 'image' | 'sound'
export type AssetFormat = 'rgb565' | 'gif' | 'wav'

export interface AssetSource {
  /** Scratch asset id (the MD5 of the original costume / sound file). */
  scratchAssetId?: string
  /** Scratch `md5ext`, e.g. `abc...def.svg`. */
  md5ext?: string
}

export interface AssetEntry {
  /** Display name, unique in the store; what the blocks' menus show. */
  name: string
  kind: AssetKind
  /** File name inside the store directory. */
  file: string
  width?: number
  height?: number
  format: AssetFormat
  /** Size of the file. */
  bytes: number
  /** MD5 of the file, lower-case hex. */
  md5: string
  source?: AssetSource
}

export interface AssetIndex {
  version: typeof ASSET_INDEX_VERSION
  assets: AssetEntry[]
}

/** What `put()` needs: the entry without the fields the store computes (`file` may be suggested). */
export interface NewAssetEntry {
  name: string
  kind: AssetKind
  format: AssetFormat
  width?: number
  height?: number
  source?: AssetSource
  file?: string
}

export interface PutOptions {
  onProgress?: (done: number, total: number) => void
  abortSignal?: AbortSignal
  chunkSize?: number
}

export interface AssetStoreOptions {
  /** Store directory. Default `/assets`. */
  root?: string
}

const EXTENSIONS: Record<AssetFormat, string> = { rgb565: 'bin', gif: 'gif', wav: 'wav' }
const MAX_BASENAME = 24

const isEnoent = (error: unknown): boolean => error instanceof ReplError && /ENOENT|Errno 2\b/.test(error.message)
const isEexist = (error: unknown): boolean => error instanceof ReplError && /EEXIST|Errno 17\b/.test(error.message)

/**
 * A store with nothing in it.
 * @returns An index of the current version with no entries.
 */
export function emptyIndex(): AssetIndex {
  return { version: ASSET_INDEX_VERSION, assets: [] }
}

/**
 * Parse and check an `index.json`.
 * @param text The file contents.
 * @returns The typed index; throws on a wrong version or a malformed entry.
 */
export function parseIndex(text: string): AssetIndex {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('index.json is not valid JSON')
  }
  if (typeof parsed !== 'object' || parsed === null) throw new Error('index.json is not an object')
  const index = parsed as { version?: unknown; assets?: unknown }
  if (index.version !== ASSET_INDEX_VERSION)
    throw new Error(`Unsupported index.json version ${String(index.version)}`)
  if (!Array.isArray(index.assets)) throw new Error('index.json has no assets list')
  for (const entry of index.assets as unknown[]) {
    const e = entry as { name?: unknown; file?: unknown } | null
    if (typeof e !== 'object' || e === null || typeof e.name !== 'string' || typeof e.file !== 'string') {
      throw new Error('index.json has a malformed asset entry')
    }
  }
  return { version: ASSET_INDEX_VERSION, assets: index.assets as AssetEntry[] }
}

/**
 * A file name for an asset: the display name reduced to `[A-Za-z0-9_-]`, shortened, plus the format's
 * extension; `taken` names get a numeric suffix.
 * @param name The display name to derive the file name from.
 * @param format Selects the extension (`.bin`, `.gif`, `.wav`).
 * @param taken File names already in the store, to avoid.
 * @returns A file name not in `taken`.
 */
export function assetFileName(name: string, format: AssetFormat, taken: Iterable<string> = []): string {
  const used = new Set(taken)
  let base = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, MAX_BASENAME)
  if (base.length === 0) base = format === 'wav' ? 'sound' : 'image'
  const ext = EXTENSIONS[format]
  let candidate = `${base}.${ext}`
  for (let n = 2; used.has(candidate); n++) candidate = `${base}-${n}.${ext}`
  return candidate
}

export class AssetStore {
  readonly files: Files
  readonly root: string
  private rootChecked = false

  constructor(files: Files, options: AssetStoreOptions = {}) {
    this.files = files
    this.root = (options.root ?? DEFAULT_ASSET_ROOT).replace(/\/+$/, '') || '/'
  }

  /**
   * Where a store file lives on the board.
   * @param file The file name from an index entry.
   * @returns The absolute path under the store root.
   */
  pathOf(file: string): string {
    return this.root === '/' ? `/${file}` : `${this.root}/${file}`
  }

  get indexPath(): string {
    return this.pathOf(ASSET_INDEX_FILE)
  }

  /** Create the store directory (and its parents) if it does not exist; checked once per store instance. */
  async ensureRoot(): Promise<void> {
    if (this.rootChecked || this.root === '/') return
    const parts = this.root.split('/').filter((p) => p.length > 0)
    for (let i = 1; i <= parts.length; i++) {
      const dir = `/${parts.slice(0, i).join('/')}`
      try {
        await this.files.stat(dir)
      } catch (error) {
        if (!isEnoent(error)) throw error
        await this.files.mkdir(dir)
      }
    }
    this.rootChecked = true
  }

  /**
   * Read `index.json`; a missing file is an empty store.
   * @returns The parsed index, or an empty one.
   */
  async readIndex(): Promise<AssetIndex> {
    await this.ensureRoot()
    let bytes: Uint8Array
    try {
      bytes = await this.files.read(this.indexPath)
    } catch (error) {
      if (isEnoent(error)) return emptyIndex()
      throw error
    }
    return parseIndex(new TextDecoder().decode(bytes))
  }

  /**
   * Replace `index.json` atomically (temporary file + rename).
   * @param index The index to write.
   */
  async writeIndex(index: AssetIndex): Promise<void> {
    await this.ensureRoot()
    const text = JSON.stringify({ version: ASSET_INDEX_VERSION, assets: index.assets }, null, 1)
    await this.replaceFile(this.indexPath, new TextEncoder().encode(text))
  }

  /**
   * Everything the index names.
   * @returns The index entries, in index order.
   */
  async list(): Promise<AssetEntry[]> {
    return (await this.readIndex()).assets
  }

  /**
   * Free and total bytes of the filesystem holding the store.
   * @returns `{ total, free }`.
   */
  async freeSpace(): Promise<{ total: number; free: number }> {
    await this.ensureRoot()
    try {
      return await this.files.statvfs(this.root)
    } catch {
      return this.files.statvfs('/')
    }
  }

  /**
   * Add or replace an asset. Same name and same bytes: nothing is written. Same bytes under another name:
   * the file is shared. Same name with new bytes: the new file is written first, then the index, then the
   * old file is dropped if nothing else refers to it.
   * @param entry Name, kind, format, size and source.
   * @param bytes The converted file.
   * @param options Progress and abort.
   * @returns The stored entry.
   */
  async put(entry: NewAssetEntry, bytes: Uint8Array, options: PutOptions = {}): Promise<AssetEntry> {
    if (!entry.name) throw new Error('An asset needs a name')
    const md5 = md5Hex(bytes)
    const index = await this.readIndex()
    const byName = index.assets.find((a) => a.name === entry.name)
    const byMd5 = index.assets.find((a) => a.md5 === md5)
    if (byName?.md5 === md5) {
      options.onProgress?.(bytes.length, bytes.length)
      return byName
    }
    const stored: AssetEntry = {
      name: entry.name,
      kind: entry.kind,
      file: '',
      format: entry.format,
      bytes: bytes.length,
      md5,
    }
    if (entry.width !== undefined) stored.width = entry.width
    if (entry.height !== undefined) stored.height = entry.height
    if (entry.source) stored.source = entry.source

    if (byMd5) {
      stored.file = byMd5.file
      options.onProgress?.(bytes.length, bytes.length)
    } else {
      const taken = index.assets.map((a) => a.file)
      taken.push(ASSET_INDEX_FILE)
      stored.file =
        entry.file && !taken.includes(entry.file) ? entry.file : assetFileName(entry.name, entry.format, taken)
      await this.replaceFile(this.pathOf(stored.file), bytes, {
        onProgress: options.onProgress,
        abortSignal: options.abortSignal,
        chunkSize: options.chunkSize,
      })
    }

    const assets = index.assets.filter((a) => a.name !== entry.name)
    assets.push(stored)
    await this.writeIndex({ version: ASSET_INDEX_VERSION, assets })
    if (byName?.file !== undefined && byName.file !== stored.file && !assets.some((a) => a.file === byName.file)) {
      await this.removeQuietly(this.pathOf(byName.file))
    }
    return stored
  }

  /**
   * Remove an asset: the index first (so it never names a missing file), then the file unless shared.
   * @param name The display name of the entry to drop; unknown names throw.
   */
  async remove(name: string): Promise<void> {
    const index = await this.readIndex()
    const entry = index.assets.find((a) => a.name === name)
    if (!entry) throw new Error(`No asset named ${JSON.stringify(name)}`)
    const assets = index.assets.filter((a) => a.name !== name)
    await this.writeIndex({ version: ASSET_INDEX_VERSION, assets })
    if (!assets.some((a) => a.file === entry.file)) await this.removeQuietly(this.pathOf(entry.file))
  }

  /**
   * Delete everything in the store directory (files, then empty subdirectories); the directory itself stays
   * since it is a mount point on the S3 boards.
   */
  async clear(): Promise<void> {
    await this.ensureRoot()
    await this.removeTree(this.root, false)
  }

  private async removeTree(dir: string, removeSelf: boolean): Promise<void> {
    const entries = await this.files.ls(dir)
    for (const entry of entries) {
      const path = dir === '/' ? `/${entry.name}` : `${dir}/${entry.name}`
      if (entry.isDir) await this.removeTree(path, true)
      else await this.files.remove(path)
    }
    if (removeSelf) await this.files.remove(dir)
  }

  /**
   * Write `path` through `path.tmp` and rename it into place; on failure the temporary file is removed and
   * whatever was at `path` is untouched.
   * @param path Destination.
   * @param bytes Contents.
   * @param options Write options (progress, abort, chunk size).
   */
  async replaceFile(path: string, bytes: Uint8Array, options: WriteOptions = {}): Promise<void> {
    const temp = `${path}.tmp`
    let written: number
    try {
      written = await this.files.write(temp, bytes, options)
      if (written < bytes.length)
        throw new Error(`Write of ${path} aborted after ${written} of ${bytes.length} bytes`)
    } catch (error) {
      await this.removeQuietly(temp)
      throw error
    }
    try {
      await this.files.rename(temp, path)
    } catch (error) {
      // FAT refuses to rename over an existing file; LittleFS replaces it.
      if (!isEexist(error)) {
        await this.removeQuietly(temp)
        throw error
      }
      await this.removeQuietly(path)
      await this.files.rename(temp, path)
    }
  }

  private async removeQuietly(path: string): Promise<void> {
    try {
      await this.files.remove(path)
    } catch (error) {
      if (!isEnoent(error)) throw error
    }
  }
}

export interface FactoryResetOptions extends AssetStoreOptions {
  /** The program file to delete. Default `main.py`. */
  program?: string
}

/**
 * Remove the user's program and empty the asset store, leaving the firmware and its partitions alone.
 * @param files File operations on the board.
 * @param options Store root and program name.
 * @returns Whether a program existed and how many assets the index named.
 */
export async function factoryReset(
  files: Files,
  options: FactoryResetOptions = {},
): Promise<{ program: boolean; assets: number }> {
  const program = options.program ?? '/main.py'
  let removedProgram = false
  try {
    await files.remove(program)
    removedProgram = true
  } catch (error) {
    if (!isEnoent(error)) throw error
  }
  const store = new AssetStore(files, options)
  const assets = (await store.list()).length
  await store.clear()
  return { program: removedProgram, assets }
}
