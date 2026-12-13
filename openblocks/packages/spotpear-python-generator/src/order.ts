/**
 * Operator precedence values for the Python generator.
 *
 * These are the exact numeric values of the old `Blockly.Python.ORDER_*` constants from
 * openblock-blocks/generators/python.js. Blockly 12's `CodeGenerator.valueToCode` only cares about
 * `Math.floor(order)` and the special classes 0 and 99, so the numbers are load-bearing and must not be renumbered.
 */
export const PyOrder = Object.freeze({
  ATOMIC: 0, // 0 "" ...
  COLLECTION: 1, // tuples, lists, dictionaries
  STRING_CONVERSION: 1, // `expression...`
  MEMBER: 2.1, // . []
  FUNCTION_CALL: 2.2, // ()
  EXPONENTIATION: 3, // **
  UNARY_SIGN: 4, // + -
  BITWISE_NOT: 4, // ~
  MULTIPLICATIVE: 5, // * / // %
  ADDITIVE: 6, // + -
  BITWISE_SHIFT: 7, // << >>
  BITWISE_AND: 8, // &
  BITWISE_XOR: 9, // ^
  BITWISE_OR: 10, // |
  RELATIONAL: 11, // in, not in, is, is not, <, <=, >, >=, <>, !=, ==
  LOGICAL_NOT: 12, // not
  LOGICAL_AND: 13, // and
  LOGICAL_OR: 14, // or
  CONDITIONAL: 15, // if else
  LAMBDA: 16, // lambda
  NONE: 99, // (...)

  /**
   * LEGACY: the old generator referenced `Blockly.Python.ORDER_UNARY_PREFIX` and
   * `Blockly.Python.ORDER_UNARY_POSTFIX` (control_wait_until, control_repeat_until, operator_join, operator_round)
   * but python.js never defined them, so `valueToCode` received `undefined`. The old build was compiled with
   * `goog.DEBUG=false`, which strips the `goog.asserts.fail` guard, so the call silently continued with
   * `Math.floor(undefined) = NaN` and `NaN <= innerOrder` is always false: the operand was never wrapped in
   * parentheses. Blockly 12 throws on a NaN order, so we pass 99 (NONE) instead, which is provably equivalent: with
   * outer class 99 parentheses are only considered when the inner class is also 99, and that case is explicitly
   * exempted, so parentheses are never added either.
   */
  LEGACY_UNDEFINED: 99,
})

/** The `ORDER_ATOMIC`, `ORDER_FUNCTION_CALL`, ... names of the old `Blockly.Python` API, one per `PyOrder` key. */
export type OrderAliases = { [K in keyof typeof PyOrder as `ORDER_${K}`]: number }

/**
 * `ORDER_ATOMIC`-style aliases (as instance properties on the generator) so code written against the old
 * `Blockly.Python.ORDER_*` API keeps working.
 */
export const ORDER_ALIASES: Readonly<OrderAliases> = Object.freeze(
  Object.fromEntries(Object.entries(PyOrder).map(([key, value]) => [`ORDER_${key}`, value])) as OrderAliases,
)
