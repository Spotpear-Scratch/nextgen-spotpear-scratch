import fs from 'node:fs'
import path from 'node:path'

const fixtures = path.join(import.meta.dirname, 'fixtures')

/**
 * An extension folder as the importer takes it: every file by relative path.
 * @param {string} dir - folder under test/fixtures
 * @returns {Record<string, string>} the files
 */
export const readFixture = (dir) => {
  const root = path.join(fixtures, dir)
  const files = {}
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(p)
      else files[p] = fs.readFileSync(path.join(root, p), 'utf8')
    }
  }
  walk('')
  return files
}
