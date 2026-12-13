// Ported from openblock-blocks/generators/python/colour.js
import type { PythonGenerator } from '../generator'
import { PyOrder } from '../order'
import { fieldValue } from './helpers'

export default function registerColour(generator: PythonGenerator): void {
  generator.forBlock.colour_picker = function (block) {
    // Numeric value.
    const code = fieldValue(block, 'COLOUR')
    return [code, PyOrder.ATOMIC]
  }
}
