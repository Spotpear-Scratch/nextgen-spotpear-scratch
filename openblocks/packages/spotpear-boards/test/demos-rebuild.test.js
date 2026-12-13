/**
 * Rebuilding the demo projects from their descriptions (`scripts/demos/*.mjs`) gives back the committed `.sb3`
 * files byte for byte: a demo edited by hand in the editor and not in its description is lost at the next
 * rebuild (TODO 110: both sprites demos lost their `sky` backdrop and the blocks that use it).
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { BOARDS_DIR } from './helpers.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const BUILD = path.join(here, '..', 'scripts', 'build-demos.mjs')
const BOARDS = { amoled: 'spotpear-s3-amoled-143', box: 'spotpear-s3-lcd-128-box' }

describe('a rebuild of the demo projects leaves them unchanged', () => {
  for (const [which, boardId] of Object.entries(BOARDS)) {
    test(`${boardId}`, () => {
      const out = fs.mkdtempSync(path.join(os.tmpdir(), `demos-${which}-`))
      try {
        execFileSync(process.execPath, [BUILD, which, out], { stdio: 'pipe' })
        const committed = path.join(BOARDS_DIR, boardId, 'demos')
        const built = fs
          .readdirSync(out)
          .filter((f) => f.endsWith('.sb3'))
          .sort()
        expect(built).toEqual(
          fs
            .readdirSync(committed)
            .filter((f) => f.endsWith('.sb3'))
            .sort(),
        )
        const changed = built.filter(
          (f) => !fs.readFileSync(path.join(out, f)).equals(fs.readFileSync(path.join(committed, f))),
        )
        expect(changed).toEqual([])
      } finally {
        fs.rmSync(out, { recursive: true, force: true })
      }
    })
  }
})
