/**
 * The public API of a Python driver, read as text: module constants and functions, classes with their constructor
 * parameters, public methods and properties, and the first line of each docstring. Nothing is run, not even in a
 * Python interpreter: a driver fetched from someone else's repository is data. The scanner understands what drivers
 * are written with (indented `class` and `def`, decorators, annotations, defaults, signatures over several lines);
 * what it does not understand it leaves out.
 */

export interface PythonParam {
  name: string
  /** The default as written (`0x77`, `None`, `"x"`), or null when the parameter has none. */
  default: string | null
  /** `*args` or `**kwargs`. */
  star?: '*' | '**'
  /** After a bare `*` or `*args`: keyword only. */
  keywordOnly?: boolean
}

export interface PythonFunction {
  name: string
  /** Without `self` for a method. */
  params: PythonParam[]
  doc: string | null
}

export interface PythonProperty {
  name: string
  /** It has a `@<name>.setter`. */
  settable: boolean
  doc: string | null
}

export interface PythonClass {
  name: string
  bases: string[]
  doc: string | null
  /** The `__init__` parameters (without `self`); [] when the class has none of its own. */
  init: PythonParam[] | null
  methods: PythonFunction[]
  properties: PythonProperty[]
}

export interface PythonApi {
  doc: string | null
  constants: string[]
  functions: PythonFunction[]
  classes: PythonClass[]
}

interface Line {
  indent: number
  text: string
  /** The first line of a docstring that starts on the next statement, filled in after the fact. */
  doc?: string | null
}

const TRIPLE = /^[rRbBuU]?("""|''')/

/**
 * Logical lines: comments removed, bracketed continuations joined, and each docstring folded into the statement
 * before it (its first non-empty line).
 * @param text - Python source
 * @returns the statements with their indentation
 */
function logicalLines(text: string): { lines: Line[]; moduleDoc: string | null } {
  const raw = text.replace(/\r\n?/g, '\n').split('\n')
  const lines: Line[] = []
  let moduleDoc: string | null = null
  let i = 0
  while (i < raw.length) {
    const line = raw[i]
    const trimmed = line.trim()
    const indent = line.length - line.trimStart().length
    if (!trimmed || trimmed.startsWith('#')) {
      i++
      continue
    }
    const triple = TRIPLE.exec(trimmed)
    if (triple) {
      // A string statement: a docstring when it follows a def, a class or the start of the module.
      const quote = triple[1]
      let body = trimmed.slice(triple[0].length)
      let j = i
      while (!body.includes(quote) && j + 1 < raw.length) {
        j++
        body += '\n' + raw[j]
      }
      const first =
        body
          .slice(0, body.includes(quote) ? body.indexOf(quote) : undefined)
          .split('\n')
          .map((s) => s.trim())
          .find(Boolean) ?? null
      const previous = lines.at(-1)
      if (previous && /^(async\s+)?(def|class)\b/.test(previous.text) && previous.doc === undefined) {
        previous.doc = first
      } else if (!lines.length && moduleDoc === null) {
        moduleDoc = first
      }
      i = j + 1
      continue
    }
    // Join lines while brackets are open (strings with brackets in them are rare in signatures).
    let joined = stripComment(line).trim()
    let depth = bracketDepth(joined)
    while (depth > 0 && i + 1 < raw.length) {
      i++
      const next = stripComment(raw[i]).trim()
      joined += ' ' + next
      depth = bracketDepth(joined)
    }
    const single = /^[rRbBuU]?(["'])(.*)\1$/.exec(joined)
    const previous = lines.at(-1)
    if (single && previous && /^(async\s+)?(def|class)\b/.test(previous.text) && previous.doc === undefined) {
      previous.doc = single[2].trim() || null
    } else {
      lines.push({ indent, text: joined })
    }
    i++
  }
  return { lines, moduleDoc }
}

function stripComment(line: string): string {
  let quote: string | null = null
  for (let k = 0; k < line.length; k++) {
    const ch = line[k]
    if (quote) {
      if (ch === '\\') k++
      else if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '#') return line.slice(0, k)
  }
  return line
}

function bracketDepth(text: string): number {
  let depth = 0
  let quote: string | null = null
  for (let k = 0; k < text.length; k++) {
    const ch = text[k]
    if (quote) {
      if (ch === '\\') k++
      else if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") quote = ch
    else if ('([{'.includes(ch)) depth++
    else if (')]}'.includes(ch)) depth--
  }
  return depth
}

/**
 * Split at top-level commas.
 * @param text - a parameter list or a base list
 * @returns the parts, trimmed
 */
function splitTopLevel(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: string | null = null
  let start = 0
  for (let k = 0; k < text.length; k++) {
    const ch = text[k]
    if (quote) {
      if (ch === '\\') k++
      else if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") quote = ch
    else if ('([{'.includes(ch)) depth++
    else if (')]}'.includes(ch)) depth--
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, k))
      start = k + 1
    }
  }
  parts.push(text.slice(start))
  return parts.map((p) => p.trim()).filter(Boolean)
}

/**
 * The parameters of a `def` line.
 * @param inside - the text between the parentheses
 * @returns the parameters in order
 */
function parseParams(inside: string): PythonParam[] {
  const params: PythonParam[] = []
  let keywordOnly = false
  for (const part of splitTopLevel(inside)) {
    if (part === '*') {
      keywordOnly = true
      continue
    }
    if (part === '/') continue
    const star = part.startsWith('**') ? '**' : part.startsWith('*') ? '*' : undefined
    const body = part.replace(/^\*{1,2}/, '')
    const eq = findTopLevel(body, '=')
    const head = eq === -1 ? body : body.slice(0, eq)
    const name = head.split(':')[0].trim()
    const def = eq === -1 ? null : body.slice(eq + 1).trim()
    const param: PythonParam = { name, default: def }
    if (star) param.star = star
    if (keywordOnly && !star) param.keywordOnly = true
    params.push(param)
    if (star === '*') keywordOnly = true
  }
  return params
}

function findTopLevel(text: string, ch: string): number {
  let depth = 0
  for (let k = 0; k < text.length; k++) {
    const c = text[k]
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) depth--
    else if (c === ch && depth === 0) return k
  }
  return -1
}

const DEF = /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\((.*)\)\s*(?:->.*)?:/
const CLASS = /^class\s+([A-Za-z_]\w*)\s*(?:\((.*)\))?\s*:/
const CONSTANT = /^([A-Z_][A-Z0-9_]*)\s*(?::[^=]+)?=(?!=)/

/**
 * Read a driver's public API.
 * @param text - the driver's Python source
 * @returns its constants, functions and classes (names starting with `_` are left out, but `__init__`)
 */
export function scanPythonApi(text: string): PythonApi {
  const { lines, moduleDoc } = logicalLines(text)
  const api: PythonApi = { doc: moduleDoc, constants: [], functions: [], classes: [] }
  let current: { cls: PythonClass; indent: number; memberIndent: number | null } | null = null
  let decorators: string[] = []
  for (const line of lines) {
    if (current && line.indent <= current.indent) current = null
    if (line.text.startsWith('@')) {
      decorators.push(line.text.slice(1).trim())
      continue
    }
    const cls = CLASS.exec(line.text)
    if (cls && line.indent === 0) {
      const entry: PythonClass = {
        name: cls[1],
        bases: cls[2] ? splitTopLevel(cls[2]) : [],
        doc: line.doc ?? null,
        init: null,
        methods: [],
        properties: [],
      }
      if (!entry.name.startsWith('_')) api.classes.push(entry)
      current = { cls: entry, indent: 0, memberIndent: null }
      decorators = []
      continue
    }
    const def = DEF.exec(line.text)
    if (def && current && (current.memberIndent ?? line.indent) === line.indent && line.indent > current.indent) {
      current.memberIndent = line.indent
      const [, name, inside] = def
      const params = parseParams(inside)
      const own = params[0]?.name === 'self' || params[0]?.name === 'cls' ? params.slice(1) : params
      const property = decorators.includes('property')
      const setter = decorators.find((d) => d === `${name}.setter`)
      if (name === '__init__') current.cls.init = own
      else if (setter) {
        const prop = current.cls.properties.find((p) => p.name === name)
        if (prop) prop.settable = true
      } else if (!name.startsWith('_') && !decorators.includes('staticmethod')) {
        if (property) current.cls.properties.push({ name, settable: false, doc: line.doc ?? null })
        else current.cls.methods.push({ name, params: own, doc: line.doc ?? null })
      }
      decorators = []
      continue
    }
    if (line.indent === 0) {
      if (def && !def[1].startsWith('_')) {
        api.functions.push({ name: def[1], params: parseParams(def[2]), doc: line.doc ?? null })
      }
      const constant = CONSTANT.exec(line.text)
      if (constant && !constant[1].startsWith('_')) api.constants.push(constant[1])
    }
    decorators = []
  }
  return api
}
