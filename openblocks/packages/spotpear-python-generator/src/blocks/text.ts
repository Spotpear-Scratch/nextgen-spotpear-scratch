// Ported from openblock-blocks/generators/python/text.js
import type { PythonGenerator } from '../generator'
import { PyOrder } from '../order'
import { fieldValue } from './helpers'

export default function registerText(generator: PythonGenerator): void {
  generator.forBlock.text = function (block, gen) {
    // Text value.
    const code = gen.quote_(fieldValue(block, 'TEXT'))
    return [code, PyOrder.ATOMIC]
  }
}
