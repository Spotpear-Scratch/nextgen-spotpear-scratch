/**
 * The files under `boards/*`, resolved at build time (Vite `import.meta.glob`). Kept in a module of its own so
 * both the bundled-board index and the block-set resolver can read them without importing each other.
 */
import type { BoardManifest } from './types'

/** `boards/<id>/manifest.json`, keyed by path. */
export const manifestFiles = import.meta.glob<BoardManifest>('../boards/*/manifest.json', {
  eager: true,
  import: 'default',
})
/** `boards/<id>/blocks.json`, keyed by path (boards and shared block sets alike). */
export const blockFiles = import.meta.glob<unknown>('../boards/*/blocks.json', { eager: true, import: 'default' })
/** `boards/<id>/connection.svg` text (optional connection-modal illustration), keyed by path. */
export const connectionIconFiles = import.meta.glob<string>('../boards/*/connection.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
})
/** `boards/<id>/upgrades.json` (steps upgrading saved projects), keyed by path. */
export const upgradeFiles = import.meta.glob<unknown>('../boards/*/upgrades.json', { eager: true, import: 'default' })
/** `boards/<id>/api.json` (the frozen board API, staged by the firmware build), keyed by path. */
export const apiFiles = import.meta.glob<unknown>('../boards/*/api.json', { eager: true, import: 'default' })
/** `packs/<id>/pack.json`, keyed by path. */
export const packFiles = import.meta.glob<unknown>('../packs/*/pack.json', { eager: true, import: 'default' })
/** `packs/<id>/blocks.json`, keyed by path. */
export const packBlockFiles = import.meta.glob<unknown>('../packs/*/blocks.json', { eager: true, import: 'default' })
/** `packs/<id>/icon.svg` text, keyed by path. */
export const packIconFiles = import.meta.glob<string>('../packs/*/icon.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
})
/** `packs/<id>/*.py` text (the pack's driver module), keyed by path. */
export const packDriverFiles = import.meta.glob<string>('../packs/*/*.py', {
  eager: true,
  query: '?raw',
  import: 'default',
})
/** `compat/*.py` text: the driver importer's compatibility layer (docs/design-driver-import.md), keyed by path. */
export const compatFiles = import.meta.glob<string>('../compat/*.py', {
  eager: true,
  query: '?raw',
  import: 'default',
})
/** `compat/microbit/*.py` text: the micro:bit's versions of some of those modules (design-driver-import-microbit.md). */
export const compatMicrobitFiles = import.meta.glob<string>('../compat/microbit/*.py', {
  eager: true,
  query: '?raw',
  import: 'default',
})
/** `boards/<id>/icon.svg` text, keyed by path. */
export const iconFiles = import.meta.glob<string>('../boards/*/icon.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
})

/**
 * The folder name of a globbed path.
 * @param path - a glob key such as `../boards/<id>/blocks.json`
 * @returns the `<id>` segment
 */
export const folderOf = (path: string): string => path.split('/').slice(-2, -1)[0]

/**
 * The file of one folder from a glob result.
 * @param files - a glob result
 * @param folder - the folder id
 * @param name - the file name, for the error message
 * @returns the file's content
 * @throws {Error} when the folder has no such file
 */
export const pick = <T>(files: Record<string, T>, folder: string, name: string): T => {
  const key = Object.keys(files).find((path) => folderOf(path) === folder)
  if (key === undefined) throw new Error(`boards/${folder}: missing ${name}`)
  return files[key]
}

/**
 * The file of one folder from a glob result, or null when the folder has none.
 * @param files - a glob result
 * @param folder - the folder id
 * @returns the file's content or null
 */
export const pickOptional = <T>(files: Record<string, T>, folder: string): T | null => {
  const key = Object.keys(files).find((path) => folderOf(path) === folder)
  return key === undefined ? null : files[key]
}

/**
 * A named file of one folder from a glob result.
 * @param files - a glob result
 * @param folder - the folder id
 * @param name - the file name
 * @returns the file's content
 * @throws {Error} when the folder has no such file
 */
export const pickNamed = <T>(files: Record<string, T>, folder: string, name: string): T => {
  const key = Object.keys(files).find((path) => folderOf(path) === folder && path.endsWith(`/${name}`))
  if (key === undefined) throw new Error(`packs/${folder}: missing ${name}`)
  return files[key]
}

/**
 * The folders that are bundled packs.
 * @returns folder ids that have a `pack.json`, sorted
 */
export const packFolders = (): string[] => Object.keys(packFiles).map(folderOf).sort()

/**
 * The folders that are boards.
 * @returns folder ids that have a `manifest.json`, sorted
 */
export const boardFolders = (): string[] => Object.keys(manifestFiles).map(folderOf).sort()

/**
 * The folders that are shared block sets.
 * @returns folder ids that have a `blocks.json` but no `manifest.json`, sorted
 */
export const blockSetFolders = (): string[] => {
  const boards = new Set(boardFolders())
  return Object.keys(blockFiles)
    .map(folderOf)
    .filter((folder) => !boards.has(folder))
    .sort()
}
