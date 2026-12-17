// Builds the C++ of every surveyed MakeCode extension (docs/makecode/makecode-native-extensions.json)
// for one firmware, as the editor would, and counts what compiles and what links: the coverage numbers
// of README.MakeCode.md. The sources are untrusted; they are only compiled (clang.wasm) and linked.
//
// node --experimental-strip-types scripts/coverage.ts --survey ../../../docs/makecode/makecode-native-extensions.json \
//   --src ~/.cache/spotpear/ext-survey/src --clang-wasm clang.wasm --headers spotpear-esp32c3-abi1.headers.tar.gz \
//   --firmware firmware/spotpear-esp32c3-abi1.json --out coverage-c3.json
//
// --src has one folder per extension, its repository with / as _ (e.g. siyeenove_pxt_pybit). The report
// counts extensions that compile, that link (and of those, how many expose every //% function), and the
// missing pieces: headers not found, other compile errors, and symbols neither the module nor the
// firmware's function table defines.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parseArgs } from 'node:util'
import { buildNativeModule, type FirmwareInfo } from '../src/build.ts'
import { createWasiClang } from '../src/clang.ts'

const { values } = parseArgs({
  options: {
    survey: { type: 'string' },
    src: { type: 'string' },
    'clang-wasm': { type: 'string' },
    headers: { type: 'string' },
    firmware: { type: 'string' },
    out: { type: 'string' },
    only: { type: 'string' },
  },
})
const { survey, src, 'clang-wasm': clangWasm, headers, firmware, out } = values
if (!survey || !src || !clangWasm || !headers || !firmware || !out) {
  throw new Error(
    'usage: coverage.ts --survey F.json --src DIR --clang-wasm F --headers F --firmware F.json --out F.json [--only REPO]',
  )
}

interface SurveyEntry {
  repo: string
  native_files: string[]
}
interface Result {
  repo: string
  status: 'linked' | 'compile-error' | 'link-error' | 'no-functions' | 'no-sources'
  functions?: number
  skipped?: number
  size?: number
  missingHeaders?: string[]
  errors?: string[]
  undefined?: string[]
}

const NATIVE = /\.(cpp|h|hpp|c)$/
const fw = JSON.parse(readFileSync(firmware, 'utf8')) as FirmwareInfo
const clang = createWasiClang({
  wasm: () => Promise.resolve(readFileSync(clangWasm)),
  headers: () => Promise.resolve(readFileSync(headers)),
})

/**
 * The extension's C and C++ files, by path relative to its folder.
 * @param dir the extension's folder
 * @returns the files' text
 */
function sources(dir: string): Record<string, string> {
  const files: Record<string, string> = {}
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      if (name === 'node_modules' || name.startsWith('.')) continue
      if (statSync(p).isDirectory()) walk(p)
      else if (NATIVE.test(name)) files[relative(dir, p)] = readFileSync(p, 'utf8')
    }
  }
  walk(dir)
  return files
}

const entries = (JSON.parse(readFileSync(survey, 'utf8')) as SurveyEntry[]).filter(
  (e) => e.native_files.some((f) => /\.(cpp|c|h)$/.test(f)) && (!values.only || e.repo === values.only),
)
const results: Result[] = []
for (const e of entries) {
  const dir = join(src, e.repo.replace('/', '_'))
  const cpp = existsSync(dir) ? sources(dir) : {}
  if (!Object.keys(cpp).some((f) => f.endsWith('.cpp'))) {
    results.push({ repo: e.repo, status: 'no-sources' })
    continue
  }
  const module = `ext_${e.repo.replace(/\W/g, '_').toLowerCase()}`.slice(0, 40)
  try {
    const r = await buildNativeModule({ cpp, module, firmware: fw, clang })
    results.push({
      repo: e.repo,
      status: 'linked',
      functions: r.functions.length,
      skipped: r.warnings.filter((w) => w.includes(' skipped ')).length,
      size: r.mpy.length,
    })
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err)
    if (text.includes('no //% functions')) {
      results.push({ repo: e.repo, status: 'no-functions' })
    } else if (text.includes('clang failed')) {
      const missingHeaders = [
        ...new Set([...text.matchAll(/fatal error: '([^']+)' file not found/g)].map((m) => m[1])),
      ]
      const errors = [...new Set([...text.matchAll(/error: (.*)/g)].map((m) => m[1]))]
      results.push({ repo: e.repo, status: 'compile-error', missingHeaders, errors: errors.slice(0, 5) })
    } else {
      const undef = [...new Set([...text.matchAll(/undefined symbol: (\S+?):/g)].map((m) => m[1]))]
      results.push({
        repo: e.repo,
        status: 'link-error',
        undefined: undef,
        errors: undef.length ? undefined : [text.split('\n')[0]],
      })
    }
  }
  const last = results[results.length - 1]
  console.log(`${last.status.padEnd(13)} ${e.repo}`)
}

const count = (s: Result['status']) => results.filter((r) => r.status === s).length
const tally = (pick: (r: Result) => string[] | undefined) => {
  const t = new Map<string, number>()
  for (const r of results) for (const k of pick(r) ?? []) t.set(k, (t.get(k) ?? 0) + 1)
  return [...t].sort((a, b) => b[1] - a[1]).slice(0, 40)
}
const linked = results.filter((r) => r.status === 'linked')
const summary = {
  firmware: fw.name,
  extensions: results.length,
  noSources: count('no-sources'),
  compiled: results.length - count('compile-error') - count('no-sources'),
  linked: linked.length,
  linkedEveryFunction: linked.filter((r) => !r.skipped).length,
  functions: linked.reduce((n, r) => n + (r.functions ?? 0), 0),
  noFunctions: count('no-functions'),
  compileErrors: count('compile-error'),
  linkErrors: count('link-error'),
  medianSize: linked.map((r) => r.size ?? 0).sort((a, b) => a - b)[Math.floor(linked.length / 2)] ?? 0,
  missingHeaders: tally((r) => r.missingHeaders),
  undefinedSymbols: tally((r) => r.undefined),
  compileErrorKinds: tally((r) => (r.missingHeaders?.length ? [] : r.errors?.slice(0, 1))),
}
writeFileSync(out, JSON.stringify({ summary, results }, null, 1))
const { missingHeaders, undefinedSymbols, compileErrorKinds, ...counts } = summary
console.log(counts)
console.log('missing headers:', missingHeaders.slice(0, 15))
console.log('undefined symbols:', undefinedSymbols.slice(0, 25))
console.log('other compile errors:', compileErrorKinds.slice(0, 10))
