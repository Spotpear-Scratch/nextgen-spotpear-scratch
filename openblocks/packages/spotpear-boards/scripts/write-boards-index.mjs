// Writes dist/boards-index.json: the bundled boards exactly as `loadBundledBoards()` returns them, for
// consumers that want the data without importing the module. Runs after `vite build`.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const dist = path.join(here, '..', 'dist')
const { loadBundledBoards } = await import(path.join(dist, 'index.js'))
const boards = loadBundledBoards()
const out = path.join(dist, 'boards-index.json')
fs.writeFileSync(out, `${JSON.stringify(boards, null, 2)}\n`)
console.log(`wrote ${path.relative(process.cwd(), out)} (${boards.map((b) => b.id).join(', ')})`)
