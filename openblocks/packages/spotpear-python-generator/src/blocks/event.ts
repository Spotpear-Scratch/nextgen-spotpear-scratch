// Ported from openblock-blocks/generators/python/event.js
//
// Only the SpotPear hat blocks are ported. The old file also contained
// micro:bit hats (event_whenmicrobit*), which are out of scope here.
import type { PythonGenerator } from '../generator'
import { fieldValue } from './helpers'

/**
 * Builds the `global a, b, c` line the old hats emit before a function body, derived from the `variables_` bucket
 * entries (`name = 0` / `name = []`).
 * @param gen - generator whose `variables_` to read
 * @returns the indented `global` line, or `''` when there are no variables
 */
const globalsLine = (gen: PythonGenerator): string => {
  const variablesName: string[] = []
  for (const variable of Object.values(gen.variables_)) {
    variablesName.push(variable.slice(0, variable.indexOf('=') - 1))
  }
  if (variablesName.length !== 0) {
    return `${gen.INDENT}global ${variablesName.join(', ')}\n`
  }
  return ''
}

/**
 * Finds a free numeric suffix in `loops_` for `prefix` ('' then 1, 2, ...).
 * @param gen - generator whose `loops_` to probe
 * @param prefix - key prefix to make unique
 * @returns the first suffix that is not taken
 */
const freeSuffix = (gen: PythonGenerator, prefix: string): string | number => {
  let i: string | number = ''
  while (gen.loops_[prefix + i]) {
    i = typeof i === 'number' ? i + 1 : 1
  }
  return i
}

export default function registerEvent(generator: PythonGenerator): void {
  const forBlock = generator.forBlock

  forBlock.event_whenspotpearbegin = function (block, gen) {
    gen.imports_.spotpear = 'from spotpear import *'
    // fb562ce6 emits the MicroPython module imports as part of the hat's
    // code (so they land after the variables block, not in imports_);
    // ff3a7402 dropped them.
    let code =
      gen.legacyVariant === 'ff3a7402'
        ? 'init_display()\n\n'
        : 'import random\nimport math\nimport machine\nimport st77xx\nimport lvgl as lv\n\ninit_display()\n\n'
    const nextBlock = block.nextConnection?.targetBlock()
    if (!nextBlock) {
      code += 'pass\n'
    }
    return code
  }

  forBlock.event_whenspotpeartimerexpires = function (block, gen) {
    gen.imports_.spotpear = 'from spotpear import *'
    const timer = fieldValue(block, 'TIMER_OPTION')
    // NOTE: the old code probes loops_ with the "event_whenspotpearbegin"
    // prefix (shared with the button hat) but never writes to loops_ for
    // timers, so `i` is always '' and two hats for the same timer overwrite
    // each other in libraries_. Preserved.
    const i = freeSuffix(gen, `event_whenspotpearbegin${timer}`)
    let code = `def on_timer_trigger_timer${timer}${i}(timer):\n`
    const nextBlock = block.nextConnection?.targetBlock()
    if (!nextBlock) {
      code += `${gen.INDENT}pass\n`
    } else {
      code += globalsLine(gen)
      const bodyCode = gen.scrub_(block, '')
      if (bodyCode.trim() !== '') {
        code += `${bodyCode
          .split('\n')
          .map((line) => gen.INDENT + line)
          .join('\n')}\n`
      }
    }
    gen.libraries_[`def on_timer_trigger_timer${timer}${i}`] = code
    return null
  }

  forBlock.event_whenspotpearbuttonpressed = function (block, gen) {
    gen.imports_.spotpear = 'from spotpear import *'
    const key = fieldValue(block, 'KEY_OPTION')
    const i = freeSuffix(gen, `event_whenspotpearbegin${key}`)
    gen.loops_[`event_whenspotpearbegin${key}${i}`] =
      `if button_${key}.is_pressed():\n` + `${gen.INDENT}${gen.INDENT}on_button_${key}${i}()`
    let code = `def on_button_${key}${i}():\n`
    const nextBlock = block.nextConnection?.targetBlock()
    if (!nextBlock) {
      code += `${gen.INDENT}pass\n`
    } else {
      code += globalsLine(gen)
      const bodyCode = gen.scrub_(block, '')
      if (bodyCode.trim() !== '') {
        code += `${bodyCode
          .split('\n')
          .map((line) => gen.INDENT + line)
          .join('\n')}\n`
      }
    }
    gen.libraries_[`def on_button_${key}${i}`] = code
    return null
  }

  forBlock.event_whenspotpearpinbeingtouched = function (block, gen) {
    gen.imports_.spotpear = 'from spotpear import *'
    const pin = fieldValue(block, 'PIN_OPTION')
    const i = freeSuffix(gen, `event_whenspotpearpinbeingtouched${pin}`)
    gen.loops_[`event_whenspotpearpinbeingtouched${pin}${i}`] =
      `if pin${pin}.is_pressed():\n` + `${gen.INDENT}${gen.INDENT}on_pin${pin}${i}()`
    let code = `def on_pin${pin}${i}():\n`
    const nextBlock = block.nextConnection?.targetBlock()
    if (!nextBlock) {
      code += `${gen.INDENT}pass\n`
    } else {
      code += globalsLine(gen)
      // LEGACY: unlike the button/timer hats, this one appends the body via
      // scrub_ without indenting it (old micro:bit-style code). Preserved.
      code = gen.scrub_(block, code)
    }
    gen.libraries_[`def on_pin${pin}${i}`] = code
    return null
  }
}
