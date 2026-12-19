#!/usr/bin/env node
/**
 * Draft a driver pack from a spec (docs/design-driver-import.md): fetch the driver's files at the pinned version
 * into a cache (sha256 checked, or computed and written into the draft when the spec has none), compile each with
 * mpy-cross 1.29 (the ESP32 boards) and 1.18 (the micro:bit) to report whether it builds, read the class's API and
 * write a draft pack folder: pack.json with the pinned fetch list, blocks.draft.json from the API, part.yaml and a
 * report. With `--curation FILE` the curated blocks.json is written too. Nothing fetched is run.
 *
 *   npm run build && node scripts/draft.mjs <spec.json> --out <dir> [--curation <curation.json>] [--cache <dir>]
 *
 * The spec: {id, name, description, category, boards, bus ("i2c" | "pin"), part ("i2c" | "spi" | "data-pin"),
 * module (the import path of the class), className, classFile (the `as` of the file with the class), addresses,
 * circuitpython, args, fetch (as pack.json's, sha256 optional)}.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assertBlocks, assertPack } from '@spotpear/boards'
import { compile } from '@spotpear/mpy-cross'
import { applyCuration, draftPack, draftPart, fetchDriverFiles, scanPythonApi } from '../dist/index.js'

const args = process.argv.slice(2)
const option = (name, fallback = null) => {
  const i = args.indexOf(name)
  return i === -1 ? fallback : args[i + 1]
}
const specPath = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'))
if (!specPath || !option('--out')) {
  console.error('usage: draft.mjs <spec.json> --out <dir> [--curation <file>] [--cache <dir>]')
  process.exit(64)
}
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'))
const out = path.resolve(option('--out'))
const cacheDir = path.resolve(option('--cache', path.join(os.homedir(), '.cache/spotpear/driver-import/files')))

// One folder per file, named by its sha256.
const cache = {
  get: async (sha) => {
    const dir = path.join(cacheDir, sha)
    if (!fs.existsSync(dir)) return null
    const [name] = fs.readdirSync(dir)
    return name ? fs.readFileSync(path.join(dir, name), 'utf8') : null
  },
  put: async (sha, text) => {
    const dir = path.join(cacheDir, sha)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'file.py'), text)
  },
}

// Files without a sha256 are pinned now: fetched once, hashed, and the hash written into the draft.
const { sha256Hex } = await import('../dist/index.js')
for (const source of spec.fetch.sources) {
  for (const file of source.files) {
    if (file.sha256) continue
    const response = await fetch(file.url)
    if (!response.ok) throw new Error(`${file.url}: HTTP ${response.status}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    file.sha256 = await sha256Hex(bytes)
    await cache.put(file.sha256, new TextDecoder().decode(bytes))
  }
}

const report = []
const files = await fetchDriverFiles(spec.fetch, {
  cache,
  onProgress: (p) => {
    if (p.phase === 'done') {
      report.push(
        `fetched ${p.file.as} (${p.bytes} bytes${p.cached ? ', cached' : ''}) from ${p.source.repo} ${p.source.version} ` +
          `(${p.source.licence})`,
      )
    }
  },
})
for (const file of files) {
  for (const micropython of ['1.29', '1.18']) {
    try {
      const { mpy } = await compile(file.text, { micropython, file: path.basename(file.as) })
      report.push(`compiled ${file.as} with mpy-cross ${micropython}: ${mpy.length} bytes`)
    } catch (e) {
      report.push(`compiled ${file.as} with mpy-cross ${micropython}: FAILED ${e.message}`)
    }
  }
}
const classFile = files.find((f) => f.as === spec.classFile)
if (!classFile) throw new Error(`classFile ${spec.classFile} is not in the fetch list`)
const api = scanPythonApi(classFile.text)
const draft = draftPack(api, { ...spec, fetch: spec.fetch })
for (const why of draft.skipped) report.push(`left out: ${why}`)

fs.mkdirSync(out, { recursive: true })
const json = (value) => JSON.stringify(value, null, 2) + '\n'
fs.writeFileSync(path.join(out, 'pack.json'), json(assertPack(draft.pack)))
fs.writeFileSync(path.join(out, 'blocks.draft.json'), json(assertBlocks(draft.blocks)))
const curationPath = option('--curation')
if (curationPath) {
  const curated = applyCuration(draft.blocks, JSON.parse(fs.readFileSync(curationPath, 'utf8')))
  fs.writeFileSync(path.join(out, 'blocks.json'), json(assertBlocks(curated)))
}
fs.writeFileSync(
  path.join(out, 'part.yaml'),
  draftPart({
    id: spec.id.replace(/^drv-/, ''),
    name: spec.name,
    description: spec.description ?? '',
    category: spec.category ?? 'sensors',
    pack: spec.id,
    bus: spec.part ?? (spec.bus === 'i2c' ? 'i2c' : 'data-pin'),
    addresses: spec.addresses,
  }),
)
fs.writeFileSync(path.join(out, 'report.txt'), report.join('\n') + '\n')
console.log(report.join('\n'))
console.log(`draft written to ${out}`)
