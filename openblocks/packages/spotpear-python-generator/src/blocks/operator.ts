// Ported from openblock-blocks/generators/python/operator.js
import type { PythonBlockHandler, PythonGenerator } from '../generator'
import { PyOrder } from '../order'
import { fieldValue, isNumberCode } from './helpers'

export default function registerOperator(generator: PythonGenerator): void {
  const forBlock = generator.forBlock

  const arithmetic: PythonBlockHandler = function (block, gen) {
    const oplist: Record<string, [string, number]> = {
      operator_add: [' + ', PyOrder.ADDITIVE],
      operator_subtract: [' - ', PyOrder.ADDITIVE],
      operator_multiply: [' * ', PyOrder.MULTIPLICATIVE],
      operator_divide: [' / ', PyOrder.MULTIPLICATIVE],
    }
    const [op, order] = oplist[block.type]
    // Numeric value.
    const argument0 = gen.valueToCode(block, 'NUM1', order) || '0'
    const argument1 = gen.valueToCode(block, 'NUM2', order) || '0'
    const code = argument0 + op + argument1
    return [code, order]
  }
  forBlock.operator_arithmetic = arithmetic
  forBlock.operator_add = arithmetic
  forBlock.operator_subtract = arithmetic
  forBlock.operator_multiply = arithmetic
  forBlock.operator_divide = arithmetic

  forBlock.operator_random = function (block, gen) {
    // NOTE: the old handler does not add `import random` to imports_. Preserved.
    const arg0 = gen.valueToCode(block, 'FROM', PyOrder.FUNCTION_CALL) || '0'
    const arg1 = gen.valueToCode(block, 'TO', PyOrder.FUNCTION_CALL) || '0'
    const code = `random.randint(${arg0}, ${arg1})`
    return [code, PyOrder.FUNCTION_CALL]
  }

  const compare: PythonBlockHandler = function (block, gen) {
    const oplist: Record<string, string> = {
      operator_gt: ' > ',
      operator_equals: ' == ',
      operator_lt: ' < ',
    }
    const order = PyOrder.RELATIONAL
    let arg0 = gen.valueToCode(block, 'OPERAND1', order)
    let arg1 = gen.valueToCode(block, 'OPERAND2', order)
    // LEGACY: same first/last-character stripping hack as data_setvariableto.
    if (isNumberCode(arg0.slice(1, -1))) {
      // Arg is a number
      arg0 = parseFloat(arg0.slice(1, -1)).toString()
    } else if (arg0 === "''") {
      // Arg is a empty string
      arg0 = '0'
    }
    if (isNumberCode(arg1.slice(1, -1))) {
      arg1 = parseFloat(arg1.slice(1, -1)).toString()
    } else if (arg1 === "''") {
      arg1 = '0'
    }
    const op = oplist[block.type]
    const code = arg0 + op + arg1
    return [code, order]
  }
  forBlock.operator_compare = compare
  forBlock.operator_gt = compare
  forBlock.operator_equals = compare
  forBlock.operator_lt = compare

  const operation: PythonBlockHandler = function (block, gen) {
    const oplist: Record<string, string> = {
      operator_and: ' and ',
      operator_or: ' or ',
    }
    const order = block.type === 'operator_and' ? PyOrder.LOGICAL_AND : PyOrder.LOGICAL_OR
    const arg0 = gen.valueToCode(block, 'OPERAND1', order) || '0'
    const arg1 = gen.valueToCode(block, 'OPERAND2', order) || '0'
    const op = oplist[block.type]
    const code = arg0 + op + arg1
    return [code, order]
  }
  forBlock.operator_operation = operation
  forBlock.operator_and = operation
  forBlock.operator_or = operation

  forBlock.operator_not = function (block, gen) {
    // Negation.
    const order = PyOrder.LOGICAL_NOT
    // LEGACY: the default is lowercase 'false' (not valid Python). Preserved.
    const arg0 = gen.valueToCode(block, 'OPERAND', order) || 'false'
    const code = `not ${arg0}`
    return [code, order]
  }

  forBlock.operator_join = function (block, gen) {
    // Old code: Blockly.Python.ORDER_UNARY_PREFIX (undefined) -> see PyOrder.LEGACY_UNDEFINED
    const order = PyOrder.LEGACY_UNDEFINED
    const arg0 = gen.valueToCode(block, 'STRING1', order) || "''"
    const arg1 = gen.valueToCode(block, 'STRING2', order) || "''"
    const code = `str(${arg0}) + str(${arg1})`
    return [code, PyOrder.ADDITIVE]
  }

  forBlock.operator_letter_of = function (block, gen) {
    const arg0 = gen.valueToCode(block, 'STRING', PyOrder.UNARY_SIGN) || "''"
    let arg1: string | number = gen.valueToCode(block, 'LETTER', PyOrder.MEMBER) || '0'
    // Arg is a number
    if (isNumberCode(arg1)) {
      arg1 = Number(arg1) - 1
    } else {
      arg1 = `${arg1} - 1`
    }
    const code = `${arg0}[${arg1}]`
    return [code, PyOrder.MEMBER]
  }

  forBlock.operator_length = function (block, gen) {
    const arg0 = gen.valueToCode(block, 'STRING', PyOrder.FUNCTION_CALL) || "''"
    const code = `len(${arg0})`
    return [code, PyOrder.FUNCTION_CALL]
  }

  forBlock.operator_contains = function (block, gen) {
    const order = PyOrder.FUNCTION_CALL
    const arg0 = gen.valueToCode(block, 'STRING1', order) || "''"
    const arg1 = gen.valueToCode(block, 'STRING2', order) || '0'
    const code = `str(${arg0}).find(str(${arg1})) > -1`
    return [code, PyOrder.RELATIONAL]
  }

  forBlock.operator_mod = function (block, gen) {
    const order = PyOrder.MULTIPLICATIVE
    const arg0 = gen.valueToCode(block, 'NUM1', order) || '0'
    const arg1 = gen.valueToCode(block, 'NUM2', order) || '0'
    const code = `${arg0} % ${arg1}`
    return [code, order]
  }

  forBlock.operator_round = function (block, gen) {
    // Old code: Blockly.Python.ORDER_UNARY_POSTFIX (undefined) -> see PyOrder.LEGACY_UNDEFINED
    const order = PyOrder.LEGACY_UNDEFINED
    const arg0 = gen.valueToCode(block, 'NUM', order) || '0'
    const code = `round(${arg0})`
    return [code, PyOrder.FUNCTION_CALL]
  }

  forBlock.operator_mathop = function (block, gen) {
    const mode = fieldValue(block, 'OPERATOR')
    const arg0 = gen.valueToCode(block, 'NUM', PyOrder.FUNCTION_CALL) || '0'
    gen.imports_.math = 'import math'
    let code = ''
    let order: number = PyOrder.FUNCTION_CALL
    switch (mode) {
      case 'abs':
        code = `math.fabs(${arg0})`
        break
      case 'floor':
        code = `math.floor(${arg0})`
        break
      case 'ceiling':
        code = `math.ceil(${arg0})`
        break
      case 'sqrt':
        code = `math.sqrt(${arg0})`
        break
      case 'sin':
        code = `math.sin(${arg0} / 180.0 * math.pi)`
        break
      case 'cos':
        code = `math.cos(${arg0} / 180.0 * math.pi)`
        break
      case 'tan':
        code = `math.tan(${arg0} / 180.0 * math.pi)`
        break
      case 'asin':
        code = `math.asin(${arg0}) / math.pi * 180`
        order = PyOrder.MULTIPLICATIVE
        break
      case 'acos':
        // LEGACY: the old generator emits acosh (hyperbolic) for acos. Preserved.
        code = `math.acosh(${arg0}) / math.pi * 180`
        order = PyOrder.MULTIPLICATIVE
        break
      case 'atan':
        code = `math.atan(${arg0}) / math.pi * 180`
        order = PyOrder.MULTIPLICATIVE
        break
      case 'ln':
        code = `math.log(${arg0})`
        break
      case 'log':
        code = `math.log(${arg0}, 10)`
        break
      case 'e ^':
        code = `math.exp(${arg0})`
        break
      case '10 ^':
        code = `math.pow(10, ${arg0})`
        break
    }
    return [code, order]
  }
}
