/**
 * Packs whose driver is fetched from its own repository at a pinned version (`pack.fetch`,
 * docs/design-driver-import.md), and the compatibility layer uploaded with them (`compat/*.py`, our own code).
 * The driver's files are never part of this package: a pack lists their URLs and sha256, and the editor fetches
 * them when the pack is added.
 */
import { compatFiles, compatMicrobitFiles } from './bundled-files'
import type { BlockPack, BoardManifest } from './types'
import type { Checker } from './validation'

/** The modules of the compatibility layer, in the order an upload writes them. */
export const COMPAT_MODULES = [
  'spotpear_time',
  'spotpear_parts',
  'busio',
  'digitalio',
  'board',
  'spotpear_screens',
] as const

/**
 * The compatibility modules each one imports: a pack that lists one lists these too (spotpear_parts installs
 * spotpear_time as `time` where the firmware's has no monotonic(); board builds its buses with busio and
 * spotpear_parts).
 */
export const COMPAT_NEEDS: Readonly<Partial<Record<(typeof COMPAT_MODULES)[number], readonly string[]>>> = {
  spotpear_parts: ['spotpear_time', 'busio'],
  board: ['busio', 'spotpear_parts'],
}

const FETCH_KEYS = ['module', 'sources', 'compat']
const SOURCE_KEYS = ['name', 'repo', 'version', 'licence', 'files']
const FILE_KEYS = ['url', 'sha256', 'as']
const MODULE = /^[A-Za-z_][A-Za-z0-9_]*$/
/** A path under `/lib` on the board: identifiers separated by `/`, ending in `.py`. */
const LIB_PATH = /^(?:[A-Za-z_][A-Za-z0-9_]*\/)*[A-Za-z_][A-Za-z0-9_]*\.py$/
const SHA256 = /^[0-9a-f]{64}$/
/** A ref that pins: a tag that is not a branch name, or a commit. */
const BRANCHES = new Set(['main', 'master', 'HEAD', 'develop', 'dev', 'trunk'])
const RAW_GITHUB = /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/([^/]+)\//

/**
 * The layers of the compatibility layer other than the ESP32's, by the board's MicroPython module
 * (`manifest.python.module`): the micro:bit's has its own `busio`, `digitalio` and `board` over the `microbit`
 * module (docs/design-driver-import-microbit.md).
 */
export type CompatTarget = 'microbit'

/** The boards whose layer is not the ESP32's, by id, for the validator (it has no manifests at hand). */
const COMPAT_TARGET_BOARDS: Readonly<Record<string, CompatTarget>> = { 'bbc-microbit': 'microbit' }

const TARGET_NAMES: Readonly<Record<CompatTarget, string>> = { microbit: 'micro:bit' }

const moduleName = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.py$/, '')

/**
 * The layer a board gets.
 * @param manifest - the board manifest
 * @returns `microbit` for a board whose MicroPython is the micro:bit's, else null (the ESP32 layer)
 */
export function compatTarget(manifest: Pick<BoardManifest, 'python'>): CompatTarget | null {
  return manifest.python.module === 'microbit' ? 'microbit' : null
}

/**
 * The text of every compatibility module, by module name.
 * @param target - the layer: null for the ESP32 boards, `microbit` for the micro:bit (its own `busio`, `digitalio`
 * and `board`; `spotpear_screens` needs LVGL and is not part of it)
 * @returns `{busio: '...', ...}`
 */
export function compatModules(target: CompatTarget | null = null): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [path, text] of Object.entries(compatFiles)) out[moduleName(path)] = text
  if (target === 'microbit') {
    delete out.spotpear_screens
    for (const [path, text] of Object.entries(compatMicrobitFiles)) out[moduleName(path)] = text
  }
  return out
}

/**
 * The top-level modules (or packages) a pack's fetch list puts in `/lib`.
 * @param pack - a validated pack
 * @returns their names, sorted, or [] when the pack fetches nothing
 */
export function fetchedModuleNames(pack: BlockPack): string[] {
  const names = new Set<string>()
  for (const source of pack.fetch?.sources ?? []) {
    for (const file of source.files) names.add(file.as.replace(/[/.].*$/, ''))
  }
  return [...names].sort()
}

/**
 * Checks `pack.fetch` (called by validatePack).
 * @param c - the pack's checker
 * @param value - `pack.fetch` as parsed
 * @param version - the pack's `packVersion`
 * @param boards - the pack's `boards`: a compatibility module must exist in the layer of each
 */
export function checkFetch(c: Checker, value: unknown, version: number | null, boards: readonly string[] = []): void {
  const f = c.object('pack.fetch', value, false)
  if (!f) return
  if (version === 1) c.fail('pack.fetch', 'needs packVersion 2')
  c.onlyKeys('pack.fetch', f, FETCH_KEYS)
  const module = c.string('pack.fetch.module', f.module, true, MODULE, 'expected a Python module name')
  const seen = new Set<string>()
  const sources = c.array('pack.fetch.sources', f.sources, true, true)
  sources?.forEach((source, i) => {
    const path = `pack.fetch.sources[${i}]`
    const s = c.object(path, source)
    if (!s) return
    c.onlyKeys(path, s, SOURCE_KEYS)
    c.string(`${path}.name`, s.name)
    c.string(`${path}.repo`, s.repo, true, /^https:\/\//, 'expected an https:// address')
    const version = c.string(`${path}.version`, s.version)
    c.string(`${path}.licence`, s.licence, true, /\S/, 'expected the licence (an SPDX id such as "MIT")')
    const files = c.array(`${path}.files`, s.files, true, true)
    files?.forEach((file, j) => {
      const fp = `${path}.files[${j}]`
      const x = c.object(fp, file)
      if (!x) return
      c.onlyKeys(fp, x, FILE_KEYS)
      const url = c.string(`${fp}.url`, x.url, true, /^https:\/\/\S+$/, 'expected an https:// address')
      const ref = url !== null ? RAW_GITHUB.exec(url)?.[1] : undefined
      if (ref !== undefined && version !== null) {
        if (ref !== version) c.fail(`${fp}.url`, `the version in the URL ("${ref}") must be the source's version`)
        else if (BRANCHES.has(ref)) c.fail(`${path}.version`, 'must pin the files: a tag or a commit, not a branch')
      }
      c.string(`${fp}.sha256`, x.sha256, true, SHA256, 'expected the sha256 of the file (64 lower-case hex digits)')
      const as = c.string(`${fp}.as`, x.as, true, LIB_PATH, 'expected a path such as "pkg/module.py" under /lib')
      if (as !== null) {
        if (seen.has(as)) c.fail(`${fp}.as`, `"${as}" is listed twice`)
        seen.add(as)
      }
    })
  })
  if (
    module !== null &&
    seen.size &&
    !seen.has(`${module}.py`) &&
    ![...seen].some((p) => p.startsWith(`${module}/`))
  ) {
    c.fail('pack.fetch.module', `no file of fetch is the module "${module}" (${module}.py or ${module}/...)`)
  }
  const compat = c.stringArray('pack.fetch.compat', f.compat, false)
  const targets = [...new Set(boards.map((board) => COMPAT_TARGET_BOARDS[board]).filter(Boolean))]
  const layers = targets.map((target) => [target, compatModules(target)] as const)
  compat?.forEach((name, i) => {
    if (!(COMPAT_MODULES as readonly string[]).includes(name)) {
      c.fail(
        `pack.fetch.compat[${i}]`,
        `unknown compatibility module "${name}" (known: ${COMPAT_MODULES.join(', ')})`,
      )
    } else {
      for (const [target, modules] of layers) {
        if (!(name in modules)) c.fail(`pack.fetch.compat[${i}]`, `${name} has no ${TARGET_NAMES[target]} version`)
      }
    }
    for (const need of COMPAT_NEEDS[name as keyof typeof COMPAT_NEEDS] ?? []) {
      if (!compat.includes(need)) c.fail('pack.fetch.compat', `${name} needs ${need}: list it too`)
    }
  })
}
