/**
 * Bounded number inputs. A `number` argument with `min`/`max` selects one of the VM's bounded shadow blocks
 * (`ArgumentType.UINT8_NUMBER` -> `math_uint8_number`, ...). Only the ranges the VM maps are supported.
 */
export interface BoundedNumberType {
  min: number
  max: number
  /** The VM `ArgumentType` value. */
  argumentType: string
  /** The scratch-blocks shadow block type. */
  shadowType: string
}

export const BOUNDED_NUMBER_TYPES: readonly BoundedNumberType[] = Object.freeze([
  { min: 0, max: 255, argumentType: 'uint8_number', shadowType: 'math_uint8_number' },
  { min: 0, max: 1023, argumentType: 'uint10_number', shadowType: 'math_uint10_number' },
])

export const boundedNumberType = (min: number, max: number): BoundedNumberType | undefined =>
  BOUNDED_NUMBER_TYPES.find((t) => t.min === min && t.max === max)

export const supportedRangesText = (): string => BOUNDED_NUMBER_TYPES.map((t) => `${t.min}..${t.max}`).join(', ')
