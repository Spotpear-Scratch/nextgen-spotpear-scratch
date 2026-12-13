import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BOARDS = path.join(HERE, '..', 'boards')

/**
 * Every bundled board icon is drawn on the same 300x186 canvas (the device library card scales the image to
 * its width, so a taller icon makes a taller card: the 1.28 BOX's product photo did, session 14). A photo of
 * another shape is fitted inside with preserveAspectRatio.
 */
describe('bundled board icons', () => {
  const boards = fs.readdirSync(BOARDS).filter((name) => fs.existsSync(path.join(BOARDS, name, 'icon.svg')))
  test('there are icons to check', () => {
    expect(boards.length).toBeGreaterThanOrEqual(3)
  })
  for (const name of boards) {
    test(`${name}/icon.svg is a 300x186 canvas`, () => {
      const svg = fs.readFileSync(path.join(BOARDS, name, 'icon.svg'), 'utf8')
      const head = svg.match(/<svg [^>]*>/)[0]
      expect(head).toMatch(/\bwidth="300"/)
      expect(head).toMatch(/\bheight="186"/)
      expect(head).toMatch(/viewBox="0 0 300 186"/)
      for (const image of svg.matchAll(/<image [^>]*>/g)) {
        expect(image[0]).toMatch(/\bwidth="300"/)
        expect(image[0]).toMatch(/\bheight="186"/)
      }
    })
  }
})
