/**
 * Every board's demo projects (`boards/<id>/demos/*.sb3`) are stored the way the editor stores them: each opcode is
 * one the board (or core Scratch) defines, and a menu argument whose menu does not accept reporters is a field on
 * its block, never an input holding a menu shadow. Found at the bench (2026-12-13): the BOX's `engines.sb3` kept
 * UART TX / RX and the PWM pin as menu shadows; the editor ignored them and fell back to the menus' first pin
 * (`enable_uart(1, 1, 1, 115200)`: TX and RX on the same pad, an error on the board).
 */
import fs from 'node:fs'
import path from 'node:path'
import JSZip from 'jszip'
import { describe, expect, test } from 'vitest'
import { getBundledBoard } from '../src/index.ts'
import { BOARDS_DIR } from './helpers.js'

const CORE_PREFIXES = [
  'control_',
  'operator_',
  'data_',
  'procedures_',
  'argument_reporter_',
  'math_',
  'event_',
  'looks_',
]
const CORE_TYPES = new Set(['text', 'colour_picker', 'matrix', 'matrix16x16'])
const isCore = (opcode) => CORE_TYPES.has(opcode) || CORE_PREFIXES.some((prefix) => opcode.startsWith(prefix))

/**
 * The board's blocks by opcode, with the menus each argument uses, and the menu shadows the editor makes.
 * @param {object} board - a bundled board
 * @returns {{blocks: Map<string, object>, shadows: Set<string>, hats: Set<string>}} what a demo may contain
 */
const definitions = (board) => {
  const deviceId = board.manifest.deviceId
  const blocks = new Map()
  const shadows = new Set()
  for (const category of board.blocks.categories) {
    for (const block of category.blocks) {
      if (block === '---') continue
      blocks.set(`${deviceId}_${category.id}_${block.opcode}`, { block, menus: category.menus ?? {} })
    }
    for (const [name, menu] of Object.entries(category.menus ?? {})) {
      if (menu.acceptReporters) shadows.add(`${deviceId}_${category.id}_menu_${name}`)
    }
  }
  const hats = new Set((board.blocks.hats ?? []).map((hat) => hat.opcode))
  return { blocks, shadows, hats }
}

const boardsWithDemos = fs
  .readdirSync(BOARDS_DIR)
  .filter((id) => fs.existsSync(path.join(BOARDS_DIR, id, 'demos')))
  .sort()

describe('demo projects are stored as the editor stores them', () => {
  for (const boardId of boardsWithDemos) {
    const dir = path.join(BOARDS_DIR, boardId, 'demos')
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.sb3'))
      .sort()
    for (const file of files) {
      test(`${boardId}/${file}`, async () => {
        const board = getBundledBoard(boardId)
        const { blocks, shadows, hats } = definitions(board)
        const zip = await JSZip.loadAsync(fs.readFileSync(path.join(dir, file)))
        const project = JSON.parse(await zip.file('project.json').async('string'))
        const problems = []
        for (const target of project.targets) {
          for (const stored of Object.values(target.blocks)) {
            if (!stored || typeof stored !== 'object' || !stored.opcode) continue
            const { opcode } = stored
            const known = blocks.get(opcode)
            if (!known && !shadows.has(opcode) && !hats.has(opcode) && !isCore(opcode)) {
              problems.push(`${opcode}: not a block of ${boardId}`)
              continue
            }
            if (!known) continue
            for (const [name, arg] of Object.entries(known.block.arguments ?? {})) {
              if (arg.menu === undefined) continue
              const menu = known.menus[arg.menu]
              if (!menu || menu.acceptReporters) continue
              if (stored.inputs?.[name])
                problems.push(`${opcode}.${name}: a menu shadow for the field menu ${arg.menu}`)
              if (!stored.fields?.[name])
                problems.push(`${opcode}.${name}: no field (the editor would use its first item)`)
            }
          }
        }
        expect(problems).toEqual([])
      })
    }
  }
})
