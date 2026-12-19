/**
 * Fetch the files a pack's `fetch` list names, each from its own repository at the pinned version, and refuse one
 * whose sha256 is not the one the pack was made for. Nothing fetched is run. A cache (the browser's IndexedDB, a
 * folder for the Node tools) keeps the files by sha256, so a file is downloaded once per machine and two packs that
 * share a file (Adafruit's BusDevice) share it there too.
 */
import type { PackFetch, PackFetchFile, PackFetchSource } from '@spotpear/boards'

/** Raised with a message meant for the user. */
export class DriverFetchError extends Error {
  readonly url: string
  constructor(message: string, url: string) {
    super(message)
    this.name = 'DriverFetchError'
    this.url = url
  }
}

/** Where fetched files are kept, by sha256. */
export interface DriverFileCache {
  get(sha256: string): Promise<string | null | undefined>
  put(sha256: string, text: string): Promise<void>
}

export interface FetchProgress {
  /** `start` before a file, `done` after it (from the cache or the network). */
  phase: 'start' | 'done'
  /** 1-based position of the file and how many there are. */
  index: number
  total: number
  file: PackFetchFile
  source: PackFetchSource
  /** Taken from the cache rather than downloaded (with `done`). */
  cached?: boolean
  /** The file's size (with `done`). */
  bytes?: number
}

export interface FetchFilesOptions {
  /** The fetch to use (`globalThis.fetch` when not given). */
  fetch?: typeof fetch
  cache?: DriverFileCache
  onProgress?: (progress: FetchProgress) => void
}

export interface FetchedFile {
  as: string
  text: string
  sha256: string
}

const MAX_FILE_BYTES = 1024 * 1024

/**
 * The sha256 of bytes as lower-case hex (WebCrypto: the browser's and Node's).
 * @param bytes - the content
 * @returns 64 hex digits
 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Fetch every file of a fetch list (one at a time, in its order).
 * @param list - `pack.fetch`
 * @param options - the fetch to use, the cache, a progress callback
 * @returns the files with their text, in the list's order
 * @throws {DriverFetchError} when a file cannot be fetched, is too large or is not the pinned one
 */
export async function fetchDriverFiles(list: PackFetch, options: FetchFilesOptions = {}): Promise<FetchedFile[]> {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis)
  const entries = list.sources.flatMap((source) => source.files.map((file) => ({ source, file })))
  const out: FetchedFile[] = []
  for (const [i, { source, file }] of entries.entries()) {
    const base = { index: i + 1, total: entries.length, file, source }
    options.onProgress?.({ ...base, phase: 'start' })
    const cached = options.cache ? await options.cache.get(file.sha256) : null
    if (typeof cached === 'string') {
      out.push({ as: file.as, text: cached, sha256: file.sha256 })
      options.onProgress?.({ ...base, phase: 'done', cached: true, bytes: new TextEncoder().encode(cached).length })
      continue
    }
    let response: Response
    try {
      response = await doFetch(file.url)
    } catch (e) {
      throw new DriverFetchError(
        `Could not reach ${new URL(file.url).host} for ${file.as}: ${(e as Error).message}`,
        file.url,
      )
    }
    if (!response.ok) {
      throw new DriverFetchError(`Could not fetch ${file.as} from ${file.url}: HTTP ${response.status}`, file.url)
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length > MAX_FILE_BYTES) throw new DriverFetchError(`${file.as} is larger than 1 MB.`, file.url)
    const sha256 = await sha256Hex(bytes)
    if (sha256 !== file.sha256) {
      throw new DriverFetchError(
        `The file at ${file.url} is not the one this pack was made for (sha256 ${sha256}, expected ${file.sha256}). ` +
          `${source.name} ${source.version} may have been changed upstream; the pack needs an update.`,
        file.url,
      )
    }
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    await options.cache?.put(sha256, text)
    out.push({ as: file.as, text, sha256 })
    options.onProgress?.({ ...base, phase: 'done', cached: false, bytes: bytes.length })
  }
  return out
}
