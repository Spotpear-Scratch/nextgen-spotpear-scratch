// Ported from openblock-blocks/generators/python/procedures.js
import type { Block } from 'blockly/core'
import type { PythonBlockHandler, PythonGenerator } from '../generator'
import { PyOrder } from '../order'
import { fieldValue } from './helpers'

/** scratch-blocks' procedure blocks (`procedures_call`, `procedures_prototype`) carry the proccode and argument names. */
interface ProcedureBlock extends Block {
  getProcCode(): string
  displayNames_: string[]
}

export default function registerProcedures(generator: PythonGenerator): void {
  const forBlock = generator.forBlock
  const Blockly = generator.Blockly
  const PROCEDURE = Blockly.Names.NameType.PROCEDURE
  const INPUT_VALUE = Blockly.inputs.inputTypes.VALUE

  forBlock.procedures_definition = function (block, gen) {
    let func = gen.statementToCode(block, 'custom_block')

    // Delete first indent.
    func = func.slice(2)
    let code = `${func}:\n`

    const nextBlock = block.nextConnection?.targetBlock()
    if (!nextBlock) {
      code += `${gen.INDENT}pass\n`
    } else {
      const variablesName: string[] = []
      for (const variable of Object.values(gen.variables_)) {
        variablesName.push(variable.slice(0, variable.indexOf('=') - 1))
      }
      if (variablesName.length !== 0) {
        code += `${gen.INDENT}global ${variablesName.join(', ')}\n`
      }

      // The body is indented under the `def`, as the hats do. The OLD generator appended it at column 0, so the
      // function did nothing and the body ran once at import (TODO 100, an intentional change).
      const bodyCode = gen.scrub_(block, '')
      code += bodyCode
        .split('\n')
        .map((line) => (line === '' ? line : gen.INDENT + line))
        .join('\n')
    }

    gen.customFunctions_[func] = code
    return null
  }

  forBlock.procedures_call = function (block, gen) {
    // Generators can not automatically handle indefinite parameters. We should get
    // block.inputList and handle
    let funcName = (block as ProcedureBlock).getProcCode()
    funcName = funcName.replace(/ /g, '_')
    funcName = funcName.replace(/%n/g, 'N')
    funcName = funcName.replace(/%s/g, 'S')
    funcName = funcName.replace(/%b/g, 'B')
    funcName = gen.nameDB_.getName(funcName, PROCEDURE)

    const argCode: string[] = []
    for (const input of block.inputList) {
      if (input.type === INPUT_VALUE) {
        const targetBlock = input.connection?.targetBlock()
        if (targetBlock) {
          const targetCode = gen.blockToCode(targetBlock)
          argCode.push(targetCode[0])
        } else {
          // If empty means it's a boolean
          // LEGACY: lowercase 'false' (not valid Python). Preserved.
          argCode.push('false')
        }
      }
    }

    // LEGACY: trailing ';' (harmless in Python). Preserved.
    const code = `${funcName}(${argCode.join(', ')});\n`
    return code
  }

  forBlock.procedures_prototype = function (block, gen) {
    let funcName = (block as ProcedureBlock).getProcCode()
    const argName = (block as ProcedureBlock).displayNames_
    const argCode: string[] = []

    funcName = funcName.replace(/ /g, '_')
    for (const name of argName) {
      const ch = funcName.charAt(funcName.search(/%[nsb]/g) + 1)
      const safeArgName = gen.nameDB_.getName(name, PROCEDURE)
      gen.customFunctionsArgName_[name] = safeArgName

      if (ch === 'n') {
        funcName = funcName.replace('%n', 'N')
        argCode.push(safeArgName)
      } else if (ch === 's') {
        funcName = funcName.replace('%s', 'S')
        argCode.push(safeArgName)
      } else {
        funcName = funcName.replace('%b', 'B')
        argCode.push(safeArgName)
      }
    }
    funcName = gen.nameDB_.getName(funcName, PROCEDURE)

    const code = `def ${funcName}(${argCode.join(', ')})`
    return code
  }

  const argumentReporter: PythonBlockHandler = function (block, gen) {
    const argName = fieldValue(block, 'VALUE')
    const safeArgName = gen.customFunctionsArgName_[argName]
    return [safeArgName, PyOrder.ATOMIC]
  }
  forBlock.argument_reporter_boolean = argumentReporter
  forBlock.argument_reporter_number = argumentReporter
  forBlock.argument_reporter_string = argumentReporter
  // scratch-blocks 2.x merged the number and string reporters into one block type.
  forBlock.argument_reporter_string_number = argumentReporter
}
