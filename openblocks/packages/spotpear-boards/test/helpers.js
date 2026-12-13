import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const HERE = path.dirname(fileURLToPath(import.meta.url))
export const BOARDS_DIR = path.resolve(HERE, '../boards')

/**
 * Deep copy, so a test can mutate one field of a good document.
 * @param {unknown} value - any JSON value
 * @returns {unknown} the copy
 */
export const clone = (value) => JSON.parse(JSON.stringify(value))

/**
 * Reads and parses `boards/<id>/<name>`, bypassing the bundled index.
 * @param {string} id - folder under `boards/`
 * @param {string} name - `manifest.json` or `blocks.json`
 * @returns {object} the parsed document
 */
export const readBoardFile = (id, name) => JSON.parse(fs.readFileSync(path.join(BOARDS_DIR, id, name), 'utf8'))

/**
 * The bundled C3 manifest, read from disk (independent of `loadBundledBoards`).
 * @returns {object} the manifest
 */
export const c3Manifest = () => readBoardFile('spotpear-c3-minitv-144', 'manifest.json')
/**
 * The bundled C3 blocks as every consumer sees them: the resolved catalogue (`common` spliced in). The snapshot
 * `test/fixtures/spotpear-c3-blocks.resolved.json` is regenerated whenever the C3 changes on purpose (last: the
 * retarget to the board's own API, TODO 37); `bundled.test.js` checks the board resolves to it.
 * @returns {object} the resolved block catalogue
 */
export const c3Blocks = () =>
  JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'spotpear-c3-blocks.resolved.json'), 'utf8'))
/**
 * The bundled C3 `blocks.json` as written (with `include` references), read from disk.
 * @returns {object} the block catalogue source
 */
export const c3BlocksSource = () => readBoardFile('spotpear-c3-minitv-144', 'blocks.json')
/**
 * The bundled `common` block set, read from disk.
 * @returns {object} the block catalogue
 */
export const commonBlocks = () => readBoardFile('common', 'blocks.json')

/**
 * Sets a value at a dotted path (`a.b[2].c`), creating nothing: the path must exist except for its last key.
 * @param {object} obj - root object
 * @param {string} dotted - the path
 * @param {unknown} value - the value to set (`undefined` deletes the key)
 * @returns {object} obj
 */
export const setAt = (obj, dotted, value) => {
  const keys = dotted.replace(/\[(\d+)]/g, '.$1').split('.')
  let target = obj
  for (const key of keys.slice(0, -1)) target = target[key]
  const last = keys[keys.length - 1]
  if (value === undefined) delete target[last]
  else target[last] = value
  return obj
}
