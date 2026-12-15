/**
 * A project that changed board keeps the blocks with no match on the new board (docs/design-board-switch.md
 * decision 3): the generator's `otherBoard` names them, and each writes a `# ✗` comment instead of its Python.
 */
import { describe, expect, test } from 'vitest'
import { boardGenerator, defineBoardHeadless } from './board-helpers.js'
import { generate, xml } from './helpers.js'

defineBoardHeadless('bbc-microbit')

const printOf = (text, valueXml = '') =>
  '<block type="bbcmicrobit_console_consolePrint"><value name="TEXT">' +
  `<shadow type="text"><field name="TEXT">${text}</field></shadow>${valueXml}</value></block>`
const c3Pin =
  '<block type="spotpear_pin_setDigitalOutput"><value name="PIN"><shadow type="spotpear_pin_menu_pins">' +
  '<field name="pins">2</field></shadow></value><value name="LEVEL"><shadow type="spotpear_pin_menu_level">' +
  '<field name="level">1</field></shadow></value></block>'
const c3Read =
  '<block type="spotpear_pin_readDigitalPin"><value name="PIN"><shadow type="spotpear_pin_menu_pins">' +
  '<field name="pins">2</field></shadow></value></block>'

const microbit = () => {
  const generator = boardGenerator('bbc-microbit')
  generator.otherBoard = (block) =>
    block.type.startsWith('spotpear_') || block.type.startsWith('event_whenspotpear')
      ? `${block.type}: not on this board`
      : null
  return generator
}

describe('blocks of another board', () => {
  test('a command writes the comment and the stack goes on', () => {
    const code = generate(
      microbit(),
      xml(
        '<block type="event_whenbbcmicrobitbegin" x="0" y="0"><next>' +
          `${c3Pin.replace('</block>', `<next>${printOf('after')}</next></block>`)}</next></block>`,
      ),
    )
    expect(code).toContain("# ✗ spotpear_pin_setDigitalOutput: not on this board\nprint('after')\n")
    expect(code).not.toContain('set_pin')
  })

  test('a reporter gives None and writes the comment before the program', () => {
    const code = generate(
      microbit(),
      xml(`<block type="event_whenbbcmicrobitbegin" x="0" y="0"><next>${printOf('', c3Read)}</next></block>`),
    )
    expect(code).toContain('# ✗ spotpear_pin_readDigitalPin: not on this board\n')
    expect(code).toContain('print(None)\n')
  })

  test('a hat writes the comment and leaves out its stack', () => {
    const code = generate(
      microbit(),
      xml(`<block type="event_whenspotpearbegin" x="0" y="0"><next>${printOf('lost')}</next></block>`),
    )
    expect(code).toContain('# ✗ event_whenspotpearbegin: not on this board\n')
    expect(code).not.toContain('lost')
  })

  test('without otherBoard every block is generated as before', () => {
    const generator = boardGenerator('bbc-microbit')
    const code = generate(
      generator,
      xml(`<block type="event_whenbbcmicrobitbegin" x="0" y="0"><next>${printOf('ok')}</next></block>`),
    )
    expect(code).not.toContain('✗')
    expect(code).toContain("print('ok')\n")
  })
})
