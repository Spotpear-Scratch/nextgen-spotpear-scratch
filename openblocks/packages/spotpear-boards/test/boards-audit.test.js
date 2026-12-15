/**
 * The CI gate of TODO 36: every block template of every bundled board (and of every bundled pack, against every
 * board it applies to) resolves against the board's frozen API (`boards/<id>/api.json`, staged by the firmware
 * build). A board with firmware must have an api.json; a demo board without firmware (example-blink) is skipped.
 * A board that runs someone else's MicroPython (the micro:bit) has an api.json written by hand from that
 * firmware's documentation, and its templates are held to it the same way.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  auditBlocks,
  driverModuleName,
  formatProblems,
  loadBundledBoards,
  loadBundledPacks,
  moduleFromPython,
  packAppliesToBoard,
} from '../src/index.ts'
import { BOARDS_DIR } from './helpers.js'

const boards = loadBundledBoards()
/** Demo boards that run another board's firmware: audited against that board's api.json. */
const SHARED_FIRMWARE = { 'example-blink': 'spotpear-c3-minitv-144' }
/** Boards whose api.json describes a MicroPython that is not SpotPear's, written by hand. */
const WRITTEN_BY_HAND = ['bbc-microbit']
const apiOf = (board) =>
  board.api ?? (SHARED_FIRMWARE[board.id] ? boards.find((b) => b.id === SHARED_FIRMWARE[board.id]).api : null)

describe('bundled boards against their api.json', () => {
  for (const board of boards) {
    const apiFile = path.join(BOARDS_DIR, board.id, 'api.json')
    // a board sharing another's images carries that board's firmware section (stage --shared-by) but no api.json
    const byHand = WRITTEN_BY_HAND.includes(board.id)
    const own = board.manifest.firmware?.apiVersion !== undefined && !SHARED_FIRMWARE[board.id]
    test(`${board.id}: ${byHand ? 'has an api.json written by hand' : own ? 'has an api.json' : SHARED_FIRMWARE[board.id] ? `runs the ${SHARED_FIRMWARE[board.id]} firmware` : 'has no firmware API'}`, () => {
      expect(fs.existsSync(apiFile)).toBe(own || byHand)
      expect(board.api === null).toBe(!own && !byHand)
      if (own) expect(board.api.apiVersion).toBe(board.manifest.firmware.apiVersion)
      // its firmware is its maker's, installed unchanged: it names no API version of ours
      if (byHand) expect(board.manifest.firmware?.apiVersion).toBeUndefined()
    })
    const api = apiOf(board)
    if (!api) continue
    test(`${board.id}: every block template resolves against the API`, () => {
      const problems = auditBlocks(board.blocks, api, {
        module: board.manifest.python.module,
        extra: board.manifest.python.setup ? { 'manifest.python.setup': board.manifest.python.setup } : {},
      })
      expect(formatProblems(problems)).toBe('')
    })
  }
})

describe('bundled packs against the boards they apply to', () => {
  for (const pack of loadBundledPacks()) {
    for (const board of boards) {
      const api = apiOf(board)
      if (!api || !packAppliesToBoard(pack.pack, board.id)) continue
      test(`${pack.id} on ${board.id}`, () => {
        const modules =
          pack.driver && pack.pack.driver
            ? { [driverModuleName(pack.pack.driver)]: moduleFromPython(pack.driver) }
            : {}
        const problems = auditBlocks(pack.blocks, api, { module: board.manifest.python.module, modules })
        expect(formatProblems(problems)).toBe('')
      })
    }
  }
})
