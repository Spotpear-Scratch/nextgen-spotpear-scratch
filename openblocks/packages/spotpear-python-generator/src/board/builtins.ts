// Generator built-ins: handlers for blocks whose legacy output is computed rather than templated. A block selects
// one with `"python": {"builtin": "<name>"}` in blocks.json; the names are listed in `PYTHON_BUILTINS` of
// @spotpear/boards so the validator can check them.
import type { PythonBuiltin } from '@spotpear/boards'
import { rawCode } from '../blocks/helpers'
import type { PythonBlockHandler } from '../generator'
import { PyOrder } from '../order'

const stripParens = (s: string): string => s.replace(/^\((.*)\)$/, '$1')

/**
 * One operand of the legacy rgb reporter: a literal is clamped to 0..255, an expression is paren-stripped and
 * then shifted as a string (which yields NaN, i.e. 0 in the sum).
 * @param operand - the operand's code, or 0 when the input is empty
 * @returns the folded operand
 */
const rgbOperand = (operand: string | number): string | number =>
  typeof operand === 'string' && isNaN(Number(operand))
    ? stripParens(operand)
    : Math.max(0, Math.min(Number(operand), 255))

/**
 * `r[RED] g[GREEN] b[BLUE] to hex` as the original generator computed it: the colour is folded to one number
 * at generation time, `(r << 16) + (g << 8) + b`, and returned as a JS number (scrub_ stringifies it).
 * @param block - the `spotpear_display_rgb` instance being generated
 * @param gen - the generator
 * @returns the folded number at ATOMIC precedence
 */
const legacyRgb: PythonBlockHandler = (block, gen) => {
  const order = PyOrder.FUNCTION_CALL
  const cr = rgbOperand(gen.valueToCode(block, 'RED', order) || 0)
  const cg = rgbOperand(gen.valueToCode(block, 'GREEN', order) || 0)
  const cb = rgbOperand(gen.valueToCode(block, 'BLUE', order) || 0)
  const code = (Number(cr) << 16) + (Number(cg) << 8) + Number(cb) + 0x0
  return [rawCode(code), PyOrder.ATOMIC]
}

export const BUILTINS: Readonly<Record<PythonBuiltin, PythonBlockHandler>> = Object.freeze({
  legacyRgb,
})
