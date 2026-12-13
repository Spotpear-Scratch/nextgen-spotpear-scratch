import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getBundledBoard, toDeviceInfo } from '@spotpear/boards'
import * as ScratchBlocks from 'scratch-blocks'
import {
  convertDeviceInfo,
  defineDeviceBlocks,
  defineLegacyBlocks,
  prepareScratchBlocks,
} from './define-device-blocks.js'

export const HERE = path.dirname(fileURLToPath(import.meta.url))
export const FIXTURES_DIR = path.join(HERE, 'fixtures')
/** The sibling golden-reference harness that runs the OLD generator. */
export const LEGACY_HARNESS_DIR = path.resolve(HERE, '../../../tools/legacy-python-generator')

/** The OLD hard-coded device's getInfo() (openblock-vm's spotpear.js): the shape the OLD generator's blocks had. */
export const legacyDeviceInfo = JSON.parse(
  fs.readFileSync(path.join(FIXTURES_DIR, 'spotpear-device-info.json'), 'utf8'),
)
export const legacyDeviceCategories = convertDeviceInfo(legacyDeviceInfo, 'spotpear')
/** The C3 as the editor defines it today: from the bundled board data (pins are inputs since TODO 37). */
const c3Board = getBundledBoard('spotpear-c3-minitv-144')
export const deviceInfo = toDeviceInfo(c3Board.manifest, c3Board.blocks)
export const deviceCategories = convertDeviceInfo(deviceInfo, 'spotpear')

let blocksDefined = false

/**
 * Prepares scratch-blocks headlessly and defines every block the fixtures need.
 * @returns {object} the scratch-blocks namespace
 */
export function setupBlocks() {
  prepareScratchBlocks(ScratchBlocks)
  if (!blocksDefined) {
    blocksDefined = true
    defineLegacyBlocks(ScratchBlocks)
    defineDeviceBlocks(ScratchBlocks, deviceCategories)
  }
  return ScratchBlocks
}

/**
 * Loads XML text into a fresh headless workspace, runs `fn(workspace)`, disposes.
 * @param {string} xmlText serialized blocks to load
 * @param {(workspace: object) => unknown} fn callback that receives the loaded workspace
 * @returns {unknown} the value produced by the callback
 */
export function withWorkspace(xmlText, fn) {
  setupBlocks()
  const workspace = new ScratchBlocks.Workspace()
  try {
    const dom = ScratchBlocks.utils.xml.textToDom(xmlText)
    ScratchBlocks.Xml.domToWorkspace(dom, workspace)
    return fn(workspace)
  } finally {
    workspace.dispose()
  }
}

export const generate = (generator, xmlText) => withWorkspace(xmlText, (ws) => generator.workspaceToCode(ws))

/**
 * Wraps stacks in the `<xml>` envelope the GUI writes.
 * @param {string} inner the `<block>`/`<variables>` elements
 * @returns {string} a complete workspace XML document
 */
export const xml = (inner) => `<xml xmlns="http://www.w3.org/1999/xhtml">${inner}</xml>`
