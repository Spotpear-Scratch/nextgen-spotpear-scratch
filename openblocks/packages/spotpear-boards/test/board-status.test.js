/**
 * Work-in-progress boards (`manifest.status: "wip"`, README "Work-in-progress boards"): the validator and the JSON
 * schema accept the flag and nothing else, and a bundled board marked so carries no firmware block, so the editor
 * never offers an image that has not run on the board. Also `display.monochrome`, which the dog's OLED needs.
 */
import fs from 'node:fs'
import path from 'node:path'
import Ajv2020 from 'ajv/dist/2020'
import { describe, expect, test } from 'vitest'
import { BOARD_STATUSES, loadBundledBoards, toFirmwareDescriptor, validateManifest } from '../src/index.ts'
import { BOARDS_DIR, c3Manifest, clone, readBoardFile } from './helpers.js'

const schema = new Ajv2020({ strict: false, allErrors: true }).compile(
  JSON.parse(fs.readFileSync(path.join(BOARDS_DIR, '../schema/manifest.schema.json'), 'utf8')),
)
const paths = (manifest) => validateManifest(manifest).errors.map((e) => e.path)

describe('manifest.status', () => {
  test('"wip" is the one status; absent means released', () => {
    expect(BOARD_STATUSES).toEqual(['wip'])
    const base = clone(c3Manifest())
    expect(base.status).toBeUndefined()
    expect(validateManifest({ ...base, status: 'wip' }).ok).toBe(true)
    for (const bad of ['beta', 'WIP', 1, true]) {
      expect(paths({ ...base, status: bad })).toEqual(['manifest.status'])
    }
  })

  test('the schema says the same as the validator', () => {
    const dog = readBoardFile('spotpear-s3-ai-dog', 'manifest.json')
    expect(schema(dog)).toBe(true)
    expect(schema({ ...dog, status: 'beta' })).toBe(false)
    expect(schema({ ...dog, display: { ...dog.display, monochrome: 'yes' } })).toBe(false)
    for (const board of loadBundledBoards())
      expect(schema(readBoardFile(board.id, 'manifest.json')), board.id).toBe(true)
  })

  test('a bundled work-in-progress board offers no firmware', () => {
    const wip = loadBundledBoards().filter((board) => board.manifest.status === 'wip')
    expect(wip.map((board) => board.id)).toContain('spotpear-s3-ai-dog')
    for (const board of wip) {
      expect(board.manifest.firmware, board.id).toBeUndefined()
      expect(toFirmwareDescriptor(board.manifest, `/static/boards/${board.id}/`), board.id).toBeNull()
      expect(fs.existsSync(path.join(BOARDS_DIR, board.id, 'firmware')), board.id).toBe(false)
    }
  })
})

describe('manifest.display.monochrome', () => {
  test('is an optional boolean', () => {
    const dog = readBoardFile('spotpear-s3-ai-dog', 'manifest.json')
    expect(dog.display).toEqual({
      width: 128,
      height: 64,
      spriteBox: { width: 40, height: 40 },
      swapGB: false,
      monochrome: true,
    })
    expect(validateManifest(dog).ok).toBe(true)
    expect(paths({ ...dog, display: { ...dog.display, monochrome: 1 } })).toEqual(['manifest.display.monochrome'])
    const { monochrome, ...colour } = dog.display
    expect(monochrome).toBe(true)
    expect(validateManifest({ ...dog, display: colour }).ok).toBe(true)
  })
})
