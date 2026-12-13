// Ported from openblock-blocks/generators/python/data.js
import type { Block } from 'blockly/core'
import type { PythonGenerator } from '../generator'
import { PyOrder } from '../order'
import { fieldValue, isNumberCode } from './helpers'

export default function registerData(generator: PythonGenerator): void {
  const forBlock = generator.forBlock
  const VARIABLE = generator.Blockly.Names.NameType.VARIABLE
  const varName = (gen: PythonGenerator, block: Block, field: string): string =>
    gen.nameDB_.getName(fieldValue(block, field), VARIABLE)

  forBlock.data_variable = function (block, gen) {
    return [varName(gen, block, 'VARIABLE'), PyOrder.ATOMIC]
  }

  forBlock.data_setvariableto = function (block, gen) {
    let arg0 = gen.valueToCode(block, 'VALUE', PyOrder.ADDITIVE) || '0'
    const name = varName(gen, block, 'VARIABLE')
    if (name === 'unnamed') {
      return ''
    }
    // Arg is a number
    // LEGACY: this strips the first and last character (meant for the quotes
    // of a `text` shadow) without checking they are quotes, so e.g. a bare
    // `123` from a math reporter becomes `2`. Preserved.
    if (isNumberCode(arg0.slice(1, -1))) {
      arg0 = parseFloat(arg0.slice(1, -1)).toString()
    }
    return `${name} = ${arg0}\n`
  }

  forBlock.data_changevariableby = function (block, gen) {
    const arg0 = gen.valueToCode(block, 'VALUE', PyOrder.ADDITIVE) || '0'
    const name = varName(gen, block, 'VARIABLE')
    if (name === 'unnamed') {
      return ''
    }
    return `${name} += ${arg0}\n`
  }

  forBlock.data_showvariable = function () {
    return ''
  }

  forBlock.data_hidevariable = function () {
    return ''
  }

  forBlock.data_listcontents = function (block, gen) {
    return [varName(gen, block, 'LIST'), PyOrder.ATOMIC]
  }

  forBlock.data_addtolist = function (block, gen) {
    const item = gen.valueToCode(block, 'ITEM', PyOrder.ADDITIVE) || '0'
    const name = varName(gen, block, 'LIST')
    if (name === 'unnamed') {
      return ''
    }
    return `${name}.append(${item})\n`
  }

  forBlock.data_deleteoflist = function (block, gen) {
    const index = gen.valueToCode(block, 'INDEX', PyOrder.ADDITIVE) || '0'
    const name = varName(gen, block, 'LIST')
    if (name === 'unnamed') {
      return ''
    }
    return `del ${name}[${index} - 1]\n`
  }

  forBlock.data_deletealloflist = function (block, gen) {
    const name = varName(gen, block, 'LIST')
    if (name === 'unnamed') {
      return ''
    }
    return `del ${name}[0:]\n`
  }

  forBlock.data_insertatlist = function (block, gen) {
    const item = gen.valueToCode(block, 'ITEM', PyOrder.ADDITIVE) || '0'
    const index = gen.valueToCode(block, 'INDEX', PyOrder.ADDITIVE) || '0'
    const name = varName(gen, block, 'LIST')
    if (name === 'unnamed') {
      return ''
    }
    return `${name}.insert(${index} - 1, ${item})\n`
  }

  forBlock.data_replaceitemoflist = function (block, gen) {
    const item = gen.valueToCode(block, 'ITEM', PyOrder.ADDITIVE) || '0'
    const index = gen.valueToCode(block, 'INDEX', PyOrder.ADDITIVE) || '0'
    const name = varName(gen, block, 'LIST')
    if (name === 'unnamed') {
      return ''
    }
    return `${name}[${index} - 1] = ${item}\n`
  }

  forBlock.data_itemoflist = function (block, gen) {
    const index = gen.valueToCode(block, 'INDEX', PyOrder.ADDITIVE) || '0'
    const name = varName(gen, block, 'LIST')
    return [`${name}[${index} - 1]`, PyOrder.ATOMIC]
  }

  forBlock.data_itemnumoflist = function (block, gen) {
    const item = gen.valueToCode(block, 'ITEM', PyOrder.ADDITIVE) || '0'
    const name = varName(gen, block, 'LIST')
    return [`${name}.index(${item}) + 1`, PyOrder.UNARY_SIGN]
  }

  forBlock.data_lengthoflist = function (block, gen) {
    const name = varName(gen, block, 'LIST')
    return [`len(${name})`, PyOrder.ATOMIC]
  }

  forBlock.data_listcontainsitem = function (block, gen) {
    const item = gen.valueToCode(block, 'ITEM', PyOrder.ADDITIVE) || '0'
    const name = varName(gen, block, 'LIST')
    return [`${item} in ${name}`, PyOrder.RELATIONAL]
  }

  forBlock.data_showlist = function () {
    return ''
  }

  forBlock.data_hidelist = function () {
    return ''
  }
}
