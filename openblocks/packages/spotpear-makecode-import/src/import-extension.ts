/**
 * A MakeCode extension's files -> a draft SpotPear block pack (pack.json, blocks.json, MicroPython driver,
 * translations) and a report of what needs a person. Runs in the browser and in Node: the files come in memory
 * and the TypeScript compiler is loaded only when an extension is imported.
 */
import {
  PACK_VERSION,
  getBundledBoard,
  makeCodeSettingValues,
  validateBlocks,
  validatePack,
  type BlockPack,
  type BoardBlocks,
  type TextPack,
} from '@spotpear/boards'
import { ESP32_BOARDS, esp32Driver, missingItems, unavailableBlocks } from './esp32'
import { ImportError, translate, blockText } from './translator'
import type {
  CheckResult,
  ExtensionDependency,
  ExtensionFiles,
  ImportOptions,
  ImportReport,
  ImportResult,
  NativeModule,
  PxtJson,
  TargetReport,
  TypeScriptModule,
} from './types'

const LOCALE_FILE = /^_locales\/([^/]+)\/[^/]+-strings\.json$/
const MICROBIT = 'bbc-microbit'

/**
 * Load the TypeScript compiler. A dynamic import, so a bundler puts the compiler (about 9 MB) in a chunk of its
 * own that is fetched the first time an extension is imported.
 * @returns the compiler module
 */
export async function loadTypeScript(): Promise<TypeScriptModule> {
  const mod = (await import('typescript')) as Partial<TypeScriptModule> & { default?: TypeScriptModule }
  // CommonJS seen through ESM: the namespace's `default` is the module.
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- one of the two shapes is always there
  return typeof mod.createProgram === 'function' ? (mod as TypeScriptModule) : mod.default!
}

/**
 * Read and check an extension's `pxt.json`.
 * @param text - the file's text
 * @returns the parsed file
 */
export function parsePxtJson(text: string): PxtJson {
  let pxt: unknown
  try {
    pxt = JSON.parse(text)
  } catch (e) {
    throw new ImportError(`pxt.json is not valid JSON: ${(e as Error).message}`)
  }
  const p = pxt as Partial<PxtJson> | null
  if (!p || typeof p !== 'object' || typeof p.name !== 'string' || !Array.isArray(p.files)) {
    throw new ImportError('pxt.json has no "name" or no "files": this is not a MakeCode extension.')
  }
  return { ...p, files: p.files.filter((f): f is string => typeof f === 'string') } as PxtJson
}

/**
 * Dependencies the importer knows: parts of the micro:bit's MakeCode, and extensions it translates to MicroPython's
 * own modules. Anything else on GitHub is fetched and imported as a draft pack of its own (fetchWithDependencies).
 */
const KNOWN_DEPENDENCIES: Partial<Record<string, { kind: 'core' | 'mapped'; note: string }>> = {
  core: { kind: 'core', note: "the micro:bit's own API" },
  base: { kind: 'core', note: "the micro:bit's own API" },
  microphone: { kind: 'core', note: "the micro:bit V2's microphone" },
  radio: { kind: 'mapped', note: "micro:bit MicroPython's radio (it does not talk to MakeCode's radio blocks)" },
  neopixel: { kind: 'mapped', note: "MicroPython's neopixel module" },
  'pxt-neopixel': { kind: 'mapped', note: "MicroPython's neopixel module" },
  bluetooth: { kind: 'core', note: 'not available: micro:bit MicroPython has no Bluetooth' },
}

/**
 * The dependencies `pxt.json` names, and what the importer makes of each.
 * @param pxt - the extension's pxt.json
 * @returns name, version spec and kind of each
 */
export function dependenciesOf(pxt: PxtJson): ExtensionDependency[] {
  return Object.entries(pxt.dependencies ?? {}).map(([name, spec]) => {
    const known = KNOWN_DEPENDENCIES[name]
    const text = String(spec)
    if (known && (known.kind === 'mapped' || text === '*'))
      return { name, spec: text, kind: known.kind, note: known.note }
    return { name, spec: text, kind: text.startsWith('github:') ? 'github' : text === '*' ? 'core' : 'other' }
  })
}

const kebab = (s: string): string =>
  s
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()

const check = (result: { ok: boolean; errors: { path: string; message: string }[] }): CheckResult => ({
  ok: result.ok,
  errors: result.errors.map((e) => `${e.path}: ${e.message}`),
})

/**
 * Features the board needs, read from the driver's Python.
 * @param python - the driver
 * @returns pack.json feature names
 */
const featuresOf = (python: string): string[] => {
  const features: string[] = []
  if (/\.(read|write)_digital\(|\.set_pull\(|time_pulse_us/.test(python)) features.push('gpio')
  if (/\.write_analog\(|_servo_(write|pulse)\(/.test(python)) features.push('pwm')
  if (python.includes('.read_analog(')) features.push('adc')
  if (/\bi2c\./.test(python)) features.push('i2c')
  if (/\bspi\./.test(python)) features.push('spi')
  if (/\buart\./.test(python)) features.push('uart')
  return features
}

/**
 * The blocks that reach C++: their code calls a driver function that calls a native module, directly or through
 * other driver functions.
 * @param driver - the driver's Python
 * @param moduleName - the driver's module name
 * @param nativeModules - the native modules' names
 * @param blocks - the pack's blocks
 * @returns their opcodes
 */
function blocksCallingNative(
  driver: string,
  moduleName: string,
  nativeModules: string[],
  blocks: BoardBlocks,
): string[] {
  if (!nativeModules.length) return []
  // The driver's top-level functions with their bodies (nested defs belong to the function around them).
  const defs = new Map<string, string>()
  let current: string | null = null
  for (const line of driver.split('\n')) {
    const m = /^def (\w+)\(/.exec(line)
    if (m) defs.set((current = m[1]), '')
    else if (/^\S/.test(line)) current = null
    if (current !== null) defs.set(current, `${defs.get(current) ?? ''}${line}\n`)
  }
  const calls = (body: string, name: string) => new RegExp(`(?<![\\w.])${name}\\(`).test(body)
  const native = new Set(
    [...defs].filter(([, body]) => nativeModules.some((m) => body.includes(`__import__("${m}")`))).map(([n]) => n),
  )
  for (let grew = true; grew;) {
    grew = false
    for (const [name, body] of defs) {
      if (!native.has(name) && [...native].some((n) => calls(body, n))) {
        native.add(name)
        grew = true
      }
    }
  }
  const opcodes: string[] = []
  const all = [...blocks.categories.flatMap((c) => c.blocks), ...(blocks.hats ?? [])]
  for (const b of all) {
    if (typeof b !== 'object') continue
    const code = b.python.code ?? b.python.hat?.condition ?? ''
    if ([...native].some((n) => code.includes(`${moduleName}.${n}(`))) opcodes.push(b.opcode)
  }
  return opcodes
}

/**
 * Import a MakeCode extension as a draft block pack for the BBC micro:bit and the SpotPear ESP32 boards.
 * @param files - the extension's files by relative path; `pxt.json` and the files it lists
 * @param options - the compiler to use, and where the files came from
 * @returns the pack, its blocks, the driver, the translations and the report
 */
export async function importExtension(files: ExtensionFiles, options: ImportOptions = {}): Promise<ImportResult> {
  if (typeof files['pxt.json'] !== 'string') throw new ImportError('The extension has no pxt.json.')
  const pxt = parsePxtJson(files['pxt.json'])
  const listed = pxt.files.filter((f) => f.endsWith('.ts') && typeof files[f] === 'string')
  const missing = pxt.files.filter((f) => f.endsWith('.ts') && typeof files[f] !== 'string')
  const sources = Object.fromEntries(listed.map((f) => [f, files[f]]))
  const ts = options.typescript ?? (await loadTypeScript())
  const t = translate(ts, sources, {
    dependencies: Object.fromEntries((options.dependencies ?? []).map((d) => [d.namespace, d.module])),
  })

  const header = [
    `# ${t.moduleName}: MicroPython translation of the MakeCode extension "${pxt.name}" ${pxt.version ?? ''}`.trimEnd(),
    '# for the BBC micro:bit V2. Imported by SpotPear Blocks: a draft that nobody has checked yet.',
    `# Original: ${pxt.license ?? 'licence not stated'} licence${options.source ? `, ${options.source.url}` : ''}`,
  ]
  const driver = `${[...header, '', t.python].join('\n').replace(/\n{3,}/g, '\n\n\n')}\n`

  // MakeCode orders blocks by weight, high first, with a separator between groups.
  const sorted = [...t.blocks].sort((x, y) => y.weight - x.weight)
  const groups: { name: string; blocks: typeof sorted }[] = []
  for (const b of sorted) {
    let g = groups.find((x) => x.name === b.group)
    if (!g) groups.push((g = { name: b.group, blocks: [] }))
    g.blocks.push(b)
  }
  let kept = groups.map((g) => g.blocks.map((b) => b.block))
  const menusOf = (list: BoardBlocks['categories'][number]['blocks']): BoardBlocks['categories'][number]['menus'] =>
    Object.fromEntries(
      Object.entries(t.menus).flatMap(([k, menu]) =>
        menu && list.some((b) => typeof b === 'object' && Object.values(b.arguments ?? {}).some((a) => a.menu === k))
          ? [[k, menu] as const]
          : [],
      ),
    )
  let hats = t.hats
  const blocksOf = (lists: typeof kept, hatList = hats): BoardBlocks => {
    const list = lists.filter((g) => g.length).flatMap((g, i) => (i ? ['---' as const, ...g] : g))
    return {
      categories: [{ ...t.category, blocks: list, menus: menusOf(list) }],
      ...(hatList.length ? { hats: hatList } : {}),
    }
  }
  // A block the validator refuses is left out (and reported), so one odd block does not sink the whole pack.
  const droppedBlocks: ImportReport['droppedBlocks'] = []
  if (!validateBlocks(blocksOf(kept)).ok) {
    kept = kept.map((g) =>
      g.filter((block) => {
        const alone = validateBlocks(blocksOf([[block]], []))
        if (alone.ok) return true
        droppedBlocks.push({ opcode: block.opcode, reason: check(alone).errors.join('; ') })
        return false
      }),
    )
    hats = hats.filter((hat) => {
      const alone = validateBlocks({ categories: [{ ...t.category, blocks: [] }], hats: [hat] })
      if (alone.ok) return true
      droppedBlocks.push({ opcode: hat.opcode, reason: check(alone).errors.join('; ') })
      return false
    })
  }
  const blocksJson = blocksOf(kept)
  const blockCount = kept.flat().length

  const pack: BlockPack = {
    packVersion: PACK_VERSION,
    id: `makecode-${kebab(pxt.name) || 'extension'}`,
    name: `${pxt.name} (imported from MakeCode)`,
    description: `${pxt.description?.trim() ? pxt.description : pxt.name}. Imported from MakeCode: a draft, not checked.`,
    ...(pxt.version && /^\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?$/.test(pxt.version) ? { version: pxt.version } : {}),
    boards: ['bbc-microbit', ...ESP32_BOARDS],
    requires: { features: featuresOf(driver) },
    driver: `${t.moduleName}.py`,
    blocks: 'blocks.json',
  }

  // The same blocks on the SpotPear ESP32 boards, with a driver of their own (esp32.ts).
  const esp32 = esp32Driver(t.parts, [
    `# ${t.moduleName}: MicroPython translation of the MakeCode extension "${pxt.name}" ${pxt.version ?? ''}`.trimEnd(),
    '# for the SpotPear ESP32 boards. Imported by SpotPear Blocks: a draft that nobody has checked yet.',
    header[2],
  ])
  const esp32File = `esp32/${t.moduleName}.py`
  const esp32Unavailable = unavailableBlocks(esp32.missing, t.moduleName, blocksJson)
  pack.targets = Object.fromEntries(
    ESP32_BOARDS.map((board) => [
      board,
      { driver: esp32File, ...(Object.keys(esp32Unavailable).length ? { unavailable: esp32Unavailable } : {}) },
    ]),
  )
  const targets: TargetReport[] = [
    {
      name: 'esp32',
      boards: ESP32_BOARDS,
      driver: esp32File,
      unavailable: Object.entries(esp32Unavailable).map(([opcode, reason]) => ({ opcode, reason })),
      flagged: missingItems(esp32.missing),
    },
  ]

  // The micro:bit's settings the extension's C++ build asks for (its Bluetooth security), as the board names them.
  const microbitSettings = makeCodeSettingValues(getBundledBoard(MICROBIT).manifest.settings ?? [], pxt.yotta?.config)
  const settings = Object.keys(microbitSettings.values).length
    ? [{ board: MICROBIT, values: microbitSettings.values }]
    : []
  for (const entry of settings) pack.targets[entry.board] = { settings: entry.values }

  // Translations: MakeCode's _locales/<lang>/<name>-strings.json -> the pack's texts by their English text, as
  // the editor's language packs give them (pack.translations, @spotpear/boards makeTranslator).
  const english = new Map<string, string>()
  for (const b of [...kept.flat(), ...hats]) english.set(b.opcode, b.text)
  const translations: Record<string, TextPack> = {}
  for (const [path, text] of Object.entries(files)) {
    const m = LOCALE_FILE.exec(path)
    if (!m) continue
    let strings: Record<string, unknown>
    try {
      strings = JSON.parse(text) as Record<string, unknown>
    } catch {
      continue
    }
    const texts: Record<string, string> = (translations[m[1].toLowerCase()] ??= { texts: {} }).texts ?? {}
    for (const [opcode, bt] of Object.entries(t.blockTexts)) {
      const s = strings[bt.key]
      const from = english.get(opcode)
      if (typeof s === 'string' && from) texts[from] = blockText(s, bt.placeholder)
    }
    for (const [menu, mt] of Object.entries(t.menuTexts)) {
      const items = t.menus[menu]?.items ?? []
      mt.members.forEach((member, i) => {
        const s = strings[`${mt.prefix}.${member}|block`]
        const from = items.at(i)?.text
        if (typeof s === 'string' && from) texts[from] = s
      })
    }
    const category = strings[`${t.namespace}|block`]
    if (typeof category === 'string') texts[t.category.name] = category
  }
  for (const [lang, pack] of Object.entries(translations)) {
    for (const [from, to] of Object.entries(pack.texts ?? {})) if (from === to) delete pack.texts?.[from]
    if (!Object.keys(pack.texts ?? {}).length) delete translations[lang]
  }
  const languages = Object.keys(translations).sort()
  if (languages.length) pack.translations = Object.fromEntries(languages.map((l) => [l, `translations/${l}.json`]))

  const dependencies = dependenciesOf(pxt).map((d): ExtensionDependency => {
    if (d.kind === 'core' || d.kind === 'mapped') return { ...d, status: d.kind }
    const pack = options.dependencies?.find((x) => x.name === d.name)
    if (pack) return { ...d, status: 'imported', pack: pack.pack }
    const note =
      options.dependencyNotes?.[d.name] ??
      (d.kind === 'github' ? 'not fetched' : 'not on GitHub: a file or workspace path')
    return { ...d, status: 'not imported', note }
  })
  const warnings = [...t.warnings, ...microbitSettings.warnings]
  const missingDeps = dependencies.filter((d) => d.status === 'not imported')
  if (missingDeps.length) {
    warnings.push(
      `depends on ${missingDeps.map((d) => `${d.name} (${d.spec})`).join(', ')}, which ` +
        `${missingDeps.length === 1 ? 'was' : 'were'} not imported: calls into ${missingDeps.length === 1 ? 'it' : 'them'} are left for a person`,
    )
  }
  if (!blockCount) warnings.push('no block could be imported')
  if (missing.length) warnings.push(`files listed in pxt.json but not found: ${missing.join(', ')}`)
  const cppFiles = pxt.files.filter((f) => /\.(cpp|c|h|s)$/i.test(f))
  const nativeModules: NativeModule[] = []
  for (const n of t.native) {
    let entry = nativeModules.find((m) => m.module === n.pyModule)
    if (!entry) nativeModules.push((entry = { module: n.pyModule, functions: [], blocks: [] }))
    if (!entry.functions.includes(n.pyFunction)) entry.functions.push(n.pyFunction)
  }
  for (const m of nativeModules) m.blocks = blocksCallingNative(driver, t.moduleName, [m.module], blocksJson)

  const report: ImportReport = {
    extension: {
      name: pxt.name,
      version: pxt.version ?? '',
      description: pxt.description ?? '',
      license: pxt.license ?? '',
    },
    source: options.source ?? null,
    namespace: t.namespace,
    module: t.moduleName,
    translated: t.translated,
    flagged: t.flagged,
    native: t.native,
    nativeModules,
    nativeBlocks: blocksCallingNative(
      driver,
      t.moduleName,
      nativeModules.map((m) => m.module),
      blocksJson,
    ),
    cppFiles,
    events: t.events,
    dependencies,
    droppedBlocks,
    warnings,
    blockCount,
    menuCount: Object.keys(blocksJson.categories[0].menus ?? {}).length,
    languages,
    targets,
    settings,
    checks: { pack: check(validatePack(pack)), blocks: check(validateBlocks(blocksJson)) },
  }
  return { pack, blocks: blocksJson, driver, translations, targetDrivers: { [esp32File]: esp32.driver }, report }
}

export { ImportError }
