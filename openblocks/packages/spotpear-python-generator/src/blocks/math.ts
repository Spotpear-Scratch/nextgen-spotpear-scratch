// Ported from openblock-blocks/generators/python/math.js
import type { PythonBlockHandler, PythonGenerator } from '../generator'
import { PyOrder } from '../order'
import { fieldValue, rawCode } from './helpers'

/**
 * The old `math_n100to100_number` handler was (accidentally) aliased to `Blockly.Arduino['math_number']`, which
 * uses the *Arduino* generator's ORDER_UNARY_PREFIX (= 2) for negative numbers instead of Python's
 * ORDER_UNARY_SIGN (= 4). Preserved for fidelity.
 */
const ARDUINO_ORDER_UNARY_PREFIX = 2

export default function registerMath(generator: PythonGenerator): void {
  const mathNumber: PythonBlockHandler = function (block) {
    // Numeric value.
    let code = parseFloat(fieldValue(block, 'NUM'))
    if (isNaN(code)) {
      code = 0
    }
    // -4.abs() returns -4 in Dart due to strange order of operation choices.
    // -4 is actually an operator and a number.  Reflect this in the order.
    const order = code < 0 ? PyOrder.UNARY_SIGN : PyOrder.ATOMIC
    return [rawCode(code), order]
  }

  generator.forBlock.math_number = mathNumber
  generator.forBlock.math_integer = mathNumber
  generator.forBlock.math_whole_number = mathNumber
  generator.forBlock.math_positive_number = mathNumber
  generator.forBlock.math_angle = mathNumber
  generator.forBlock.math_int8_number = mathNumber
  generator.forBlock.math_uint8_number = mathNumber
  generator.forBlock.math_int9_number = mathNumber
  generator.forBlock.math_uint10_number = mathNumber
  generator.forBlock.math_int11_number = mathNumber
  generator.forBlock.math_uint16_number = mathNumber
  generator.forBlock.math_int0to100_number = mathNumber
  generator.forBlock.math_0to100_number = mathNumber
  generator.forBlock.math_intn100to100_number = mathNumber
  generator.forBlock.math_n100to100_number = function (block) {
    let code = parseFloat(fieldValue(block, 'NUM'))
    if (isNaN(code)) {
      code = 0
    }
    const order = code < 0 ? ARDUINO_ORDER_UNARY_PREFIX : PyOrder.ATOMIC
    return [rawCode(code), order]
  }
  generator.forBlock.math_half_angle = mathNumber
}
