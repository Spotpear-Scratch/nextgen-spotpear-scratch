// Ported from openblock-blocks/generators/python/control.js
//
// The old file defined control_forever / control_wait_until / control_repeat_until
// twice (a micro:bit variant followed by a SpotPear variant); only the last
// definition survived, so only the SpotPear variants are ported.
import type { PythonGenerator } from '../generator'
import { PyOrder } from '../order'

export default function registerControl(generator: PythonGenerator): void {
  const forBlock = generator.forBlock

  forBlock.control_wait = function (block, gen) {
    const arg0 = gen.valueToCode(block, 'DURATION', PyOrder.FUNCTION_CALL)
    const code = `sleep(${arg0} * 1000)\n`
    return code
  }

  forBlock.control_repeat = function (block, gen) {
    const repeats = gen.valueToCode(block, 'TIMES', PyOrder.FUNCTION_CALL)
    let branch = gen.statementToCode(block, 'SUBSTACK')
    branch = gen.addLoopTrap(branch, block)
    let code = `for count in range(${repeats}):\n`
    if (branch) {
      code += branch
    } else {
      code += `${gen.INDENT}pass\n`
    }
    return code
  }

  forBlock.control_forever = function (block, gen) {
    let branch = gen.statementToCode(block, 'SUBSTACK')
    branch = gen.addLoopTrap(branch, block)
    let code = 'while True:\n'
    code += branch
    if (gen.isBeginHat(block.getRootBlock().type)) {
      gen.firstLoop = false
      code += `${gen.INDENT}repeat()\n`
    }
    return code
  }

  forBlock.control_if = function (block, gen) {
    const argument = gen.valueToCode(block, 'CONDITION', PyOrder.NONE) || 'False'
    let branch = gen.statementToCode(block, 'SUBSTACK')
    branch = gen.addLoopTrap(branch, block)
    let code = `if ${argument}:\n`
    if (branch) {
      code += branch
    } else {
      code += `${gen.INDENT}pass\n`
    }
    return code
  }

  forBlock.control_if_else = function (block, gen) {
    const argument = gen.valueToCode(block, 'CONDITION', PyOrder.NONE) || 'False'
    let branch = gen.statementToCode(block, 'SUBSTACK')
    branch = gen.addLoopTrap(branch, block)
    let branch2 = gen.statementToCode(block, 'SUBSTACK2')
    branch2 = gen.addLoopTrap(branch2, block)
    let code = `if ${argument}:\n`
    if (branch) {
      code += branch
    } else {
      code += `${gen.INDENT}pass\n`
    }
    code += 'else:\n'
    if (branch2) {
      code += branch2
    } else {
      code += `${gen.INDENT}pass\n`
    }
    return code
  }

  forBlock.control_wait_until = function (block, gen) {
    // Old code: Blockly.Python.ORDER_UNARY_POSTFIX (undefined) -> see PyOrder.LEGACY_UNDEFINED
    const argument = gen.valueToCode(block, 'CONDITION', PyOrder.LEGACY_UNDEFINED) || 'False'
    let code = `while not ${argument}:\n`
    if (gen.isBeginHat(block.getRootBlock().type)) {
      code += `${gen.INDENT}repeat()\n`
    }
    return code
  }

  forBlock.control_repeat_until = function (block, gen) {
    // Old code: Blockly.Python.ORDER_UNARY_POSTFIX (undefined) -> see PyOrder.LEGACY_UNDEFINED
    const argument = gen.valueToCode(block, 'CONDITION', PyOrder.LEGACY_UNDEFINED) || 'False'
    let branch = gen.statementToCode(block, 'SUBSTACK')
    branch = gen.addLoopTrap(branch, block)
    let code = `while not ${argument}:\n`
    code += branch
    if (gen.isBeginHat(block.getRootBlock().type)) {
      code += `${gen.INDENT}repeat()\n`
    }
    return code
  }
}
