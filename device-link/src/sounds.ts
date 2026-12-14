/**
 * Project sounds on the board: `/assets/sounds/<name>.wav` (IMA ADPCM from convert/adpcm.ts) next to an
 * `index.json` that maps Scratch's sound names to files with a hash per file, so a later upload writes only
 * what changed. The layout is flat: the play blocks name a sound, not a sprite (docs/design-engines-and-
 * packs.md decision 18), and the firmware's `spotpear_sound` resolves a name through the same index.
 *
 *   {"sounds": [{"name": "Meow", "file": "Meow.wav", "hash": "3f2a..."}, ...]}
 */
import type { Files } from './files'
import { fnv1a32, safeName } from './sprites'

export const SOUND_ROOT = '/assets/sounds'
export const SOUND_INDEX_FILE = 'index.json'

export interface SoundFile {
  /** Scratch's sound name, as the play blocks refer to it. */
  name: string
  /** File name inside `SOUND_ROOT`. */
  file: string
  bytes: Uint8Array
  /** FNV-1a 32-bit hash of `bytes`, hex. */
  hash: string
}

export interface SoundBundle {
  sounds: SoundFile[]
}

export interface UploadSoundsOptions {
  abortSignal?: AbortSignal
  onProgress?: (message: string) => void
  /** Bytes of the file being written: its path, bytes so far and its size (the upload dialog's bar). */
  onBytes?: (path: string, written: number, total: number) => void
}

export interface UploadSoundsResult {
  written: number
  skipped: number
  removed: number
}

/**
 * Build the bundle from encoded sounds; file names are made safe and unique.
 * @param sounds Name and encoded WAV bytes of each sound the program plays, in project order.
 * @returns The bundle with safe, unique file names and hashes.
 */
export function soundBundle(sounds: { name: string; bytes: Uint8Array }[]): SoundBundle {
  const taken = new Set<string>([SOUND_INDEX_FILE])
  const files: SoundFile[] = sounds.map((sound) => {
    const stem = safeName(sound.name)
    let file = `${stem}.wav`
    for (let n = 2; taken.has(file); n++) file = `${stem}-${n}.wav`
    taken.add(file)
    return { name: sound.name, file, bytes: sound.bytes, hash: fnv1a32(sound.bytes) }
  })
  return { sounds: files }
}

/**
 * The `index.json` text of a bundle.
 * @param bundle A bundle from `soundBundle`.
 * @returns JSON, without the bytes.
 */
export function soundIndexJson(bundle: SoundBundle): string {
  return JSON.stringify({ sounds: bundle.sounds.map(({ name, file, hash }) => ({ name, file, hash })) })
}

interface IndexEntry {
  name?: string
  file?: string
  hash?: string
}

async function readIndex(files: Files, path: string): Promise<IndexEntry[]> {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(await files.read(path))) as { sounds?: IndexEntry[] }
    return Array.isArray(parsed.sounds) ? parsed.sounds : []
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
 * Write the bundle to the board, skipping files whose hash the board's index already lists and removing
 * sound files the project no longer plays.
 * @param files The board's file operations.
 * @param bundle The sounds to write.
 * @param options Abort signal and progress messages.
 * @returns Counts of files written, skipped and removed.
 */
export async function uploadSounds(
  files: Files,
  bundle: SoundBundle,
  options: UploadSoundsOptions = {},
): Promise<UploadSoundsResult> {
  const result: UploadSoundsResult = { written: 0, skipped: 0, removed: 0 }
  if (bundle.sounds.length === 0) return result
  const say = options.onProgress ?? (() => {})
  const aborted = (): boolean => options.abortSignal?.aborted === true
  await ensureDir(files, '/assets')
  await ensureDir(files, SOUND_ROOT)
  const indexPath = `${SOUND_ROOT}/${SOUND_INDEX_FILE}`
  const existing = await readIndex(files, indexPath)
  const known = new Map(existing.map((entry) => [entry.file, entry.hash]))
  for (const sound of bundle.sounds) {
    if (aborted()) return result
    if (known.get(sound.file) === sound.hash) {
      result.skipped++
      continue
    }
    say(`Uploading sound ${sound.name} (${sound.bytes.length} bytes)...\n`)
    const soundPath = `${SOUND_ROOT}/${sound.file}`
    await files.write(soundPath, sound.bytes, {
      abortSignal: options.abortSignal,
      onProgress: (n, total) => options.onBytes?.(soundPath, n, total),
    })
    result.written++
  }
  const wanted = new Set(bundle.sounds.map((s) => s.file))
  for (const entry of existing) {
    if (entry.file && !wanted.has(entry.file)) {
      try {
        await files.remove(`${SOUND_ROOT}/${entry.file}`)
        result.removed++
      } catch {
        /* already gone */
      }
    }
  }
  const index = soundIndexJson(bundle)
  if (JSON.stringify({ sounds: existing }) !== index) {
    await files.write(indexPath, index, { abortSignal: options.abortSignal })
  }
  return result
}
