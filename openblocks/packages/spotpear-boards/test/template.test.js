import { describe, expect, test } from 'vitest'
import { parseTemplate, templateArgumentNames, TemplateSyntaxError } from '../src/index.ts'

const placeholder = (name, source = 'value', fallback = null, filters = []) =>
  expect.objectContaining({ kind: 'placeholder', name, source, fallback, filters })

describe('parseTemplate', () => {
  test('plain text', () => {
    expect(parseTemplate('clear_screen()\n')).toEqual([{ kind: 'text', text: 'clear_screen()\n' }])
    expect(parseTemplate('')).toEqual([])
  })

  test('value, field, menu and matrix placeholders', () => {
    expect(parseTemplate('a(${X}, ${PIN:field}, ${K:menu}, ${M:matrix})')).toEqual([
      { kind: 'text', text: 'a(' },
      placeholder('X'),
      { kind: 'text', text: ', ' },
      placeholder('PIN', 'field'),
      { kind: 'text', text: ', ' },
      placeholder('K', 'field'),
      { kind: 'text', text: ', ' },
      placeholder('M', 'matrix'),
      { kind: 'text', text: ')' },
    ])
  })

  test('fallbacks and filters', () => {
    expect(parseTemplate('${LEVEL=LOW}')).toEqual([placeholder('LEVEL', 'value', 'LOW')])
    expect(parseTemplate('${PIN:field=0}')).toEqual([placeholder('PIN', 'field', '0')])
    expect(parseTemplate('${COLOR|hex|strip}')).toEqual([
      placeholder('COLOR', 'value', null, [
        { name: 'hex', args: [] },
        { name: 'strip', args: [] },
      ]),
    ])
    expect(parseTemplate("'${VALUE:matrix=0|rows(5)}'")).toEqual([
      { kind: 'text', text: "'" },
      placeholder('VALUE', 'matrix', '0', [{ name: 'rows', args: ['5'] }]),
      { kind: 'text', text: "'" },
    ])
    // An empty fallback is a fallback (the empty string), distinct from none.
    expect(parseTemplate('${X=}')).toEqual([placeholder('X', 'value', '')])
  })

  test('INDENT', () => {
    expect(parseTemplate('${INDENT}pass')).toEqual([placeholder('INDENT', 'indent'), { kind: 'text', text: 'pass' }])
    expect(() => parseTemplate('${INDENT:field}')).toThrow(TemplateSyntaxError)
    expect(() => parseTemplate('${INDENT|hex}')).toThrow(/INDENT takes no/)
  })

  test('errors', () => {
    expect(() => parseTemplate('${X:input}')).toThrow(/unknown source "input"/)
    expect(() => parseTemplate('${X|upper}')).toThrow(/unknown filter "upper"/)
    expect(() => parseTemplate('${X|rows}')).toThrow(/takes 1 argument\(s\), got 0/)
    expect(() => parseTemplate('${X|hex(2)}')).toThrow(/takes 0 argument\(s\), got 1/)
    expect(() => parseTemplate('x(${X)')).toThrow(/malformed placeholder/)
    expect(() => parseTemplate('${1X}')).toThrow(/malformed placeholder/)
  })

  test('templateArgumentNames lists each argument once, INDENT excluded', () => {
    expect(templateArgumentNames('f(${A}, ${B:field}, ${A|hex})\n${INDENT}pass')).toEqual(['A', 'B'])
  })
})

describe('item placeholders', () => {
  test('${NAME:item} is its own source', () => {
    const [seg] = parseTemplate('${KEY:item}')
    expect(seg).toMatchObject({ kind: 'placeholder', name: 'KEY', source: 'item', fallback: null, filters: [] })
    expect(templateArgumentNames('get_button(${KEY:item})')).toEqual(['KEY'])
  })
})
