/**
 * Extracts every function call from the Python of a block catalogue: the `python.code` templates, the helper
 * `python.definitions`, the hat conditions and the `python` texts of menu items read with `${NAME:item}`.
 *
 * Templates are scanned as text: a `${...}` placeholder stands for one expression (one positional argument when
 * it sits in an argument list), argument expressions are not evaluated, only counted (top-level commas outside
 * brackets and strings) and keyword names are read. Dotted callees (`power.reset`, `ble_serial.serial`) are split
 * into module and function. The audit (api-audit.ts) resolves the calls against a board's `api.json`.
 */
import { parseTemplate, TemplateSyntaxError } from './template'
import type { BoardBlock, BoardBlocks, BoardMenuItem } from './types'

/** One call found in a template or helper. */
export interface Call {
  /** The callee as written (`set_pin`, `power.reset`, `pin${PIN:field}.write_digital`). */
  name: string
  /** Dotted prefix of the callee (`power`, `lv.obj`), null for a bare name. */
  module: string | null
  /** Last segment of the callee (`reset`). */
  func: string
  /** Positional arguments; a placeholder counts as one. */
  positional: number
  /** Keyword argument names, in order. */
  keywords: string[]
  /** Whether the call unpacks `*args` or `**kwargs` (argument counts are then unknown). */
  starArgs: boolean
  /** Whether the callee contains a placeholder (its name is only known at generation time). */
  templated: boolean
  /** Whether the callee is an attribute of an expression (`draw_x(...).set_pos(...)`), never resolvable. */
  onExpression: boolean
  /** Where the call sits: `code`, `definition:<name>`, `hat.condition`, `item:<ARG>=<value>`, `setup`. */
  scope: string
}

/** A `def` found in a helper definition: its name and parameter list. */
export interface DefinedFunction {
  name: string
  params: { name: string; hasDefault: boolean }[]
  varargs: boolean
  kwargs: boolean
  /** Column-0 `def`: a helper the block's code can call. Nested defs are locals of their enclosing function. */
  topLevel: boolean
}

/** Local names a helper text defines: function parameters, assignment targets, loop variables, nested defs. */
export interface ScopeNames {
  functions: DefinedFunction[]
  /** Names bound in the text (assignments, `for`, `with ... as`, lambda and def parameters). */
  locals: Set<string>
}

export const PYTHON_KEYWORDS: ReadonlySet<string> = new Set([
  'False',
  'None',
  'True',
  'and',
  'as',
  'assert',
  'async',
  'await',
  'break',
  'class',
  'continue',
  'def',
  'del',
  'elif',
  'else',
  'except',
  'finally',
  'for',
  'from',
  'global',
  'if',
  'import',
  'in',
  'is',
  'lambda',
  'nonlocal',
  'not',
  'or',
  'pass',
  'raise',
  'return',
  'try',
  'while',
  'with',
  'yield',
])

const PLACEHOLDER_TOKEN = /__PH(\d+)__/g
const IDENT_START = /[A-Za-z_]/
const IDENT_CHAR = /[A-Za-z0-9_]/

interface Placeholders {
  text: string
  raws: string[]
}

/**
 * Replaces every `${...}` of a template by an identifier-like token so the scanner sees one atom per placeholder.
 * @param template - the template text
 * @returns the text with tokens and the raw placeholders by token index
 * @throws {TemplateSyntaxError} when the template is malformed
 */
function tokenizePlaceholders(template: string): Placeholders {
  const raws: string[] = []
  let text = ''
  for (const segment of parseTemplate(template)) {
    if (segment.kind === 'text') {
      text += segment.text
    } else if (segment.source === 'indent') {
      text += '  '
    } else {
      text += `__PH${raws.length}__`
      raws.push(segment.raw)
    }
  }
  return { text, raws }
}

const restoreRaw = (text: string, raws: string[]): string =>
  text.replace(PLACEHOLDER_TOKEN, (_m, index: string) => raws[Number(index)] ?? _m)

/**
 * Skips a string literal starting at `i` (which points at the opening quote), honouring escapes and triple quotes.
 * @param text - the text being scanned
 * @param i - index of the opening quote
 * @returns the index just after the closing quote (or the text length)
 */
function skipString(text: string, i: number): number {
  const quote = text[i]
  const triple = text.startsWith(quote.repeat(3), i)
  let j = i + (triple ? 3 : 1)
  while (j < text.length) {
    const ch = text[j]
    if (ch === '\\') {
      j += 2
      continue
    }
    if (triple) {
      if (text.startsWith(quote.repeat(3), j)) return j + 3
    } else if (ch === quote || ch === '\n') {
      return j + 1
    }
    j++
  }
  return text.length
}

/**
 * Finds the bracket that closes the one at `open` (which points at `(`, `[` or `{`).
 * @param text - the text being scanned
 * @param open - index of the opening bracket
 * @returns index of the closing bracket, or -1 when unbalanced
 */
function matchBracket(text: string, open: number): number {
  let depth = 0
  let i = open
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"') {
      i = skipString(text, i)
      continue
    }
    if (ch === '#') {
      i = text.indexOf('\n', i)
      if (i < 0) return -1
      continue
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++
    else if (ch === ')' || ch === ']' || ch === '}') {
      depth--
      if (depth === 0) return i
    }
    i++
  }
  return -1
}

/**
 * Splits an argument list on its top-level commas.
 * @param args - the text between the call's parentheses
 * @returns the trimmed, non-empty argument expressions
 */
export function splitArguments(args: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  let i = 0
  // Inside `lambda a, b: ...` the commas before the colon are the lambda's parameters, not argument separators.
  let lambdaDepth = -1
  while (i < args.length) {
    const ch = args[i]
    if (ch === "'" || ch === '"') {
      i = skipString(args, i)
      continue
    }
    if (IDENT_START.test(ch) && !(i > 0 && IDENT_CHAR.test(args[i - 1]))) {
      const { name, end } = readDotted(args, i)
      if (name === 'lambda' && lambdaDepth < 0) lambdaDepth = depth
      i = end
      continue
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++
    else if (ch === ')' || ch === ']' || ch === '}') depth--
    else if (ch === ':' && depth === lambdaDepth) lambdaDepth = -1
    else if (ch === ',' && depth === 0 && lambdaDepth < 0) {
      out.push(args.slice(start, i))
      start = i + 1
    }
    i++
  }
  out.push(args.slice(start))
  return out.map((a) => a.trim()).filter((a) => a !== '')
}

const KEYWORD_ARG = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/

/**
 * Reads the dotted identifier starting at `i`.
 * @param text - the text being scanned
 * @param i - index of the first identifier character
 * @returns the identifier and the index after it
 */
function readDotted(text: string, i: number): { name: string; end: number } {
  let j = i
  while (j < text.length && IDENT_CHAR.test(text[j])) j++
  while (text[j] === '.' && j + 1 < text.length && IDENT_START.test(text[j + 1])) {
    j++
    while (j < text.length && IDENT_CHAR.test(text[j])) j++
  }
  return { name: text.slice(i, j), end: j }
}

function previousSignificant(text: string, i: number): string {
  let j = i - 1
  while (j >= 0 && (text[j] === ' ' || text[j] === '\t')) j--
  return j >= 0 ? text[j] : ''
}

/**
 * Parses a `def` parameter list (`a, b=1, *args, **kw`).
 * @param params - the text between the def's parentheses
 * @returns the parameters
 */
export function parseParameterList(params: string): Pick<DefinedFunction, 'params' | 'varargs' | 'kwargs'> {
  const out: DefinedFunction['params'] = []
  let varargs = false
  let kwargs = false
  for (const part of splitArguments(params)) {
    if (part.startsWith('**')) kwargs = true
    else if (part.startsWith('*')) varargs = true
    else if (part === '/') continue
    else {
      const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*(?::[^=]*)?(=)?/.exec(part)
      if (m) out.push({ name: m[1], hasDefault: (m[2] as string | undefined) !== undefined })
    }
  }
  return { params: out, varargs, kwargs }
}

interface ScanState {
  calls: Call[]
  scope: string
  raws: string[]
  names: ScopeNames
}

/**
 * Scans Python text for calls and the names it defines. Strings and comments are skipped; `def`/`class`/`lambda`
 * headers contribute names, not calls.
 * @param text - the text (placeholders already tokenised)
 * @param state - accumulator
 */
function scan(text: string, state: ScanState): void {
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"') {
      i = skipString(text, i)
      continue
    }
    if (ch === '#') {
      const nl = text.indexOf('\n', i)
      i = nl < 0 ? text.length : nl
      continue
    }
    if (!IDENT_START.test(ch) || (i > 0 && IDENT_CHAR.test(text[i - 1]))) {
      i++
      continue
    }
    const { name, end } = readDotted(text, i)
    const before = previousSignificant(text, i)
    const head = name.split('.')[0]
    let j = end
    while (j < text.length && (text[j] === ' ' || text[j] === '\t')) j++

    if (name === 'def' || name === 'class') {
      // `def helper(a, b=1):` -> a defined function; its parameters are locals.
      const rest = text.slice(end)
      const m = /^\s+([A-Za-z_][A-Za-z0-9_]*)\s*(\()?/.exec(rest)
      if (m) {
        const fnName = m[1]
        state.names.locals.add(fnName)
        const lineStart = text.lastIndexOf('\n', i) + 1
        const topLevel = lineStart === i
        if (m[2]) {
          const open = end + m[0].length - 1
          const close = matchBracket(text, open)
          const params = close > open ? text.slice(open + 1, close) : ''
          const parsed = name === 'def' ? parseParameterList(params) : { params: [], varargs: false, kwargs: false }
          for (const p of parsed.params) state.names.locals.add(p.name)
          if (name === 'def') state.names.functions.push({ name: fnName, ...parsed, topLevel })
          i = close > open ? close + 1 : end
          continue
        }
        if (name === 'def')
          state.names.functions.push({ name: fnName, params: [], varargs: false, kwargs: false, topLevel })
        i = end + m[0].length
        continue
      }
      i = end
      continue
    }
    if (name === 'lambda') {
      const colon = text.indexOf(':', end)
      if (colon > 0) {
        for (const p of parseParameterList(text.slice(end, colon)).params) state.names.locals.add(p.name)
        i = colon + 1
        continue
      }
      i = end
      continue
    }
    if (name === 'for' || name === 'with' || name === 'global' || name === 'nonlocal') {
      // `for a, b in ...`, `with x as y`, `global a, b`
      const lineEnd = text.indexOf('\n', end)
      const line = text.slice(end, lineEnd < 0 ? text.length : lineEnd).trimStart()
      const targets =
        name === 'with'
          ? /\bas\s+([A-Za-z_][A-Za-z0-9_ ,]*)/.exec(line)?.[1]
          : /^([A-Za-z_][A-Za-z0-9_ ,]*?)(?:\bin\b|$)/.exec(line)?.[1]
      for (const t of (targets ?? '').split(',')) {
        const n = t.trim()
        if (n) state.names.locals.add(n)
      }
      i = end
      continue
    }
    if (PYTHON_KEYWORDS.has(name)) {
      i = end
      continue
    }
    if (text[j] === '(') {
      const close = matchBracket(text, j)
      const argText = close > j ? text.slice(j + 1, close) : text.slice(j + 1)
      const args = splitArguments(argText)
      const call: Call = {
        name: restoreRaw(name, state.raws),
        module: null,
        func: name,
        positional: 0,
        keywords: [],
        starArgs: false,
        templated: PLACEHOLDER_TOKEN.test(name),
        onExpression: before === '.' || before === ')' || before === ']',
        scope: state.scope,
      }
      PLACEHOLDER_TOKEN.lastIndex = 0
      const dot = name.lastIndexOf('.')
      if (dot >= 0) {
        call.module = restoreRaw(name.slice(0, dot), state.raws)
        call.func = restoreRaw(name.slice(dot + 1), state.raws)
      } else {
        call.func = call.name
      }
      for (const arg of args) {
        if (arg.startsWith('*')) call.starArgs = true
        else {
          const kw = KEYWORD_ARG.exec(arg)
          if (kw) call.keywords.push(kw[1])
          else call.positional++
        }
      }
      state.calls.push(call)
      // Nested calls inside the arguments.
      scan(argText, state)
      i = close > j ? close + 1 : text.length
      continue
    }
    // `name = ...` (not `==`) binds a local; `a, b = ...` binds several.
    if (before !== '.' && dot(name) === false) {
      const assign = /^\s*(?:,\s*[A-Za-z_][A-Za-z0-9_]*\s*)*=(?!=)/.exec(text.slice(end))
      if (assign && lineIsStatementStart(text, i)) {
        state.names.locals.add(head)
        for (const m of assign[0].matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) state.names.locals.add(m[0])
      }
    }
    i = end
  }
}

const dot = (name: string): boolean => name.includes('.')

function lineIsStatementStart(text: string, i: number): boolean {
  const lineStart = text.lastIndexOf('\n', i - 1) + 1
  return text.slice(lineStart, i).trim() === ''
}

/**
 * Scans a Python text that is not a template (a helper definition): calls and defined names.
 * @param text - Python source
 * @param scope - scope label for the calls
 * @returns the calls and the names the text binds
 */
export function scanPython(text: string, scope: string): { calls: Call[]; names: ScopeNames } {
  const state: ScanState = { calls: [], scope, raws: [], names: { functions: [], locals: new Set() } }
  scan(text, state)
  return { calls: state.calls, names: state.names }
}

/**
 * Scans a template (`${...}` placeholders allowed).
 * @param template - the template text
 * @param scope - scope label for the calls
 * @returns the calls
 * @throws {TemplateSyntaxError} when the template is malformed
 */
export function scanTemplate(template: string, scope: string): Call[] {
  const { text, raws } = tokenizePlaceholders(template)
  const state: ScanState = { calls: [], scope, raws, names: { functions: [], locals: new Set() } }
  scan(text, state)
  return state.calls
}

/**
 * The menu items an argument selects from: the category menu it names, or the hat's inline options.
 * @param block - the block whose argument is looked up
 * @param name - the argument name
 * @param menus - the enclosing category's menus (none for hats)
 * @returns the items, or none
 */
function itemsOf(
  block: BoardBlock,
  name: string,
  menus: BoardBlocks['categories'][number]['menus'],
): BoardMenuItem[] {
  const arg = block.arguments?.[name]
  if (!arg) return []
  if (arg.options) return arg.options
  if (arg.menu !== undefined && menus?.[arg.menu]?.items) return menus[arg.menu].items ?? []
  return []
}

/**
 * The calls of one block: its code template, the `python` of the items its `${NAME:item}` placeholders may
 * select, its helper definitions and (hats) its condition and preamble.
 * @param block - the block (or hat) to extract from
 * @param menus - the enclosing category's menus (null for hats)
 * @returns the calls, scope-labelled
 */
export function extractBlockCalls(
  block: BoardBlock,
  menus: BoardBlocks['categories'][number]['menus'] | null = null,
): Call[] {
  const calls: Call[] = []
  const templates: [string, string][] = []
  const python = block.python
  if (python.code !== undefined) templates.push(['code', python.code])
  if (python.instance?.code !== undefined) templates.push(['instance', python.instance.code])
  if (python.hat?.condition !== undefined) templates.push(['hat.condition', python.hat.condition])
  if (python.hat?.preamble !== undefined) calls.push(...scanPython(python.hat.preamble, 'hat.preamble').calls)
  for (const [scope, template] of templates) {
    let segments
    try {
      segments = parseTemplate(template)
    } catch (e) {
      if (e instanceof TemplateSyntaxError) continue
      throw e
    }
    calls.push(...scanTemplate(template, scope))
    const seen = new Set<string>()
    for (const segment of segments) {
      if (segment.kind !== 'placeholder' || segment.source !== 'item' || seen.has(segment.name)) continue
      seen.add(segment.name)
      for (const item of itemsOf(block, segment.name, menus ?? undefined)) {
        if (item.python === undefined) continue
        calls.push(...scanPython(item.python, `item:${segment.name}=${item.value}`).calls)
      }
    }
  }
  for (const [name, text] of Object.entries(python.definitions ?? {})) {
    calls.push(...scanPython(text, `definition:${name}`).calls)
  }
  return calls
}

/**
 * Every call of every block and hat of a catalogue, keyed by opcode.
 * @param blocks - a resolved catalogue (board or pack)
 * @returns opcode -> calls (hats under their verbatim opcode)
 */
export function extractCalls(blocks: BoardBlocks): Map<string, Call[]> {
  const out = new Map<string, Call[]>()
  for (const category of blocks.categories) {
    for (const block of category.blocks) {
      if (block === '---') continue
      out.set(block.opcode, extractBlockCalls(block, category.menus ?? null))
    }
  }
  for (const hat of blocks.hats ?? []) out.set(hat.opcode, extractBlockCalls(hat, null))
  return out
}
