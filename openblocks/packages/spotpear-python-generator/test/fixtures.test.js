/**
 * Golden-reference test: every fixture of the sibling harness
 * tools/legacy-python-generator (which runs the OLD generator, commit fb562ce6,
 * under Node 20) is loaded into a headless scratch-blocks 2 workspace, run
 * through the new generator and compared byte-for-byte with the old output.
 *
 * Fixtures that use an opcode listed in the harness's intentional-changes.json (the C3 blocks retargeted to the
 * board's own API, TODO 37) are compared with our own reviewed output under fixtures/expected-new/ instead; their
 * OLD-shape pin fields are migrated to the new inputs first (test/legacy-xml.js). Set WRITE_EXPECTED_NEW=1 to
 * (re)write those files from the current generator, then review the diff by eye.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, test, expect } from 'vitest'
import { createPythonGenerator } from '../src/index.ts'
import { generate, LEGACY_HARNESS_DIR } from './helpers.js'
import { loadFixture } from './legacy-xml.js'

const fixturesDir = path.join(LEGACY_HARNESS_DIR, 'fixtures')
const available = fs.existsSync(fixturesDir)
const files = available
  ? fs
      .readdirSync(fixturesDir)
      .filter((f) => f.endsWith('.xml'))
      .sort()
  : []

describe.skipIf(!available)('golden fixtures from tools/legacy-python-generator', () => {
  test('harness fixtures are present', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  for (const file of files) {
    const fixture = loadFixture(fixturesDir, file)
    test(`${file}${fixture.changed ? ' (intentional changes: expected-new)' : ''}`, () => {
      const generator = createPythonGenerator()
      const actual = generate(generator, fixture.xmlText)
      if (fixture.changed && process.env.WRITE_EXPECTED_NEW) {
        fs.mkdirSync(path.dirname(fixture.expectedFile), { recursive: true })
        fs.writeFileSync(fixture.expectedFile, actual)
        fixture.expected = actual
      }
      expect(fixture.expected, `${fixture.expectedFile} is missing`).not.toBeNull()
      expect(actual).toBe(fixture.expected)
    })
  }

  test('fixtures without intentional changes have no expected-new file (it would be stale)', () => {
    const newDir = path.join(fixturesDir, 'expected-new')
    const stale = files
      .filter((file) => !loadFixture(fixturesDir, file).changed)
      .map((file) => file.replace(/\.xml$/, '.expected.py'))
      .filter((name) => fs.existsSync(path.join(newDir, name)))
    expect(stale).toEqual([])
  })

  test('the same generator instance can be reused across workspaces', () => {
    const generator = createPythonGenerator()
    for (const file of files) {
      const fixture = loadFixture(fixturesDir, file)
      expect(generate(generator, fixture.xmlText)).toBe(fixture.expected)
    }
  })
})
