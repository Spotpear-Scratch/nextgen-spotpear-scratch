#!/usr/bin/env node
// Run the importer over a folder of extension folders (each with a pxt.json, as tools/makecode-survey/fetch.sh
// downloads them) and count the outcomes. Needs `npm run build` first.
//
//   node scripts/regression.mjs <folder-of-extensions> [results.json]
//
// Outcomes: "valid" (pack.json and blocks.json pass the validators and there is at least one block), "no blocks",
// "invalid" (a validator refuses the draft), "not imported" (an ImportError: nothing to import) and "crash" (any
// other exception: a bug of the importer). The sources are read as data, never run.
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { importExtension } from '../dist/index.js'

const [root, out] = process.argv.slice(2)
if (!root) {
  console.error('usage: regression.mjs <folder-of-extensions> [results.json]')
  process.exit(2)
}

const read = (dir) => {
  const files = { 'pxt.json': fs.readFileSync(path.join(dir, 'pxt.json'), 'utf8') }
  let listed = []
  try {
    listed = JSON.parse(files['pxt.json']).files || []
  } catch {
    return files
  }
  for (const f of listed) {
    const p = path.join(dir, f)
    if (typeof f === 'string' && !f.includes('..') && fs.existsSync(p) && fs.statSync(p).isFile()) {
      files[f] = fs.readFileSync(p, 'utf8')
    }
  }
  const locales = path.join(dir, '_locales')
  if (fs.existsSync(locales)) {
    for (const lang of fs.readdirSync(locales)) {
      if (!fs.statSync(path.join(locales, lang)).isDirectory()) continue
      for (const f of fs.readdirSync(path.join(locales, lang)).filter((x) => x.endsWith('-strings.json'))) {
        files[`_locales/${lang}/${f}`] = fs.readFileSync(path.join(locales, lang, f), 'utf8')
      }
    }
  }
  return files
}

const results = []
const started = Date.now()
for (const name of fs.readdirSync(root).sort()) {
  const dir = path.join(root, name)
  if (!fs.existsSync(path.join(dir, 'pxt.json'))) continue
  const t0 = Date.now()
  try {
    const { report } = await importExtension(read(dir), { typescript: ts })
    const ok = report.checks.pack.ok && report.checks.blocks.ok
    results.push({
      name,
      outcome: !ok ? 'invalid' : report.blockCount ? 'valid' : 'no blocks',
      blocks: report.blockCount,
      translated: report.translated.length,
      flagged: report.flagged.length,
      flaggedFunctions: new Set(report.flagged.map((f) => f.name)).size,
      reasons: report.flagged.map((f) => f.reason),
      native: report.native.length,
      events: report.events.length,
      hats: report.events.filter((e) => e.hat).length,
      dropped: report.droppedBlocks.length,
      languages: report.languages.length,
      errors: [...report.checks.pack.errors, ...report.checks.blocks.errors],
      ms: Date.now() - t0,
    })
  } catch (e) {
    results.push({ name, outcome: e.name === 'ImportError' ? 'not imported' : 'crash', error: String(e.stack || e) })
  }
}

const count = (outcome) => results.filter((r) => r.outcome === outcome).length
const sum = (key) => results.reduce((n, r) => n + (r[key] || 0), 0)
const imported = results.filter((r) => 'blocks' in r)
const clean = imported.filter((r) => r.outcome === 'valid' && r.flagged === 0).length
console.log(`extensions: ${results.length} in ${((Date.now() - started) / 1000).toFixed(1)} s`)
for (const o of ['valid', 'no blocks', 'invalid', 'not imported', 'crash']) console.log(`  ${o}: ${count(o)}`)
console.log(`  valid with nothing flagged: ${clean}`)
console.log(`blocks: ${sum('blocks')}, dropped blocks: ${sum('dropped')}, translations: ${sum('languages')} files`)
console.log(
  `functions translated cleanly: ${sum('translated')}, functions with flagged items: ${sum('flaggedFunctions')}`,
)
console.log(
  `flagged items: ${sum('flagged')}, C++ functions: ${sum('native')}, event functions: ${sum('events')} ` +
    `(${sum('hats')} became hats)`,
)
const reasons = {}
for (const r of imported) {
  for (const why of r.reasons) {
    const key = why.replace(/no MicroPython mapping for (\w+)\.\w+/, 'no MicroPython mapping for $1.*')
    reasons[key] = (reasons[key] || 0) + 1
  }
}
console.log('most common reasons:')
for (const [why, n] of Object.entries(reasons)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 15))
  console.log(`  ${n}  ${why}`)
for (const r of results.filter((x) => x.outcome === 'crash'))
  console.log(`CRASH ${r.name}: ${r.error.split('\n')[0]}`)
if (out) fs.writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`)
process.exitCode = count('crash') ? 1 : 0
