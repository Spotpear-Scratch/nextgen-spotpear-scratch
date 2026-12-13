// Executes the `${...}` templates of a board's blocks.json (syntax: `parseTemplate` in @spotpear/boards).
import { parseTemplate, type TemplateFilter, type TemplateSegment } from '@spotpear/boards'
import type { Block } from 'blockly/core'
import type { PythonGenerator } from '../generator'
import { PyOrder } from '../order'

export interface RenderContext {
  block: Block
  gen: PythonGenerator
  /** Precedence passed to `valueToCode` for `${NAME}` placeholders. */
  argOrder: number
  /** `${NAME:item}`: per argument, the `python` text of each menu item by value (the value itself when absent). */
  items?: Readonly<Record<string, Readonly<Record<string, string>>>>
  /** Names the template may use that are not arguments (`${INSTANCE}`: a pack block's driver object). */
  names?: Readonly<Record<string, string>>
}

/** A parsed template, ready to render for any block. */
export type CompiledTemplate = TemplateSegment[]

const compiled = new Map<string, CompiledTemplate>()

/**
 * Parses a template once; templates are shared by every block instance of a type.
 * @param template - the template text
 * @returns its segments
 */
export function compileTemplate(template: string): CompiledTemplate {
  let segments = compiled.get(template)
  if (!segments) {
    segments = parseTemplate(template)
    compiled.set(template, segments)
  }
  return segments
}

/**
 * Applies one filter.
 * @param filter - name and arguments
 * @param value - the text so far
 * @param gen - generator, for `quote`
 * @returns the filtered text
 */
function applyFilter(filter: TemplateFilter, value: string, gen: PythonGenerator): string {
  switch (filter.name) {
    case 'hex':
      // Sticky: only a `#` at position 0 becomes `0x` (`#ff0000` -> `0xff0000`).
      return value.replace(/#/y, '0x')
    case 'strip':
      // One outer pair of parentheses, as valueToCode may add around an operator expression.
      return value.replace(/^\((.*)\)$/, '$1')
    case 'rows': {
      const n = Number(filter.args[0])
      const rows: string[] = []
      for (let i = 0; i < n; i++) rows.push(value.slice(i * n, (i + 1) * n))
      return rows.join(':')
    }
    case 'quote':
      return gen.quote_(value)
    default:
      throw new Error(`unknown template filter "${filter.name}"`)
  }
}

/**
 * Renders a compiled template for a block.
 * @param segments - the compiled template
 * @param ctx - block, generator and the precedence for value inputs
 * @returns the generated text
 */
export function renderTemplate(segments: CompiledTemplate, ctx: RenderContext): string {
  const { block, gen } = ctx
  let out = ''
  for (const segment of segments) {
    if (segment.kind === 'text') {
      out += segment.text
      continue
    }
    let value: string
    if (ctx.names && segment.source === 'value' && Object.prototype.hasOwnProperty.call(ctx.names, segment.name)) {
      out += ctx.names[segment.name]
      continue
    }
    switch (segment.source) {
      case 'indent':
        value = gen.INDENT
        break
      case 'value':
        value = gen.valueToCode(block, segment.name, ctx.argOrder)
        break
      case 'matrix':
        value = gen.valueToCode(block, segment.name, PyOrder.ATOMIC)
        break
      case 'statement':
        value = gen.statementToCode(block, segment.name)
        break
      case 'field': {
        // Every field a template reads (dropdown, text, number, variable) holds a string; a missing field is null.
        const field: unknown = block.getFieldValue(segment.name)
        value = typeof field === 'string' ? field : ''
        break
      }
      case 'item': {
        const field: unknown = block.getFieldValue(segment.name)
        const selected = typeof field === 'string' ? field : ''
        const python = ctx.items?.[segment.name]?.[selected]
        value = python ?? selected
        break
      }
    }
    if (value === '' && segment.fallback !== null) value = segment.fallback
    for (const filter of segment.filters) value = applyFilter(filter, value, gen)
    out += value
  }
  return out
}
