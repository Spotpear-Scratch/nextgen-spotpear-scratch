// Ported from openblock-blocks/generators/python/matrix.js
import type { PythonGenerator } from '../generator'
import { PyOrder } from '../order'
import { fieldValue, rawCode } from './helpers'

export default function registerMatrix(generator: PythonGenerator): void {
  generator.forBlock.matrix = function (block) {
    // Numeric value.
    let code: string | number = fieldValue(block, 'MATRIX')
    if (isNaN(Number(code))) {
      code = 0
    }
    return [rawCode(code), PyOrder.ATOMIC]
  }

  // scratch-blocks 2.x does not define a `matrix16x16` block (openblock-blocks
  // did); the handler is registered for hosts that define one.
  generator.forBlock.matrix16x16 = generator.forBlock.matrix
}
