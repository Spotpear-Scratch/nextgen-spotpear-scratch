/**
 * Parser for the `${...}` placeholders of the Python templates in `blocks.json`.
 *
 *   ${NAME}                 code of the value input NAME (at the block's `argOrder`, default FUNCTION_CALL)
 *   ${NAME:field}           the field NAME, verbatim
 *   ${NAME:menu}            same as `:field` (a dropdown that sits on the block itself)
 *   ${NAME:item}            the `python` text of the menu item selected in field NAME (its value when the item
 *                           has none): a menu keeps its saved values while the code says something else
 *   ${NAME:matrix}          code of the matrix input NAME (at ATOMIC precedence)
 *   ${NAME:statement}       code of the statement input NAME (C-blocks), already indented
 *   ${INDENT}               the generator's indentation unit
 *   ${NAME=fallback}        `fallback` when the input/field is empty (before the filters run)
 *   ${NAME|hex|strip}       filters, applied left to right: hex (`#rrggbb` -> `0xrrggbb`), strip (one outer pair
 *                           of parentheses), rows(N) (split into N rows of N characters joined by `:`),
 *                           quote (Python string literal)
 *
 * Both forms combine: `${VALUE:matrix=0|rows(5)}`.
 */

export type PlaceholderSource = 'value' | 'field' | 'item' | 'matrix' | 'statement' | 'indent'

export interface TemplateFilter {
  name: string
  args: string[]
}

export interface TextSegment {
  kind: 'text'
  text: string
}

export interface PlaceholderSegment {
  kind: 'placeholder'
  /** Argument name (`INDENT` for the indent placeholder). */
  name: string
  source: PlaceholderSource
  fallback: string | null
  filters: TemplateFilter[]
  /** The placeholder as written, for error messages. */
  raw: string
}

export type TemplateSegment = TextSegment | PlaceholderSegment

/** Filters a template may use, with the number of arguments each takes. */
export const TEMPLATE_FILTERS: Readonly<Record<string, number>> = Object.freeze({
  hex: 0,
  strip: 0,
  rows: 1,
  quote: 0,
})

const SOURCES: Readonly<Record<string, PlaceholderSource>> = Object.freeze({
  value: 'value',
  field: 'field',
  menu: 'field',
  item: 'item',
  matrix: 'matrix',
  statement: 'statement',
})

const PLACEHOLDER = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::([a-z]+))?(?:=([^|}]*))?((?:\|[A-Za-z_]+(?:\([^)]*\))?)*)\}/g

export class TemplateSyntaxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TemplateSyntaxError'
  }
}

/**
 * Splits a template into literal text and placeholders.
 * @param template - the template text
 * @returns the segments, in order
 * @throws {TemplateSyntaxError} for an unknown source kind, filter or filter arity, or a stray `${`
 */
export function parseTemplate(template: string): TemplateSegment[] {
  const segments: TemplateSegment[] = []
  let last = 0
  for (const match of template.matchAll(PLACEHOLDER)) {
    const index = match.index
    if (index > last) {
      segments.push({ kind: 'text', text: template.slice(last, index) })
    }
    const raw = match[0]
    const name = match[1]
    // Optional groups are `undefined` when absent; the match type says `string`.
    const sourceName = match[2] as string | undefined
    const fallback = match[3] as string | undefined
    const filterText = match[4]
    let source: PlaceholderSource
    if (name === 'INDENT') {
      if (sourceName !== undefined || fallback !== undefined || filterText) {
        throw new TemplateSyntaxError(`${raw}: INDENT takes no source, fallback or filters`)
      }
      source = 'indent'
    } else if (sourceName === undefined) {
      source = 'value'
    } else if (Object.prototype.hasOwnProperty.call(SOURCES, sourceName)) {
      source = SOURCES[sourceName]
    } else {
      throw new TemplateSyntaxError(
        `${raw}: unknown source "${sourceName}" (expected one of ${Object.keys(SOURCES).join(', ')})`,
      )
    }
    const filters = parseFilters(filterText, raw)
    segments.push({ kind: 'placeholder', name, source, fallback: fallback ?? null, filters, raw })
    last = index + raw.length
  }
  const tail = template.slice(last)
  if (tail.includes('${')) {
    throw new TemplateSyntaxError(
      `malformed placeholder near "${tail.slice(tail.indexOf('${'), tail.indexOf('${') + 20)}"`,
    )
  }
  if (tail) {
    segments.push({ kind: 'text', text: tail })
  }
  for (const segment of segments) {
    if (segment.kind === 'text' && segment.text.includes('${')) {
      throw new TemplateSyntaxError(
        `malformed placeholder near "${segment.text.slice(segment.text.indexOf('${'), segment.text.indexOf('${') + 20)}"`,
      )
    }
  }
  return segments
}

function parseFilters(filterText: string, raw: string): TemplateFilter[] {
  if (!filterText) return []
  const filters: TemplateFilter[] = []
  for (const part of filterText.slice(1).split('|')) {
    const m = /^([A-Za-z_]+)(?:\(([^)]*)\))?$/.exec(part)
    if (!m) throw new TemplateSyntaxError(`${raw}: malformed filter "${part}"`)
    const name = m[1]
    const argText = m[2] as string | undefined
    const args = argText === undefined || argText === '' ? [] : argText.split(',').map((s) => s.trim())
    if (!Object.prototype.hasOwnProperty.call(TEMPLATE_FILTERS, name)) {
      throw new TemplateSyntaxError(
        `${raw}: unknown filter "${name}" (expected one of ${Object.keys(TEMPLATE_FILTERS).join(', ')})`,
      )
    }
    if (args.length !== TEMPLATE_FILTERS[name]) {
      throw new TemplateSyntaxError(
        `${raw}: filter "${name}" takes ${TEMPLATE_FILTERS[name]} argument(s), got ${args.length}`,
      )
    }
    filters.push({ name, args })
  }
  return filters
}

/**
 * Names of the arguments a template refers to (INDENT excluded).
 * @param template - the template text
 * @returns each argument name once, in order of first use
 */
export function templateArgumentNames(template: string): string[] {
  const names: string[] = []
  for (const segment of parseTemplate(template)) {
    if (segment.kind === 'placeholder' && segment.source !== 'indent' && !names.includes(segment.name)) {
      names.push(segment.name)
    }
  }
  return names
}
