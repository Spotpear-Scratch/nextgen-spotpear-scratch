/**
 * The opcodes whose Python intentionally differs from the OLD generator (tools/legacy-python-generator/
 * intentional-changes.json) and the migration of OLD fixture XML to the retargeted block shapes: since TODO 37 the
 * pin of the `spotpear_pin_*` blocks is a value input holding the `pins` menu shadow, where the OLD blocks had a
 * dropdown field. Saved projects get the same change from the C3's upgrade step 1 -> 2 (docs/design-project-upgrades.md);
 * this helper does it on workspace XML so the OLD fixtures can drive the new generator.
 */
import fs from 'node:fs'
import path from 'node:path'
import { LEGACY_HARNESS_DIR } from './helpers.js'

export const INTENTIONAL_CHANGES = JSON.parse(
  fs.readFileSync(path.join(LEGACY_HARNESS_DIR, 'intentional-changes.json'), 'utf8'),
)
/** The changed opcodes. */
export const CHANGED_OPCODES = new Set(INTENTIONAL_CHANGES.changes.map((c) => c.opcode))

/**
 * Whether a workspace XML uses an opcode with an intentional change.
 * @param {string} xmlText - workspace XML
 * @returns {boolean} true when at least one changed opcode appears
 */
export const usesChangedOpcode = (xmlText) =>
  [...xmlText.matchAll(/type="([A-Za-z0-9_]+)"/g)].some((m) => CHANGED_OPCODES.has(m[1]))

const PIN_MENU = {
  setDigitalOutput: 'pins',
  setPwmOutput: 'pins',
  readDigitalPin: 'pins',
  readAnalogPin: 'pins',
  pinTouched: 'touchPins',
}

/**
 * Turns the OLD `<field name="PIN">n</field>` of a `spotpear_pin_*` block into the value input with its menu
 * shadow. Blocks without a PIN field are left alone.
 * @param {string} xmlText - OLD-shape workspace XML
 * @returns {string} the XML with the pin inputs migrated
 */
export const migrateLegacyXml = (xmlText) =>
  // The show block's SIZE dropdown (14/16/24) became the FONT dropdown ("Montserrat-<size>").
  xmlText
    .replace(/<field name="SIZE">(\d+)<\/field>/g, '<field name="FONT">Montserrat-$1</field>')
    .replace(
      /(<block type="spotpear_pin_([A-Za-z]+)"[^>]*>)(\s*)<field name="PIN">([^<]*)<\/field>/g,
      (match, open, opcode, ws, value) => {
        const menu = PIN_MENU[opcode]
        if (!menu) return match
        return `${open}${ws}<value name="PIN"><shadow type="spotpear_pin_menu_${menu}"><field name="${menu}">${value}</field></shadow></value>`
      },
    )

/**
 * The expected Python of a fixture: our own reviewed output for fixtures that use a changed opcode
 * (`fixtures/expected-new/<name>.expected.py`), the OLD generator's output otherwise.
 * @param {string} fixturesDir - the harness's fixtures folder
 * @param {string} file - the fixture's XML file name
 * @returns {{xmlText: string, expected: ?string, expectedFile: string, changed: boolean}} the XML to load (migrated
 * when changed), the expected Python (null when the expected-new file is missing), its path, the changed flag
 */
export function loadFixture(fixturesDir, file) {
  const raw = fs.readFileSync(path.join(fixturesDir, file), 'utf8')
  const changed = usesChangedOpcode(raw)
  const expectedFile = changed
    ? path.join(fixturesDir, 'expected-new', file.replace(/\.xml$/, '.expected.py'))
    : path.join(fixturesDir, file.replace(/\.xml$/, '.expected.py'))
  const expected = fs.existsSync(expectedFile) ? fs.readFileSync(expectedFile, 'utf8') : null
  return { xmlText: changed ? migrateLegacyXml(raw) : raw, expected, expectedFile, changed }
}
