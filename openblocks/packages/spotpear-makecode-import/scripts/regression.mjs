#!/usr/bin/env node
// Run the importer over a folder of extension folders (each with a pxt.json, as tools/makecode-survey/fetch.sh
// downloads them) and count the outcomes. Needs `npm run build` first.
//
//   node scripts/regression.mjs <folder-of-extensions> [results.json] [drivers-folder]
//                               [--baseline summary.json] [--write-baseline summary.json]
//
// Outcomes: "valid" (pack.json and blocks.json pass the validators and there is at least one block), "no blocks",
// "invalid" (a validator refuses the draft), "not imported" (an ImportError: nothing to import) and "crash" (any
// other exception: a bug of the importer). Per target (the micro:bit, the SpotPear ESP32 boards): how many valid
// drafts have a block that works there, how many have nothing left out there, and why blocks are left out. With a
// drivers folder, every driver is written there (<extension>.py, esp32/<extension>.py) to be compiled. The sources
// are read as data, never run.
//
// The counts are a summary (extensions, outcomes, and per target the valid drafts, those with nothing left out and
// the blocks that work). --write-baseline writes it to a file; --baseline compares it with one and fails when a count
// got worse: more crashes or invalid drafts, fewer valid drafts, fewer with nothing left out, fewer blocks that work
// (tools/makecode-survey/regression-baseline.json, the weekly .github/workflows/makecode-regression.yml).
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { importExtension } from '../dist/index.js'

const args = process.argv.slice(2)
const option = (name) => {
  const i = args.indexOf(name)
  return i < 0 ? undefined : (args.splice(i, 2)[1] ?? '')
}
const baselineFile = option('--baseline')
const writeBaselineFile = option('--write-baseline')
const [root, out, driversDir] = args
if (!root || baselineFile === '' || writeBaselineFile === '') {
  console.error(
    'usage: regression.mjs <folder-of-extensions> [results.json] [drivers-folder] ' +
      '[--baseline summary.json] [--write-baseline summary.json]',
  )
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
    const { report, driver, targetDrivers } = await importExtension(read(dir), { typescript: ts })
    const ok = report.checks.pack.ok && report.checks.blocks.ok
    if (driversDir) {
      fs.mkdirSync(path.join(driversDir, 'esp32'), { recursive: true })
      fs.writeFileSync(path.join(driversDir, `${name}.py`), driver)
      for (const [file, text] of Object.entries(targetDrivers)) {
        fs.writeFileSync(path.join(driversDir, path.dirname(file), `${name}.py`), text)
      }
    }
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
      targets: Object.fromEntries(
        report.targets.map((t) => [
          t.name,
          {
            unavailable: t.unavailable.length,
            flagged: t.flagged.length,
            reasons: t.unavailable.map((u) => u.reason),
          },
        ]),
      ),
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
// A block works on the micro:bit unless C++ it needs is missing there (natives are built for the micro:bit); on
// another target unless the target lists it. "Nothing left out": no flagged item, and nothing unavailable there.
const valid = imported.filter((r) => r.outcome === 'valid')
const summary = {
  extensions: results.length,
  ...Object.fromEntries(['valid', 'no blocks', 'invalid', 'not imported', 'crash'].map((o) => [o, count(o)])),
  blocks: sum('blocks'),
  targets: { 'micro:bit': { valid: valid.length, 'nothing left out': clean } },
}
console.log('per target:')
console.log(`  micro:bit: valid ${valid.length}, with nothing left out ${clean}`)
for (const target of [...new Set(valid.flatMap((r) => Object.keys(r.targets)))]) {
  const usable = valid.filter((r) => r.targets[target].unavailable < r.blocks)
  const whole = valid.filter(
    (r) => r.flagged === 0 && r.targets[target].unavailable === 0 && !r.targets[target].flagged,
  )
  const blocks = valid.reduce((n, r) => n + r.blocks - r.targets[target].unavailable, 0)
  summary.targets[target] = { valid: usable.length, 'nothing left out': whole.length, 'blocks that work': blocks }
  console.log(
    `  ${target}: valid ${usable.length}, with nothing left out ${whole.length}, ` +
      `blocks that work ${blocks} of ${sum('blocks')}`,
  )
  const why = {}
  for (const r of valid) {
    for (const reason of r.targets[target].reasons) {
      const key = reason.replace(/pin P\d+/, 'pin Pn').replace(/native module \w+/, 'native module')
      why[key] = (why[key] || 0) + 1
    }
  }
  console.log(`  ${target}: why blocks are left out (blocks):`)
  for (const [reason, n] of Object.entries(why)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10))
    console.log(`    ${n}  ${reason}`)
}
for (const r of results.filter((x) => x.outcome === 'crash'))
  console.log(`CRASH ${r.name}: ${r.error.split('\n')[0]}`)
if (out) fs.writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`)
process.exitCode = count('crash') ? 1 : 0

if (writeBaselineFile) {
  fs.writeFileSync(writeBaselineFile, `${JSON.stringify(summary, null, 2)}\n`)
  console.log(`baseline written to ${writeBaselineFile}`)
}
if (baselineFile) {
  // Each count, and whether more is better (true) or worse (false); the others are shown, not judged.
  const judged = { valid: true, invalid: false, crash: false }
  const judgedPerTarget = { valid: true, 'nothing left out': true, 'blocks that work': true }
  const base = JSON.parse(fs.readFileSync(baselineFile, 'utf8'))
  const worse = []
  const better = []
  const compare = (label, now, was, higherIsBetter) => {
    if (was === undefined) return
    const sign = now === was ? '' : now > was ? ` (+${now - was})` : ` (${now - was})`
    console.log(`  ${label}: ${now ?? 'missing'}, baseline ${was}${sign}`)
    if (higherIsBetter === undefined || now === was) return
    if (now === undefined || now < was === higherIsBetter) worse.push(label)
    else better.push(label)
  }
  console.log(`against the baseline ${baselineFile}:`)
  for (const key of ['extensions', 'valid', 'no blocks', 'invalid', 'not imported', 'crash', 'blocks'])
    compare(key, summary[key], base[key], judged[key])
  for (const [target, counts] of Object.entries(base.targets ?? {}))
    for (const [key, was] of Object.entries(counts))
      compare(`${target} ${key}`, summary.targets[target]?.[key], was, judgedPerTarget[key])
  if (summary.extensions !== base.extensions)
    console.log(`  (${summary.extensions} extensions read, the baseline had ${base.extensions}: a fetch problem?)`)
  if (worse.length) {
    console.log(`WORSE than the baseline: ${worse.join(', ')}`)
    process.exitCode = 1
  } else if (better.length) {
    console.log(`better than the baseline: ${better.join(', ')}; update it with --write-baseline`)
  } else {
    console.log('as the baseline')
  }
}
