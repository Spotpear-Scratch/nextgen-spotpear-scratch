#!/usr/bin/env node
// Combine micro:bit hex files into one universal hex, with the library the editor ships.
//   universal_hex.mjs <out.hex> <boardId>=<in.hex> [<boardId>=<in.hex> ...]
// The result is split again and compared with its sources, address by address: a difference is an error.
// Prints the library's version. Used by tools/stage_microbit.py.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const gui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../openblocks/packages/scratch-gui')
const require = createRequire(path.join(gui, 'package.json'))
const { createUniversalHex, separateUniversalHex } = require('@microbit/microbit-universal-hex')

/**
 * The bytes an Intel HEX text puts in memory.
 * @param {string} text - the .hex
 * @returns {Map<number, number>} address -> byte
 */
const memoryOf = (text) => {
  const memory = new Map()
  let base = 0
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith(':')) continue
    const count = parseInt(line.slice(1, 3), 16)
    const offset = parseInt(line.slice(3, 7), 16)
    const type = parseInt(line.slice(7, 9), 16)
    if (type === 0x04) base = parseInt(line.slice(9, 13), 16) * 0x10000
    if (type === 0x02) base = parseInt(line.slice(9, 13), 16) * 0x10
    if (type !== 0x00) continue
    for (let i = 0; i < count; i++) memory.set(base + offset + i, parseInt(line.slice(9 + 2 * i, 11 + 2 * i), 16))
  }
  return memory
}

const [out, ...parts] = process.argv.slice(2)
if (!out || parts.length < 2) {
  console.error('usage: universal_hex.mjs <out.hex> <boardId>=<in.hex> <boardId>=<in.hex> ...')
  process.exit(2)
}
const hexes = parts.map((part) => {
  const [boardId, file] = part.split('=')
  return { boardId: Number(boardId), hex: fs.readFileSync(file, 'ascii') }
})
const universal = createUniversalHex(hexes)
for (const part of separateUniversalHex(universal)) {
  const source = memoryOf(hexes.find((hex) => hex.boardId === part.boardId).hex)
  const found = memoryOf(part.hex)
  const same = found.size === source.size && [...source].every(([address, byte]) => found.get(address) === byte)
  if (!same) {
    console.error(`the part for board id 0x${part.boardId.toString(16)} does not carry its source's bytes`)
    process.exit(1)
  }
}
fs.writeFileSync(out, universal)
console.log(require('@microbit/microbit-universal-hex/package.json').version)
