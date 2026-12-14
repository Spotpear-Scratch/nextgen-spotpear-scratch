/**
 * Sprite costumes on the board: `/assets/sprites/<sprite>/<costume>.bin` (LVGL indexed images from
 * convert/indexed.ts) next to an `index.json` that keeps Scratch's costume order and a hash per file, so a
 * later upload writes only what changed. The firmware's `spotpear_sprites` reads the same layout. The stage's
 * backdrops travel the same way to `/assets/backdrops/` (one directory, the same index; design decision 11).
 *
 *   {"costumes": [{"name": "costume1", "file": "costume1.bin", "hash": "3f2a..."}, ...]}
 */
import type { Files } from './files'

export const SPRITE_ROOT = '/assets/sprites'
export const BACKDROP_ROOT = '/assets/backdrops'
export const SPRITE_INDEX_FILE = 'index.json'
/** The `name` of the bundle that carries the stage's backdrops (`backdropBundle`). */
export const BACKDROP_BUNDLE_NAME = 'backdrops'

export interface SpriteCostumeFile {
  /** Scratch's costume name. */
  name: string
  /** File name inside the sprite's directory. */
  file: string
  bytes: Uint8Array
  /** FNV-1a 32-bit hash of `bytes`, hex. */
  hash: string
}

export interface SpriteBundle {
  /** Scratch's sprite name, as programs refer to it. */
  name: string
  /** Directory under `root`: `safeName(name)`. */
  dir: string
  /** The directory `dir` lives in; `SPRITE_ROOT` when absent. */
  root?: string
  costumes: SpriteCostumeFile[]
}

export interface UploadSpritesOptions {
  abortSignal?: AbortSignal
  onProgress?: (message: string) => void
  /** Bytes of the file being written: its path, bytes so far and its size (the upload dialog's bar). */
  onBytes?: (path: string, written: number, total: number) => void
}

export interface UploadSpritesResult {
  written: number
  skipped: number
  removed: number
}

/**
 * The directory or file stem for a Scratch name: ASCII letters, digits, `_` and `-` kept, anything else
 * `_`, at most 32 characters, never empty. The firmware applies the same rule (`spotpear_sprites.safe_name`).
 * @param name A sprite or costume name.
 * @returns The name as the board's file system stores it.
 */
export function safeName(name: string): string {
  const out = String(name)
    .slice(0, 32)
    .replace(/[^A-Za-z0-9_-]/g, '_')
  return out || '_'
}

/**
 * FNV-1a 32-bit hash of some bytes, as 8 hex digits.
 * @param bytes The data.
 * @returns The hash.
 */
export function fnv1a32(bytes: Uint8Array): string {
  let hash = 0x811c9dc5
  for (const b of bytes) {
    hash ^= b
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/**
 * Build a bundle from a sprite's costumes in Scratch order; costume file names are made safe and unique.
 * @param name The sprite's name in the project.
 * @param costumes The converted costumes.
 * @returns The directory, the files and the index to upload.
 */
export function spriteBundle(name: string, costumes: { name: string; bytes: Uint8Array }[]): SpriteBundle {
  const taken = new Set<string>([SPRITE_INDEX_FILE])
  const files: SpriteCostumeFile[] = costumes.map((costume) => {
    const stem = safeName(costume.name)
    let file = `${stem}.bin`
    for (let n = 2; taken.has(file); n++) file = `${stem}-${n}.bin`
    taken.add(file)
    return { name: costume.name, file, bytes: costume.bytes, hash: fnv1a32(costume.bytes) }
  })
  return { name, dir: safeName(name), costumes: files }
}

/**
 * The bundle of the stage's backdrops, written to `BACKDROP_ROOT` itself (`/assets/backdrops/<file>.bin`).
 * @param backdrops The converted backdrops in Scratch order.
 * @returns The files and the index to upload under the backdrop root.
 */
export function backdropBundle(backdrops: { name: string; bytes: Uint8Array }[]): SpriteBundle {
  const bundle = spriteBundle(BACKDROP_BUNDLE_NAME, backdrops)
  const slash = BACKDROP_ROOT.lastIndexOf('/')
  return { ...bundle, root: BACKDROP_ROOT.slice(0, slash), dir: BACKDROP_ROOT.slice(slash + 1) }
}

/**
 * The `index.json` text of a bundle.
 * @param bundle A sprite or backdrop bundle.
 * @returns JSON, without the bytes.
 */
export function spriteIndexJson(bundle: SpriteBundle): string {
  return JSON.stringify({ costumes: bundle.costumes.map(({ name, file, hash }) => ({ name, file, hash })) })
}

interface IndexEntry {
  name?: string
  file?: string
  hash?: string
}

async function readIndex(files: Files, path: string): Promise<IndexEntry[]> {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(await files.read(path))) as { costumes?: IndexEntry[] }
    return Array.isArray(parsed.costumes) ? parsed.costumes : []
  } catch {
    return []
  }
}

async function ensureDir(files: Files, path: string): Promise<void> {
  try {
    await files.mkdir(path)
  } catch (error) {
    if (!(error as Error).message.includes('EEXIST')) throw error
  }
}

/**
 * Write sprite bundles to the board, skipping costume files whose hash the board's index already lists and
 * removing costume files the sprite no longer has.
 * @param files The board's file operations.
 * @param bundles The sprites to write.
 * @param options Abort signal and progress messages.
 * @returns Counts of files written, skipped and removed.
 */
export async function uploadSprites(
  files: Files,
  bundles: SpriteBundle[],
  options: UploadSpritesOptions = {},
): Promise<UploadSpritesResult> {
  const result: UploadSpritesResult = { written: 0, skipped: 0, removed: 0 }
  if (bundles.length === 0) return result
  const say = options.onProgress ?? (() => {})
  const aborted = (): boolean => options.abortSignal?.aborted === true
  await ensureDir(files, '/assets')
  const roots = new Set<string>()
  for (const bundle of bundles) {
    if (aborted()) return result
    const root = bundle.root ?? SPRITE_ROOT
    if (!roots.has(root)) {
      await ensureDir(files, root)
      roots.add(root)
    }
    const dir = `${root}/${bundle.dir}`
    await ensureDir(files, dir)
    const indexPath = `${dir}/${SPRITE_INDEX_FILE}`
    const existing = await readIndex(files, indexPath)
    const known = new Map(existing.map((entry) => [entry.file, entry.hash]))
    for (const costume of bundle.costumes) {
      if (aborted()) return result
      if (known.get(costume.file) === costume.hash) {
        result.skipped++
        continue
      }
      say(
        bundle.name === BACKDROP_BUNDLE_NAME && bundle.root !== undefined
          ? `Uploading backdrop ${costume.name} (${costume.bytes.length} bytes)...\n`
          : `Uploading sprite ${bundle.name} costume ${costume.name} (${costume.bytes.length} bytes)...\n`,
      )
      const costumePath = `${dir}/${costume.file}`
      await files.write(costumePath, costume.bytes, {
        abortSignal: options.abortSignal,
        onProgress: (n, total) => options.onBytes?.(costumePath, n, total),
      })
      result.written++
    }
    const wanted = new Set(bundle.costumes.map((c) => c.file))
    for (const entry of existing) {
      if (entry.file && !wanted.has(entry.file)) {
        try {
          await files.remove(`${dir}/${entry.file}`)
          result.removed++
        } catch {
          /* already gone */
        }
      }
    }
    const index = spriteIndexJson(bundle)
    if (JSON.stringify({ costumes: existing }) !== index) {
      await files.write(indexPath, index, { abortSignal: options.abortSignal })
    }
  }
  return result
}
