/**
 * A Python package as one module, for a board whose file system has no folders (the micro:bit;
 * docs/design-driver-import-microbit.md). `adafruit_bme280/__init__.py`, `protocol.py` and `basic.py` become
 * `adafruit_bme280.py`: the files one after the other, each whole with its licence notice, in an order where a file
 * follows the files of the package it imports from; the imports from the package itself removed (the names are
 * already in the module); a header that registers the module under each submodule's name, so `import
 * adafruit_bme280.basic` still finds it. Nothing is run: the files are read as text, with a tokenizer that knows
 * strings, comments, brackets and line continuations, so an `import` in a docstring is left alone.
 */
import type { PackFetch } from '@spotpear/boards'

/** One file of a package: its path under `/lib` (`adafruit_bme280/basic.py`) and its text. */
export interface PackageFile {
  as: string
  text: string
}

/** Why a package cannot be joined into one module: every reason, each naming the files. */
export class FlattenError extends Error {
  readonly package: string
  readonly reasons: string[]
  constructor(pkg: string, reasons: string[]) {
    super(`${pkg} cannot be joined into one module: ${reasons.join('; ')}`)
    this.name = 'FlattenError'
    this.package = pkg
    this.reasons = reasons
  }
}

export interface FlattenOptions {
  /** Comment lines (without `#`) for the header: where the files come from (repository, version, licence). */
  origin?: string[]
  /**
   * The submodules of every package joined alongside (`adafruit_bus_device` -> `i2c_device`, ...), so
   * `from adafruit_bus_device import i2c_device` can be turned into an import that works on the joined module.
   * The package's own submodules are always known.
   */
  submodules?: ReadonlyMap<string, ReadonlySet<string>>
}

/** Names whose value may differ from file to file without being a clash: the first file's is kept. */
const METADATA = new Set(['__version__', '__repo__', '__author__', '__license__'])

// ---- reading Python as text ----------------------------------------------------------------------------------

/** One logical line: from `start` to `end` (after its newline) in the text, and its code without comments. */
interface Logical {
  start: number
  end: number
  indent: number
  /** The code with comments removed and continuation lines joined by a space. */
  code: string
  /** Offsets in `code` of the `;` that separate simple statements (outside brackets and strings). */
  semicolons: number[]
}

const STRING_START = /^([rRbBuUfF]{0,2})('''|"""|'|")/

/**
 * The logical lines of a Python text.
 * @param text - Python source
 * @returns its logical lines, blank and comment-only lines left out
 */
function logicalLines(text: string): Logical[] {
  const out: Logical[] = []
  let i = 0
  const n = text.length
  while (i < n) {
    const lineStart = i
    let indent = 0
    while (i < n && (text[i] === ' ' || text[i] === '\t')) {
      indent++
      i++
    }
    let code = ''
    const semicolons: number[] = []
    let depth = 0
    let ended = false
    while (i < n && !ended) {
      const c = text[i]
      if (c === '#') {
        while (i < n && text[i] !== '\n') i++
        continue
      }
      if (c === '\\' && text[i + 1] === '\n') {
        code += ' '
        i += 2
        continue
      }
      if (c === '\n') {
        i++
        if (depth > 0) {
          code += ' '
          continue
        }
        ended = true
        continue
      }
      const prev = code.length ? code[code.length - 1] : ' '
      const m = /[A-Za-z0-9_]/.test(prev) ? null : STRING_START.exec(text.slice(i, i + 5))
      if (m) {
        const quote = m[2]
        let j = i + m[0].length
        while (j < n) {
          if (text[j] === '\\') {
            j += 2
            continue
          }
          if (text.startsWith(quote, j)) {
            j += quote.length
            break
          }
          if (quote.length === 1 && text[j] === '\n') break
          j++
        }
        code += text.slice(i, j)
        i = j
        continue
      }
      if ('([{'.includes(c)) depth++
      else if (')]}'.includes(c)) depth = Math.max(0, depth - 1)
      else if (c === ';' && depth === 0) semicolons.push(code.length)
      code += c
      i++
    }
    if (code.trim()) out.push({ start: lineStart, end: i, indent, code: code.trimEnd(), semicolons })
  }
  return out
}

/** One name of an import statement: `a.b as c` -> {name: 'a.b', as: 'c'}. */
interface ImportName {
  name: string
  as: string | null
}

type ImportStatement =
  { kind: 'import'; names: ImportName[] } | { kind: 'from'; level: number; module: string; names: ImportName[] | '*' }

const DOTTED = /^[A-Za-z_][A-Za-z0-9_]*(?:\s*\.\s*[A-Za-z_][A-Za-z0-9_]*)*$/

const importNames = (list: string): ImportName[] | null => {
  const names: ImportName[] = []
  for (const part of list.split(',')) {
    const item = part.trim()
    if (!item) continue
    const m = /^(\S(?:.*\S)?)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$/.exec(item)
    const name = (m ? m[1] : item).replace(/\s+/g, '')
    if (!DOTTED.test(name)) return null
    names.push({ name, as: m ? m[2] : null })
  }
  return names.length ? names : null
}

/**
 * An import statement, or null for any other statement.
 * @param statement - one simple statement, without indentation
 * @returns the parsed import
 */
function parseImport(statement: string): ImportStatement | null {
  const s = statement.trim()
  let m = /^import\s+(.+)$/s.exec(s)
  if (m) {
    const names = importNames(m[1])
    return names ? { kind: 'import', names } : null
  }
  m = /^from\s+(\.*)\s*([A-Za-z0-9_.\s]*?)\s*import\s+(.+)$/s.exec(s)
  if (!m) return null
  const level = m[1].length
  const module = m[2].replace(/\s+/g, '')
  const rest = m[3].trim()
  if (rest === '*') return { kind: 'from', level, module, names: '*' }
  const names = importNames(rest.replace(/^\(/, '').replace(/\)$/, ''))
  return names ? { kind: 'from', level, module, names } : null
}

// ---- the package --------------------------------------------------------------------------------------------

interface Unit {
  file: string
  /** `adafruit_bme280.basic`; the package's own name for its `__init__.py`. */
  module: string
  /** The package a relative import starts from: the module's for `__init__.py`, else its parent. */
  base: string
  text: string
  lines: Logical[]
}

/**
 * The module name a relative import names.
 * @param unit - the file it is in
 * @param level - the number of dots
 * @param module - what follows the dots
 * @returns the absolute name, or null when it leaves the package
 */
function absoluteModule(unit: Unit, level: number, module: string): string | null {
  if (level === 0) return module
  const parts = unit.base.split('.')
  if (level - 1 >= parts.length) return null
  const base = parts.slice(0, parts.length - (level - 1)).join('.')
  return module ? `${base}.${module}` : base
}

/**
 * The top-level names a statement at indentation 0 defines.
 * @param code - the statement's first logical line
 * @returns the names (`def x`, `class x`, `x = ...`, `x, y = ...`), [] for any other statement
 */
function definedNames(code: string): string[] {
  let m = /^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(code)
  if (m) return [m[1]]
  m = /^class\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(code)
  if (m) return [m[1]]
  m = /^((?:[A-Za-z_][A-Za-z0-9_]*\s*,\s*)*[A-Za-z_][A-Za-z0-9_]*)\s*,?\s*(?::[^=]+)?=(?!=)/.exec(code)
  if (m) return m[1].split(',').map((s) => s.trim())
  return []
}

const COMPOUND_CONTINUATION = /^(else|elif|except|finally)\b/

/** A top-level statement: its logical lines (a def or class with its body and decorators, an if with its else). */
interface TopStatement {
  first: number
  last: number
  /** The code of every line, joined: what decides whether two definitions are the same. */
  code: string
  names: string[]
}

function topStatements(lines: Logical[]): TopStatement[] {
  const out: TopStatement[] = []
  let decorators: number | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.indent > 0) {
      const last = out.at(-1)
      if (last) {
        last.last = i
        last.code += '\n' + ' '.repeat(line.indent) + line.code
      }
      continue
    }
    if (line.code.startsWith('@')) {
      decorators ??= i
      continue
    }
    if (COMPOUND_CONTINUATION.test(line.code) && out.length) {
      const last = out[out.length - 1]
      last.last = i
      last.code += '\n' + line.code
      continue
    }
    const first = decorators ?? i
    decorators = null
    const code = lines
      .slice(first, i + 1)
      .map((l) => l.code)
      .join('\n')
    out.push({ first, last: i, code, names: line.semicolons.length ? [] : definedNames(line.code) })
  }
  return out
}

/**
 * Joins the files of one package into one module.
 * @param pkg - the package's name (`adafruit_bme280`): the module's name on the board
 * @param files - its files, `as` under the package's folder (`adafruit_bme280/basic.py`), in the fetch list's order
 * @param options - the header's origin lines, the submodules of other packages joined alongside
 * @returns the module's text
 * @throws {FlattenError} with every reason the package cannot be one module
 */
export function flattenPackage(pkg: string, files: readonly PackageFile[], options: FlattenOptions = {}): string {
  const reasons: string[] = []
  const units: Unit[] = files.map((file) => {
    if (!file.as.startsWith(`${pkg}/`) || !file.as.endsWith('.py')) {
      throw new Error(`flattenPackage: ${file.as} is not a file of the package ${pkg}`)
    }
    const path = file.as.slice(0, -3).split('/')
    const isInit = path.at(-1) === '__init__'
    const module = (isInit ? path.slice(0, -1) : path).join('.')
    const base = isInit ? module : path.slice(0, -1).join('.')
    return { file: file.as, module, base, text: file.text, lines: logicalLines(file.text) }
  })
  const modules = new Set(units.map((u) => u.module))
  // Packages along the way (`a.b` of `a/b/c.py` without an `a/b/__init__.py`) are modules too.
  for (const unit of units) {
    const parts = unit.module.split('.')
    for (let k = 1; k < parts.length; k++) modules.add(parts.slice(0, k).join('.'))
  }
  const inPackage = (name: string): boolean => name === pkg || name.startsWith(`${pkg}.`)
  const submodulesOf = (parent: string): ReadonlySet<string> | undefined => {
    if (inPackage(parent)) {
      const prefix = `${parent}.`
      return new Set(
        [...modules]
          .filter((m) => m.startsWith(prefix) && !m.slice(prefix.length).includes('.'))
          .map((m) => m.slice(prefix.length)),
      )
    }
    return options.submodules?.get(parent)
  }

  // The intra-package imports of each file, for the order.
  const depends = new Map<Unit, Set<string>>()
  for (const unit of units) {
    const deps = new Set<string>()
    for (const line of unit.lines) {
      const imp = parseImport(line.code)
      if (imp?.kind !== 'from') continue
      const target = absoluteModule(unit, imp.level, imp.module)
      if (target === null || !inPackage(target)) continue
      const subs = submodulesOf(target)
      const names = imp.names === '*' ? [] : imp.names.filter((name) => subs?.has(name.name))
      for (const name of names) deps.add(`${target}.${name.name}`)
      // `from . import sub` needs the submodule, not the package's __init__.
      if (modules.has(target) && (imp.names === '*' || names.length < imp.names.length)) deps.add(target)
    }
    deps.delete(unit.module)
    depends.set(unit, deps)
  }
  const ordered: Unit[] = []
  const state = new Map<Unit, 'visiting' | 'done'>()
  const visit = (unit: Unit, chain: string[]): void => {
    if (state.get(unit) === 'done') return
    if (state.get(unit) === 'visiting') {
      reasons.push(`its files import each other (${[...chain, unit.file].join(' -> ')})`)
      return
    }
    state.set(unit, 'visiting')
    for (const dep of depends.get(unit) ?? []) {
      const target = units.find((u) => u.module === dep)
      if (target) visit(target, [...chain, unit.file])
    }
    state.set(unit, 'done')
    ordered.push(unit)
  }
  for (const unit of units) visit(unit, [])

  // Rewrite the imports and collect the top-level names.
  const defined = new Map<string, { file: string; code: string }>()
  const subNames = new Set<string>()
  for (const m of modules) if (m !== pkg) subNames.add(m.slice(m.lastIndexOf('.') + 1))
  const parts: string[] = []
  for (const unit of ordered) {
    const edits: { start: number; end: number; text: string }[] = []
    for (const line of unit.lines) {
      let changed = false
      const rewritten: string[] = []
      for (const statement of splitStatements(line)) {
        const imp = parseImport(statement)
        const out = imp ? rewriteImport(imp, unit, pkg, { inPackage, submodulesOf, modules }, reasons) : null
        if (!imp && /^from\s+\./.test(statement.trim())) {
          reasons.push(`${unit.file}: an import it cannot read: ${statement.trim()}`)
        }
        if (out !== null) changed = true
        rewritten.push(out ?? statement)
      }
      if (!changed) continue
      const kept = rewritten.filter((s) => s.trim() !== '')
      const indent = unit.text.slice(line.start, line.start + line.indent)
      const trailing = unit.text[line.end - 1] === '\n' ? '\n' : ''
      // Nothing left: the line goes, or becomes `pass` where a block needs a statement.
      const replacement = kept.length ? kept.map((s) => s.trim()).join('; ') : line.indent ? 'pass' : null
      edits.push({
        start: line.start,
        end: line.end,
        text: replacement === null ? '' : `${indent}${replacement}${trailing}`,
      })
    }
    for (const statement of topStatements(unit.lines)) {
      if (!statement.names.length) continue
      const code = statement.code.replace(/\s+/g, ' ').trim()
      let duplicate = false
      for (const name of statement.names) {
        if (subNames.has(name)) {
          reasons.push(`${unit.file} defines ${name}, which is also the name of a submodule`)
          continue
        }
        const earlier = defined.get(name)
        if (!earlier) {
          defined.set(name, { file: unit.file, code })
        } else if (earlier.code === code || (METADATA.has(name) && statement.names.length === 1)) {
          duplicate = true
        } else {
          reasons.push(`${name} is defined by ${earlier.file} and ${unit.file}`)
        }
      }
      if (duplicate) {
        const lines = unit.lines
        edits.push({ start: lines[statement.first].start, end: lines[statement.last].end, text: '' })
      }
    }
    parts.push(`# ---- ${unit.file} ----\n${applyEdits(unit.text, edits).replace(/\s*$/, '\n')}`)
  }
  if (reasons.length) throw new FlattenError(pkg, [...new Set(reasons)])

  const aliases = [...modules].filter((m) => m !== pkg).sort()
  const header = [
    `# ${pkg}: the files of the package ${pkg} joined into one module for a board without folders, by the SpotPear`,
    '# driver importer (docs/design-driver-import-microbit.md). Each file follows whole, with its own licence notice;',
    `# only its imports from ${pkg} itself are changed (the names are already in this module).`,
    ...(options.origin ?? []).map((line) => `# ${line}`),
    `# Files: ${ordered.map((u) => u.file).join(', ')}`,
  ]
  const register = aliases.length
    ? [
        '_spotpear_flat = __import__("sys").modules',
        `${aliases.map((a) => `_spotpear_flat[${JSON.stringify(a)}]`).join(' = ')} = _spotpear_flat[${JSON.stringify(pkg)}]`,
        // The attribute an import of `pkg.sub` sets on `pkg`: MicroPython 1.18 sets it, later versions return an
        // already-loaded module without setting it.
        `${[...subNames].sort().join(' = ')} = _spotpear_flat[${JSON.stringify(pkg)}]`,
        'del _spotpear_flat',
      ]
    : []
  return `${[...header, ...register].join('\n')}\n\n${parts.join('\n')}`
}

/**
 * The simple statements of a logical line (split at its top-level semicolons).
 * @param line - the logical line
 * @returns each statement's text
 */
function splitStatements(line: Logical): string[] {
  const out: string[] = []
  let from = 0
  for (const at of line.semicolons) {
    out.push(line.code.slice(from, at))
    from = at + 1
  }
  out.push(line.code.slice(from))
  return out
}

/**
 * The text that replaces an import on the joined module.
 * An import from the package itself names what is already in the module: it is removed, an alias becomes an
 * assignment, a submodule becomes `import pkg.sub as sub` (which the header's registration makes work).
 * @param imp - the statement, parsed
 * @param unit - the file it is in
 * @param pkg - the package being joined
 * @param known - what is known of the modules
 * @param known.inPackage - whether a module name is in the package
 * @param known.submodulesOf - the submodules of a package (of this one or of another joined alongside)
 * @param known.modules - the package's modules (its files and the packages on their way)
 * @param reasons - where a reason the package cannot be joined is added
 * @returns the replacement ('' when nothing is left), or null to keep the import as it is
 */
function rewriteImport(
  imp: ImportStatement,
  unit: Unit,
  pkg: string,
  known: {
    inPackage: (name: string) => boolean
    submodulesOf: (parent: string) => ReadonlySet<string> | undefined
    modules: ReadonlySet<string>
  },
  reasons: string[],
): string | null {
  const { inPackage, submodulesOf, modules } = known
  if (imp.kind === 'import') {
    for (const n of imp.names) {
      if (inPackage(n.name) && !modules.has(n.name))
        reasons.push(`${unit.file} imports ${n.name}, which is not fetched`)
    }
    return null
  }
  const target = absoluteModule(unit, imp.level, imp.module)
  if (target === null) {
    reasons.push(`${unit.file}: a relative import leaves the package ${pkg}`)
    return null
  }
  if (inPackage(target) && !modules.has(target)) {
    reasons.push(`${unit.file} imports from ${target}, which is not fetched`)
    return null
  }
  const subs = submodulesOf(target)
  if (!inPackage(target)) {
    // Another package: `from Q import sub` needs the submodule as an attribute, which a joined Q only has once
    // `Q.sub` was imported; `import Q.sub as sub` does that import.
    if (imp.names === '*' || !subs || !imp.names.some((n) => subs.has(n.name))) return null
    return imp.names
      .map((n) =>
        subs.has(n.name)
          ? `import ${target}.${n.name} as ${n.as ?? n.name}`
          : `from ${target} import ${n.name}${n.as ? ` as ${n.as}` : ''}`,
      )
      .join('; ')
  }
  if (imp.names === '*') return ''
  return imp.names
    .map((n) => {
      if (subs?.has(n.name)) return `import ${target}.${n.name} as ${n.as ?? n.name}`
      return n.as && n.as !== n.name ? `${n.as} = ${n.name}` : ''
    })
    .filter(Boolean)
    .join('; ')
}

function applyEdits(text: string, edits: { start: number; end: number; text: string }[]): string {
  let out = ''
  let at = 0
  for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
    if (edit.start < at) continue
    out += text.slice(at, edit.start) + edit.text
    at = edit.end
  }
  return out + text.slice(at)
}

// ---- a pack's files ---------------------------------------------------------------------------------------------

/**
 * The files of a pack's `fetch` list for a board without folders: each package joined into one module
 * (`adafruit_bme280.py`), each single-file module as it is.
 * @param fetch - the pack's `fetch`
 * @param libraries - the fetched files' texts (`[{as, text}]`), as the editor keeps them
 * @returns one file per top-level module, in the order of the fetch list
 * @throws {FlattenError} when a package cannot be one module
 */
export function flattenLibraries(fetch: PackFetch, libraries: readonly PackageFile[]): PackageFile[] {
  const text = new Map(libraries.map((l) => [l.as, l.text]))
  const groups = new Map<string, { files: PackageFile[]; origin: Set<string> }>()
  for (const source of fetch.sources) {
    for (const file of source.files) {
      const top = file.as.replace(/[/.].*$/, '')
      const body = text.get(file.as)
      if (typeof body !== 'string') throw new Error(`flattenLibraries: ${file.as} was not fetched (${file.url})`)
      const group = groups.get(top) ?? { files: [], origin: new Set<string>() }
      groups.set(top, group)
      group.files.push({ as: file.as, text: body })
      group.origin.add(`From ${source.name}, ${source.repo} at ${source.version} (${source.licence}).`)
    }
  }
  const submodules = new Map<string, Set<string>>()
  for (const [top, group] of groups) {
    for (const file of group.files) {
      const path = file.as.slice(0, -3).split('/')
      if (path.at(-1) === '__init__') path.pop()
      for (let k = 1; k < path.length; k++) {
        const parent = path.slice(0, k).join('.')
        const children = submodules.get(parent) ?? new Set<string>()
        submodules.set(parent, children)
        children.add(path[k])
      }
    }
    if (!submodules.has(top)) submodules.set(top, new Set())
  }
  const out: PackageFile[] = []
  for (const [top, group] of groups) {
    if (group.files.length === 1 && group.files[0].as === `${top}.py`) {
      out.push(group.files[0])
      continue
    }
    out.push({ as: `${top}.py`, text: flattenPackage(top, group.files, { origin: [...group.origin], submodules }) })
  }
  return out
}
