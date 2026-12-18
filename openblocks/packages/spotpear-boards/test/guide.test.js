/**
 * The user guide (docs/guide, published into the wiki on each release; docs/design-repo-migration.md decision 13)
 * stays in step with the boards: its wiki links name pages that exist, the Python it shows calls functions the
 * C3's API has, and the block categories it lists for each board are that board's.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { getBundledBoard } from '../src/index.ts'

const GUIDE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../docs/guide')
const pages = fs.existsSync(GUIDE) ? fs.readdirSync(GUIDE).filter((f) => f.endsWith('.md')) : []
const read = (name) => fs.readFileSync(path.join(GUIDE, name), 'utf8')

describe.skipIf(!pages.length)('the user guide', () => {
  test('every wiki link names a page of the guide', () => {
    const names = new Set(pages.map((p) => p.replace(/\.md$/, '')))
    for (const page of pages) {
      for (const [, target] of read(page).matchAll(/\]\(([A-Za-z][\w-]*)\)/g)) {
        expect(names.has(target), `${page} links to ${target}`).toBe(true)
      }
    }
  })

  test('the Python examples call functions the C3 API has', () => {
    const api = getBundledBoard('spotpear-c3-minitv-144').api
    const known = new Set([
      ...Object.keys(api.modules.spotpear.functions),
      ...Object.keys(api.modules.spotpear_board?.functions ?? {}),
      'print',
      'open',
      'import',
    ])
    const code = [...read('Programming-in-Python.md').matchAll(/```python\n([\s\S]*?)```/g)]
      .map((m) => m[1])
      .join('\n')
    const defined = new Set([...code.matchAll(/^def (\w+)/gm)].map((m) => m[1]))
    const calls = [...code.replace(/#.*$/gm, '').matchAll(/(?<![.\w])([a-z_]\w*)\(/g)].map((m) => m[1])
    expect(calls.length).toBeGreaterThan(0)
    for (const name of calls)
      expect(known.has(name) || defined.has(name), `${name}() is not in the C3 API`).toBe(true)
  })

  test('each board lists the block categories it has', () => {
    const boards = read('Boards.md')
    const sections = {
      'spotpear-c3-minitv-144': '## C3 MiniTV',
      'spotpear-s3-lcd-128-box': '## 1.28 BOX',
      'spotpear-s3-amoled-143': '## 1.43 AMOLED',
      'spotpear-s3-ai-dog': '## AI Dog',
      'bbc-microbit': '## BBC micro:bit',
    }
    for (const [id, heading] of Object.entries(sections)) {
      const start = boards.indexOf(heading)
      expect(start, heading).toBeGreaterThanOrEqual(0)
      const section = boards.slice(start, boards.indexOf('\n## ', start + 1))
      const listed = /- Blocks: ([\s\S]*?)\.\n/.exec(section)[1].replace(/\s+/g, ' ')
      const names = getBundledBoard(id).blocks.categories.map((c) => c.name)
      for (const name of names) expect(listed.includes(name), `${id}: the guide does not list "${name}"`).toBe(true)
    }
  })
})
