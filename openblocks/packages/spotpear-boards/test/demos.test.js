/**
 * The hardware demo projects of the AMOLED board (`boards/spotpear-s3-amoled-143/demos/*.sb3`): one per block
 * category (plus `events` for the hats), each a loadable Scratch 3 project that names the board, uses only
 * opcodes the board's blocks and the core Scratch blocks define, and exercises its own category.
 */
import fs from 'node:fs'
import path from 'node:path'
import JSZip from 'jszip'
import { describe, expect, test } from 'vitest'
import { getBundledBoard } from '../src/index.ts'
import { BOARDS_DIR } from './helpers.js'

const BOARD_ID = 'spotpear-s3-amoled-143'
const DEMOS_DIR = path.join(BOARDS_DIR, BOARD_ID, 'demos')
const board = getBundledBoard(BOARD_ID)
const deviceId = board.manifest.deviceId

/** Core Scratch blocks the generator supports (registerCoreBlocks) and the shadows the palette uses. */
const CORE_PREFIXES = ['control_', 'operator_', 'data_', 'procedures_', 'argument_reporter_', 'math_']
const CORE_TYPES = new Set(['text', 'colour_picker', 'matrix', 'matrix16x16'])

/**
 * Every opcode the board defines.
 * @returns {Set<string>} block, menu-shadow and hat opcodes
 */
const boardOpcodes = () => {
  const opcodes = new Set()
  for (const category of board.blocks.categories) {
    for (const block of category.blocks) {
      if (block !== '---') opcodes.add(`${deviceId}_${category.id}_${block.opcode}`)
    }
    for (const [name, menu] of Object.entries(category.menus ?? {})) {
      if (menu.acceptReporters) opcodes.add(`${deviceId}_${category.id}_menu_${name}`)
    }
  }
  for (const hat of board.blocks.hats ?? []) opcodes.add(hat.opcode)
  return opcodes
}

const isCore = (opcode) => CORE_TYPES.has(opcode) || CORE_PREFIXES.some((prefix) => opcode.startsWith(prefix))

const readProject = async (file) => {
  const zip = await JSZip.loadAsync(fs.readFileSync(file))
  const project = JSON.parse(await zip.file('project.json').async('string'))
  return { zip, project }
}

const demoFiles = fs
  .readdirSync(DEMOS_DIR)
  .filter((f) => f.endsWith('.sb3'))
  .sort()

describe('AMOLED hardware demos', () => {
  test('one demo per category plus events, each with a README entry and the expected Python', () => {
    const expected = [...board.blocks.categories.map((c) => c.id), 'events'].sort()
    expect(demoFiles.map((f) => f.replace(/\.sb3$/, ''))).toEqual(expected)
    const readme = fs.readFileSync(path.join(DEMOS_DIR, 'README.md'), 'utf8')
    for (const name of expected) {
      expect(readme, `README mentions ${name}.sb3`).toContain(`${name}.sb3`)
      expect(fs.existsSync(path.join(DEMOS_DIR, `${name}.py`)), `${name}.py`).toBe(true)
    }
  })

  for (const file of demoFiles) {
    const name = file.replace(/\.sb3$/, '')
    test(`${file}: a project of this board using only its blocks and core blocks`, async () => {
      const { zip, project } = await readProject(path.join(DEMOS_DIR, file))
      expect(project.device).toEqual({ deviceId, type: deviceId, pnpIdList: board.manifest.connection.pnpIds })
      expect(project.programMode).toBe('upload')
      // The stage carries the program; a demo may add sprite targets whose costumes the editor uploads.
      expect(project.targets[0].isStage).toBe(true)
      for (const target of project.targets.slice(1)) {
        expect(target.isStage).toBe(false)
        expect(target.costumes.length).toBeGreaterThan(0)
      }
      const [stage] = project.targets
      expect(stage.isStage).toBe(true)
      // The stage's costume is in the zip, so the VM can load the project.
      for (const costume of stage.costumes) expect(zip.file(costume.md5ext), costume.md5ext).not.toBeNull()

      const known = boardOpcodes()
      const used = new Set()
      for (const block of Object.values(stage.blocks)) {
        expect(isCore(block.opcode) || known.has(block.opcode), `unknown opcode ${block.opcode}`).toBe(true)
        used.add(block.opcode)
      }
      // Every demo starts from the begin hat and uses its own category.
      expect(used.has(`event_when${deviceId}begin`)).toBe(true)
      const categoryPrefix = `${deviceId}_${name}_`
      if (name === 'events') {
        for (const hat of board.blocks.hats) expect(used.has(hat.opcode), hat.opcode).toBe(true)
      } else {
        expect(
          [...used].some((opcode) => opcode.startsWith(categoryPrefix)),
          `uses a ${name} block`,
        ).toBe(true)
      }
      // Variables referenced by fields exist on the stage.
      for (const block of Object.values(stage.blocks)) {
        const variable = block.fields.VARIABLE
        if (variable) expect(stage.variables[variable[1]]).toEqual([variable[0], 0])
      }
    })
  }

  test('together the demos use every block of the board', () => {
    const known = boardOpcodes()
    const used = new Set()
    return Promise.all(
      demoFiles.map(async (file) => {
        const { project } = await readProject(path.join(DEMOS_DIR, file))
        for (const block of Object.values(project.targets[0].blocks)) used.add(block.opcode)
      }),
    ).then(() => {
      const unused = [...known].filter((opcode) => !used.has(opcode))
      expect(unused).toEqual([])
    })
  })
})
