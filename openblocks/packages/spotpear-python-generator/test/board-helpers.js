/**
 * Headless block definitions for any bundled board (the way `board-blocks.test.js` defines example-blink), plus
 * the Python API surface of the board firmware under `board-firmware/`, for tests that check every generated
 * call names a function that exists.
 */
import fs from 'node:fs'
import path from 'node:path'
import { getBundledBoard, toDeviceInfo, toScratchBlockDefinitions } from '@spotpear/boards'
import { createPythonGenerator } from '../src/index.ts'
import { convertDeviceInfo, defineDeviceBlocks } from './define-device-blocks.js'
import { HERE, setupBlocks } from './helpers.js'

/** `board-firmware/boards/<BOARD>/modules/` of the WS7 firmware tree (absent on a checkout without it). */
export const FIRMWARE_MODULES_DIR = path.resolve(
  HERE,
  '../../../../board-firmware/boards/SPOTPEARS3AMOLED143/modules',
)

const defined = new Set()

/**
 * Defines a bundled board's blocks (categories, menus, hats and shadows) on scratch-blocks, once.
 * @param {string} boardId - a bundled board folder id
 * @returns {{board: object, deviceId: string, categories: Array<object>, ScratchBlocks: object}} the board, its
 * device id, the converted categories (with palette XML per block) and the scratch-blocks namespace
 */
export function defineBoardHeadless(boardId) {
  const SB = setupBlocks()
  const board = getBundledBoard(boardId)
  const deviceId = board.manifest.deviceId
  const categories = convertDeviceInfo(toDeviceInfo(board.manifest, board.blocks), deviceId)
  if (!defined.has(boardId)) {
    defined.add(boardId)
    defineDeviceBlocks(SB, categories)
    for (const { type, json } of toScratchBlockDefinitions(board.blocks)) {
      // Shadows (bounded numbers, matrix16x16) are already defined by defineLegacyBlocks in a headless-friendly
      // form; only the hats are new.
      if (SB.Blocks[type]) continue
      SB.Blocks[type] = {
        init() {
          this.jsonInit(json)
        },
      }
    }
  }
  return { board, deviceId, categories, ScratchBlocks: SB }
}

/**
 * A generator with only that board installed (no C3), from the board's blocks.json and manifest.
 * @param {string} boardId - a bundled board folder id
 * @returns {object} a Python generator whose `forBlock` holds that board's handlers
 */
export function boardGenerator(boardId) {
  const { manifest, blocks } = getBundledBoard(boardId)
  return createPythonGenerator({ boards: [{ deviceId: manifest.deviceId, blocks, python: manifest.python }] })
}

/**
 * The names a MicroPython module defines at top level: `def name(` and `NAME = ...` assignments.
 * @param {string} file - path to a `.py` file
 * @returns {Set<string>} every function, class and module-level variable name
 */
export function pythonModuleNames(file) {
  const names = new Set()
  const text = fs.readFileSync(file, 'utf8')
  for (const m of text.matchAll(/^def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/gm)) names.add(m[1])
  for (const m of text.matchAll(/^class\s+([A-Za-z_][A-Za-z0-9_]*)\b/gm)) names.add(m[1])
  for (const m of text.matchAll(/^([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)) names.add(m[1])
  return names
}

/**
 * The firmware API of the AMOLED board: the names of `spotpear.py` plus, per frozen module, its names.
 * @returns {?{spotpear: Set<string>, modules: Map<string, Set<string>>}} null when the firmware tree is absent
 */
export function firmwareApi() {
  const spotpearFile = path.join(FIRMWARE_MODULES_DIR, 'spotpear.py')
  if (!fs.existsSync(spotpearFile)) return null
  const modules = new Map()
  for (const file of fs.readdirSync(FIRMWARE_MODULES_DIR)) {
    if (file.endsWith('.py')) modules.set(file.slice(0, -3), pythonModuleNames(path.join(FIRMWARE_MODULES_DIR, file)))
  }
  return { spotpear: modules.get('spotpear'), modules }
}

/** Keywords that can precede a parenthesis (`return (`, `if (`); not calls. */
const PYTHON_KEYWORDS = new Set([
  'return',
  'if',
  'elif',
  'while',
  'for',
  'and',
  'or',
  'not',
  'in',
  'is',
  'lambda',
  'else',
  'def',
  'with',
  'yield',
  'assert',
  'del',
  'raise',
  'except',
  'import',
  'from',
  'global',
  'print',
])
/** Python built-ins the templates and helper definitions may call without any import. */
export const PYTHON_BUILTINS = new Set(['int', 'str', 'bool', 'min', 'max', 'print', 'len', 'range', 'float'])
/** Modules of the firmware or of MicroPython whose members the templates call as `module.name(...)`. */
export const STDLIB_MODULES = { gc: new Set(['mem_free', 'mem_alloc', 'collect']) }

/**
 * Every `name(` and `module.name(` call in a piece of Python, plus bare ALL_CAPS names (constants).
 * Method calls on other objects (`obj.set_pos(`) are not API calls and are skipped.
 * @param {string} code - Python source
 * @returns {Array<{module: ?string, name: string}>} the calls, in order of appearance
 */
export function pythonCalls(code) {
  const calls = []
  // String literals are data (`print('BLE')`), not names.
  code = code.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''")
  for (const m of code.matchAll(/(?:\b([A-Za-z_][A-Za-z0-9_]*)\.)?\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) {
    if (m[1] === undefined && PYTHON_KEYWORDS.has(m[2])) continue
    calls.push({ module: m[1] ?? null, name: m[2] })
  }
  for (const m of code.matchAll(/(?<![.\w])([A-Z][A-Z0-9_]{2,})\b/g)) calls.push({ module: null, name: m[1] })
  return calls
}
