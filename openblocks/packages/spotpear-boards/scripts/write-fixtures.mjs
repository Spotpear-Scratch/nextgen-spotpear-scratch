// Rewrites the C3 test fixtures from the bundled board (run after changing the C3 blocks, the common set or the
// manifest on purpose): test/fixtures/spotpear-c3-blocks.resolved.json (the catalogue with `common` spliced in)
// and test/fixtures/spotpear-c3-getinfo.json (what the VM device's getInfo() returns).
//
//   npm run build && node scripts/write-fixtures.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as prettier from 'prettier'
import { getBundledBoard, toDeviceInfo } from '../dist/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixtures = path.join(here, '..', 'test', 'fixtures')
const board = getBundledBoard('spotpear-c3-minitv-144')
// formatted the way `npm run lint` (prettier --check) expects, so a regeneration leaves no formatting churn
const write = async (name, value) => {
  const file = path.join(fixtures, name)
  const options = (await prettier.resolveConfig(file)) ?? {}
  fs.writeFileSync(file, await prettier.format(JSON.stringify(value), { ...options, filepath: file }))
  console.log(`wrote test/fixtures/${name}`)
}
await write('spotpear-c3-blocks.resolved.json', board.blocks)
await write('spotpear-c3-getinfo.json', toDeviceInfo(board.manifest, board.blocks))
