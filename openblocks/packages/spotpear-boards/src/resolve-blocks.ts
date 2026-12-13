import { loadBundledBlockSets, resolveIncludes } from './block-sets'
import type { BlockSet, BoardBlocks, ValidationResult } from './types'
import { validateBlocksShape } from './validate-blocks'
import { BoardValidationError, Checker } from './validation'

export interface ValidateBlocksOptions {
  /** The block sets `include` references may name (default: the sets bundled with this package). */
  sets?: readonly BlockSet[]
}

/**
 * Checks a parsed `blocks.json` and resolves its `include` references against the block sets. Every problem is
 * reported with its JSON path (`blocks.categories[2].blocks[0]...`); the returned catalogue contains no includes.
 * @param input - the parsed JSON
 * @param options - which block sets may be referenced
 * @returns the resolved block catalogue (typed) or the list of errors
 */
export function validateBlocks(input: unknown, options: ValidateBlocksOptions = {}): ValidationResult<BoardBlocks> {
  const shape = validateBlocksShape(input)
  if (!shape.ok) return shape
  const c = new Checker('blocks')
  const resolved = resolveIncludes(c, shape.value, options.sets ?? loadBundledBlockSets())
  return c.result(resolved)
}

/**
 * `validateBlocks` that throws.
 * @param input - the parsed JSON
 * @param options - which block sets may be referenced
 * @returns the resolved catalogue, typed
 * @throws {BoardValidationError} listing every problem
 */
export function assertBlocks(input: unknown, options: ValidateBlocksOptions = {}): BoardBlocks {
  const result = validateBlocks(input, options)
  if (!result.ok) throw new BoardValidationError('invalid board blocks', result.errors)
  return result.value
}
