// Typing seams shared by the block handlers.
import type { Block } from 'blockly/core'

/**
 * Reads a field value. Blockly types `getFieldValue()` as `any`; every field the generator reads (text, number,
 * dropdown, variable) holds a string.
 * @param block - block to read the field from
 * @param name - which field to read
 * @returns the field's current value
 */
export const fieldValue = (block: Block, name: string): string => block.getFieldValue(name) as string

/**
 * LEGACY: `math_*`, `matrix` and `spotpear_display_rgb` hand a JS number (not its text) to the generator, which
 * the old generator turned into text by string concatenation; `scrub_` does the same with `String()`. Blockly's
 * handler type only admits strings, so the value is passed through unchanged.
 * @param value - the code as the old handler produced it
 * @returns the same value, typed as generated code
 */
export const rawCode = (value: number | string): string => value as string

/**
 * The old generator's "arg is a number" test, `parseFloat(s) == s`. Loose equality converts `s` with ToNumber, so
 * the test holds exactly when `parseFloat` and `Number` agree on `s` (`'12'`, `' 1.5 '`, `'Infinity'`, but not
 * `'12abc'`, `'0x10'` or `''`).
 * @param s - operand code
 * @returns whether `s` is a plain number
 */
export const isNumberCode = (s: string): boolean => parseFloat(s) === Number(s)
