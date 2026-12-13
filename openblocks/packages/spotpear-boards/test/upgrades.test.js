/**
 * Upgrading saved projects version by version (docs/design-project-upgrades.md): the rule vocabulary on saved
 * project JSON, the version a file is in (stamped or not), the editor and board chains, the stamp written on
 * save, sprites, and the validation of a board's `upgrades.json`. The ten projects saved by the 2025 editor
 * (scratch-gui/test/fixtures/legacy-2025) run through the real C3 chain.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'
import { describe, expect, test } from 'vitest'
import {
  EDITOR_FORMAT,
  applyRules,
  assertUpgrades,
  getBundledBoard,
  loadBundledBoards,
  projectVersions,
  stampProject,
  stampSprite,
  upgradeProject,
  upgradeSprite,
} from '../src/index.ts'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const LEGACY_DIR = path.resolve(HERE, '../../scratch-gui/test/fixtures/legacy-2025')
const c3 = getBundledBoard('spotpear-c3-minitv-144')
const C3 = { deviceId: c3.manifest.deviceId, blocksVersion: c3.manifest.blocksVersion, upgrades: c3.upgrades }

/**
 * A block as the saved JSON writes it.
 * @param {string} opcode - what the block is (`spotpear_pin_readDigitalPin`, ...)
 * @param {object} [extra] - properties to override
 * @returns {object} the saved block
 */
const block = (opcode, extra = {}) => ({
  opcode,
  next: null,
  parent: null,
  inputs: {},
  fields: {},
  shadow: false,
  topLevel: false,
  ...extra,
})
/**
 * A project with one sprite holding `blocks`.
 * @param {object} blocks - the sprite's saved blocks
 * @param {object} [extra] - top-level keys to add or override
 * @returns {object} the saved project
 */
const project = (blocks, extra = {}) => ({
  targets: [
    { isStage: true, name: 'Stage', blocks: {} },
    { isStage: false, name: 'Sprite1', blocks },
  ],
  monitors: [],
  extensions: [],
  meta: { semver: '3.0.0', vm: '15.1.1', agent: 'test' },
  ...extra,
})
const blocksOf = (p) => p.targets[1].blocks

describe('rules', () => {
  test('renameOpcode', () => {
    const p = project({ a: block('argument_reporter_number', { fields: { VALUE: ['n', null] } }) })
    expect(
      applyRules(p.targets, [
        { rule: 'renameOpcode', from: 'argument_reporter_number', to: 'argument_reporter_string_number' },
      ]),
    ).toBe(1)
    expect(blocksOf(p).a.opcode).toBe('argument_reporter_string_number')
    expect(blocksOf(p).a.fields.VALUE).toEqual(['n', null])
  })

  test('fieldToInput: the value moves into a new shadow; a block that has the input already is left alone', () => {
    const p = project({
      a: block('spotpear_pin_readDigitalPin', { fields: { PIN: ['3', null] } }),
      b: block('spotpear_pin_readDigitalPin', { inputs: { PIN: [1, 's'] } }),
      s: block('spotpear_pin_menu_pins', { parent: 'b', shadow: true, fields: { pins: ['2', null] } }),
    })
    const rule = {
      rule: 'fieldToInput',
      opcode: 'spotpear_pin_readDigitalPin',
      field: 'PIN',
      input: 'PIN',
      shadow: { opcode: 'spotpear_pin_menu_pins', field: 'pins' },
    }
    expect(applyRules(p.targets, [rule])).toBe(1)
    const a = blocksOf(p).a
    expect(a.fields.PIN).toBeUndefined()
    expect(a.inputs.PIN[0]).toBe(1)
    const shadow = blocksOf(p)[a.inputs.PIN[1]]
    expect(shadow).toMatchObject({
      opcode: 'spotpear_pin_menu_pins',
      parent: 'a',
      shadow: true,
      topLevel: false,
      fields: { pins: ['3', null] },
    })
    expect(applyRules(p.targets, [rule])).toBe(0)
  })

  test("inputToField: the shadow's value, mapped, becomes the field; a reporter on the input keeps it", () => {
    const p = project({
      t: block('spotpear_timer_setTimer', { inputs: { TIMER: [1, 'm'], VALUE: [1, [5, '500']] } }),
      m: block('spotpear_timer_menu_timer', { parent: 't', shadow: true, fields: { timer: ['B', null] } }),
      u: block('spotpear_timer_setTimer', { inputs: { TIMER: [3, 'r', 'm2'] } }),
      r: block('data_variable', { parent: 'u' }),
      m2: block('spotpear_timer_menu_timer', { parent: 'u', shadow: true, fields: { timer: ['A', null] } }),
    })
    const rule = {
      rule: 'inputToField',
      opcode: 'spotpear_timer_setTimer',
      input: 'TIMER',
      field: 'TIMER',
      map: { A: '1', B: '2' },
    }
    expect(applyRules(p.targets, [rule])).toBe(1)
    expect(blocksOf(p).t.fields.TIMER).toEqual(['2', null])
    expect(blocksOf(p).t.inputs.TIMER).toBeUndefined()
    expect(blocksOf(p).t.inputs.VALUE).toEqual([1, [5, '500']])
    expect(blocksOf(p).m).toBeUndefined()
    expect(blocksOf(p).u.inputs.TIMER).toEqual([3, 'r', 'm2'])
    expect(applyRules(p.targets, [rule])).toBe(0)
  })

  test('renameField maps only the values it moves (so a file that already has the new field keeps it)', () => {
    const p = project({
      a: block('spotpear_display_show', { fields: { SIZE: ['24', null] } }),
      b: block('spotpear_display_show', { fields: { SIZE: ['99', null] } }),
      c: block('spotpear_display_show', { fields: { FONT: ['Unscii-16', null] } }),
    })
    const rule = {
      rule: 'renameField',
      opcode: 'spotpear_display_show',
      from: 'SIZE',
      to: 'FONT',
      map: { 24: 'Montserrat-24' },
      otherwise: 'Montserrat-14',
    }
    expect(applyRules(p.targets, [rule])).toBe(2)
    expect(blocksOf(p).a.fields).toEqual({ FONT: ['Montserrat-24', null] })
    expect(blocksOf(p).b.fields).toEqual({ FONT: ['Montserrat-14', null] })
    expect(blocksOf(p).c.fields).toEqual({ FONT: ['Unscii-16', null] })
    expect(applyRules(p.targets, [rule])).toBe(0)
  })

  test('mapField maps every value of a field (for stamped steps), counting real changes only', () => {
    const p = project({
      a: block('spotpear_pin_menu_pins', { shadow: true, fields: { pins: ['1', null] } }),
      b: block('spotpear_pin_menu_pins', { shadow: true, fields: { pins: ['7', null] } }),
    })
    expect(
      applyRules(p.targets, [
        { rule: 'mapField', opcode: 'spotpear_pin_menu_pins', field: 'pins', map: { 1: '2', 2: '2' } },
      ]),
    ).toBe(1)
    expect(blocksOf(p).a.fields.pins).toEqual(['2', null])
    expect(blocksOf(p).b.fields.pins).toEqual(['7', null])
  })

  test('primitive entries of a blocks map (top-level variables) are skipped', () => {
    const p = project({ v: [12, 'score', 'id', 10, 10] })
    expect(applyRules(p.targets, [{ rule: 'renameOpcode', from: 'x', to: 'y' }])).toBe(0)
    expect(blocksOf(p).v).toEqual([12, 'score', 'id', 10, 10])
  })
})

describe('the version a file is in', () => {
  test('stamped', () => {
    const p = project(
      {},
      { device: { deviceId: 'spotpear', type: 'spotpear', blocksVersion: 2 }, spotpear: { format: 1 } },
    )
    expect(projectVersions(p)).toEqual({ format: 1, blocksVersion: 2, stamped: true })
  })
  test("saved by the 2025 editor: OpenBlock's VM (meta.vm 0.x), a device and no spotpear key", () => {
    const p = project(
      {},
      { device: { deviceId: 'spotpear', type: 'spotpear' }, programMode: 'upload', meta: { vm: '0.2.0' } },
    )
    expect(projectVersions(p)).toEqual({ format: 0, blocksVersion: 0, stamped: false })
  })
  test('saved by SpotPear Blocks before the stamp', () => {
    const p = project({}, { device: { deviceId: 'spotpear', type: 'spotpear' }, programMode: 'upload' })
    expect(projectVersions(p)).toEqual({ format: 0, blocksVersion: 1, stamped: false })
  })
  test('a plain Scratch project: no device, no blocks version', () => {
    expect(projectVersions(project({}))).toEqual({ format: 0, blocksVersion: null, stamped: false })
  })
  test('an old project file with the device as a bare id', () => {
    const p = project({}, { device: 'spotpear', deviceType: 'spotpear', meta: { vm: '0.2.0' } })
    expect(projectVersions(p).blocksVersion).toBe(0)
  })
})

describe('the chains', () => {
  const legacy = () =>
    project(
      {
        t: block('spotpear_timer_setTimer', { inputs: { TIMER: [1, 'm'], VALUE: [1, [5, '500']] }, topLevel: true }),
        m: block('spotpear_timer_menu_timer', { parent: 't', shadow: true, fields: { timer: ['E', null] } }),
        p: block('spotpear_pin_setDigitalOutput', { fields: { PIN: ['0', null] }, inputs: { LEVEL: [1, 'l'] } }),
        l: block('spotpear_pin_menu_level', { parent: 'p', shadow: true, fields: { level: ['1', null] } }),
        s: block('spotpear_display_show', { fields: { SIZE: ['16', null] } }),
        n: block('argument_reporter_number', { fields: { VALUE: ['n', null] } }),
      },
      { device: { deviceId: 'spotpear', type: 'spotpear' }, programMode: 'upload', meta: { vm: '0.2.0' } },
    )

  test('a 2025 project runs every step to the latest and is stamped', () => {
    const before = legacy()
    const report = upgradeProject(before, C3)
    const p = report.project
    expect(report.from).toEqual({ format: 0, blocksVersion: 0 })
    expect(report.to).toEqual({ format: EDITOR_FORMAT, blocksVersion: c3.manifest.blocksVersion })
    expect(report.applied.map((a) => `${a.scope} ${a.from}->${a.to}`)).toEqual([
      'editor 0->1',
      'board 0->1',
      'board 1->2',
    ])
    expect(report.newer).toBe(false)
    const b = blocksOf(p)
    expect(b.t.fields.TIMER).toEqual(['5', null])
    expect(b.n.opcode).toBe('argument_reporter_string_number')
    expect(b[b.p.inputs.PIN[1]].fields.pins).toEqual(['0', null]) // P0 kept: the editor marks it (decision 9)
    expect(b.s.fields).toEqual({ FONT: ['Montserrat-16', null] })
    expect(p.spotpear.format).toBe(EDITOR_FORMAT)
    expect(p.device.blocksVersion).toBe(c3.manifest.blocksVersion)
    expect(blocksOf(before).t.inputs.TIMER, 'the input project is not modified').toBeDefined()
  })

  test('an upgraded project upgrades no further', () => {
    const once = upgradeProject(legacy(), C3).project
    const again = upgradeProject(once, C3)
    expect(again.applied).toEqual([])
    expect(again.project).toEqual(once)
  })

  test('an unstamped SpotPear Blocks project skips the 2025 step', () => {
    const p = legacy()
    delete p.meta.vm
    const report = upgradeProject(p, C3)
    expect(report.applied.map((a) => `${a.scope} ${a.from}->${a.to}`)).toEqual(['editor 0->1', 'board 1->2'])
    expect(blocksOf(report.project).t.inputs.TIMER, 'the 2025-only timer rule did not run').toBeDefined()
  })

  test('a plain Scratch project gets the editor steps only and no stamp', () => {
    const report = upgradeProject(project({ a: block('motion_movesteps') }))
    expect(report.applied.map((a) => a.scope)).toEqual(['editor'])
    expect(report.project.spotpear).toBeUndefined()
    expect(report.project.device).toBeUndefined()
  })

  test('a project newer than this editor or this board is reported and left as it is', () => {
    const p = project(
      {},
      { device: { deviceId: 'spotpear', type: 'spotpear', blocksVersion: 99 }, spotpear: { format: 99 } },
    )
    const report = upgradeProject(p, C3)
    expect(report.newer).toBe(true)
    expect(report.applied).toEqual([])
    expect(report.project.spotpear.format).toBe(99)
  })

  test('stampProject marks a project with a device, never a plain one', () => {
    const p = stampProject(project({}, { device: { deviceId: 'spotpear', type: 'spotpear' } }), C3)
    expect(p.spotpear.format).toBe(EDITOR_FORMAT)
    expect(p.device.blocksVersion).toBe(c3.manifest.blocksVersion)
    expect(stampProject(project({}), C3).spotpear).toBeUndefined()
  })

  test('sprites: unstamped run the chain from 0 for the editor and the board, stamped ones from their stamp', () => {
    const sprite = {
      name: 'Sprite2',
      blocks: {
        t: block('spotpear_timer_setTimer', { inputs: { TIMER: [1, 'm'] } }),
        m: block('spotpear_timer_menu_timer', { parent: 't', shadow: true, fields: { timer: ['A', null] } }),
      },
    }
    const report = upgradeSprite(sprite, C3)
    expect(report.project.blocks.t.fields.TIMER).toEqual(['1', null])
    const stamped = stampSprite(report.project, 'spotpear', C3)
    expect(stamped.spotpear).toEqual({
      format: EDITOR_FORMAT,
      deviceId: 'spotpear',
      blocksVersion: c3.manifest.blocksVersion,
    })
    expect(upgradeSprite(stamped, C3).applied).toEqual([])
  })
})

describe('upgrades.json', () => {
  const step = (from, to) => ({ from, to, description: 'd', rules: [] })
  test("steps run without gaps up to the manifest's blocksVersion", () => {
    expect(assertUpgrades({ upgradesVersion: 1, steps: [step(0, 1), step(1, 2)] }, 2, 'x').steps).toHaveLength(2)
    expect(() => assertUpgrades({ upgradesVersion: 1, steps: [step(0, 1), step(2, 3)] }, 3, 'x')).toThrow(/gap|1 → 2/)
    expect(() => assertUpgrades({ upgradesVersion: 1, steps: [step(0, 1)] }, 2, 'x')).toThrow(/blocksVersion/)
    expect(() => assertUpgrades({ upgradesVersion: 1, steps: [step(0, 2)] }, 2, 'x')).toThrow(/one version/)
  })
  test('unknown rules and missing rule fields are refused', () => {
    expect(() =>
      assertUpgrades({ upgradesVersion: 1, steps: [{ ...step(0, 1), rules: [{ rule: 'runCode' }] }] }, 1, 'x'),
    ).toThrow(/runCode/)
    expect(() =>
      assertUpgrades(
        { upgradesVersion: 1, steps: [{ ...step(0, 1), rules: [{ rule: 'renameOpcode', from: 'a' }] }] },
        1,
        'x',
      ),
    ).toThrow(/to/)
  })
  test('the bundled boards: the C3 has its 2025 and pre-stamp steps, the S3 boards start at 1 with none', () => {
    expect(c3.manifest.blocksVersion).toBe(2)
    expect(c3.upgrades.steps.map((s) => `${s.from}->${s.to}`)).toEqual(['0->1', '1->2'])
    for (const board of loadBundledBoards().filter((b) => b.id !== c3.id)) {
      expect(board.manifest.blocksVersion ?? 1, board.id).toBe(1)
      expect(board.upgrades, board.id).toBeNull()
    }
  })
})

describe.skipIf(!fs.existsSync(LEGACY_DIR))('the ten projects saved by the 2025 editor', () => {
  const files = fs.existsSync(LEGACY_DIR)
    ? fs
        .readdirSync(LEGACY_DIR)
        .filter((f) => f.endsWith('.ob'))
        .sort()
    : []
  for (const file of files) {
    test(file, async () => {
      const zip = await JSZip.loadAsync(fs.readFileSync(path.join(LEGACY_DIR, file)))
      const saved = JSON.parse(await zip.file('project.json').async('string'))
      expect(projectVersions(saved)).toEqual({ format: 0, blocksVersion: 0, stamped: false })
      const { project: p, applied } = upgradeProject(saved, C3)
      expect(applied.map((a) => `${a.scope} ${a.from}->${a.to}`)).toEqual(['editor 0->1', 'board 0->1', 'board 1->2'])
      const opcodes = p.targets.flatMap((t) => Object.values(t.blocks).filter((b) => !Array.isArray(b)))
      expect(
        opcodes.filter((b) => b.opcode === 'argument_reporter_number' || b.opcode === 'spotpear_timer_menu_timer'),
      ).toEqual([])
      expect(opcodes.filter((b) => b.opcode.startsWith('spotpear_pin_') && b.fields.PIN)).toEqual([])
      expect(opcodes.filter((b) => b.fields.SIZE)).toEqual([])
    })
  }
})
