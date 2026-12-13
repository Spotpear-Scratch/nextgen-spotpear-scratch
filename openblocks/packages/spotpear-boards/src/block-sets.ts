/**
 * Shared block sets and the `include` references that splice them into a board's `blocks.json`.
 *
 * A set is a `boards/<id>/` folder with a `blocks.json` and no `manifest.json` (`common` is bundled). A board
 * references it in two ways:
 *
 *   { "include": "common:pin" }                                  as a category: the whole category is copied
 *   { "include": "common:display", "blocks": ["drawPixel"] }     inside `blocks`: those blocks (all, in the
 *                                                                set's order, when `blocks` is omitted) are
 *                                                                spliced in here and the menus they use merged
 *
 * Resolution keeps the board's order, so a board can put its own blocks before, between and after shared ones.
 */
import { blockFiles, blockSetFolders, pick } from './bundled-files'
import type {
  BlockSet,
  BoardBlock,
  BoardBlockInclude,
  BoardBlocks,
  BoardBlocksSource,
  BoardCategory,
  BoardCategorySource,
  BoardMenu,
} from './types'
import { INCLUDE_REF, isInclude, validateBlocksShape } from './validate-blocks'
import { BoardValidationError, Checker } from './validation'

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/**
 * Whether a catalogue references any block set.
 * @param source - a shape-validated catalogue
 * @returns true when a category or a block entry is an include
 */
export const hasIncludes = (source: BoardBlocksSource): boolean =>
  source.categories.some((category) => isInclude(category) || category.blocks.some(isInclude))

interface IncludeTarget {
  set: BlockSet
  category: BoardCategory
}

function findTarget(c: Checker, path: string, ref: string, sets: readonly BlockSet[]): IncludeTarget | null {
  const match = INCLUDE_REF.exec(ref)
  if (!match) {
    c.fail(path, 'expected "<set>:<category>"')
    return null
  }
  const [, setId, categoryId] = match
  const set = sets.find((s) => s.id === setId)
  if (!set) {
    c.fail(path, `unknown block set "${setId}" (available: ${sets.map((s) => s.id).join(', ') || 'none'})`)
    return null
  }
  const category = set.blocks.categories.find((cat) => cat.id === categoryId)
  if (!category) {
    c.fail(
      path,
      `block set "${setId}" has no category "${categoryId}" (has: ${set.blocks.categories.map((cat) => cat.id).join(', ')})`,
    )
    return null
  }
  return { set, category }
}

/**
 * Copies the menus an included block reads into the including category.
 * @param c - the error collector
 * @param path - JSON path of the include entry, for errors
 * @param into - the including category's menus (modified)
 * @param from - the set category's menus
 * @param block - the included block whose `menu` arguments are looked up
 */
function mergeMenus(
  c: Checker,
  path: string,
  into: Record<string, BoardMenu>,
  from: Record<string, BoardMenu> | undefined,
  block: BoardBlock,
): void {
  for (const arg of Object.values(block.arguments ?? {})) {
    if (arg.menu === undefined) continue
    const menu = from?.[arg.menu]
    if (!menu) continue
    if (arg.menu in into) {
      if (JSON.stringify(into[arg.menu]) !== JSON.stringify(menu)) {
        c.fail(
          path,
          `included block "${block.opcode}" needs menu "${arg.menu}", which the category defines differently`,
        )
      }
      continue
    }
    into[arg.menu] = clone(menu)
  }
}

function resolveBlockInclude(
  c: Checker,
  path: string,
  entry: BoardBlockInclude,
  sets: readonly BlockSet[],
  menus: Record<string, BoardMenu>,
): (BoardBlock | '---')[] {
  const target = findTarget(c, `${path}.include`, entry.include, sets)
  if (!target) return []
  const source = target.category
  if (entry.blocks === undefined) {
    const out: (BoardBlock | '---')[] = []
    for (const block of source.blocks) {
      if (block !== '---') mergeMenus(c, path, menus, source.menus, block)
      out.push(clone(block))
    }
    return out
  }
  const out: (BoardBlock | '---')[] = []
  entry.blocks.forEach((opcode, k) => {
    const block = source.blocks.find((b): b is BoardBlock => b !== '---' && b.opcode === opcode)
    if (!block) {
      c.fail(
        `${path}.blocks[${k}]`,
        `"${entry.include}" has no block "${opcode}" (has: ${source.blocks
          .filter((b): b is BoardBlock => b !== '---')
          .map((b) => b.opcode)
          .join(', ')})`,
      )
      return
    }
    mergeMenus(c, path, menus, source.menus, block)
    out.push(clone(block))
  })
  return out
}

function resolveCategory(
  c: Checker,
  path: string,
  category: BoardCategorySource,
  sets: readonly BlockSet[],
): BoardCategory {
  const menus: Record<string, BoardMenu> = clone(category.menus ?? {})
  const blocks: (BoardBlock | '---')[] = []
  category.blocks.forEach((entry, j) => {
    if (entry === '---' || !isInclude(entry)) {
      blocks.push(entry)
      return
    }
    blocks.push(...resolveBlockInclude(c, `${path}.blocks[${j}]`, entry, sets, menus))
  })
  const seen = new Set<string>()
  for (const block of blocks) {
    if (block === '---') continue
    if (seen.has(block.opcode)) c.fail(path, `duplicate opcode "${block.opcode}" after resolving includes`)
    seen.add(block.opcode)
  }
  const resolved: BoardCategory = { ...category, blocks }
  if (category.menus !== undefined || Object.keys(menus).length) resolved.menus = menus
  return resolved
}

/**
 * Splices the referenced block sets into a shape-validated catalogue.
 * @param c - the error collector (paths continue the shape validator's)
 * @param source - a catalogue that may contain includes
 * @param sets - the block sets it may reference
 * @returns the resolved catalogue (a new object; `source` is not modified)
 */
export function resolveIncludes(c: Checker, source: BoardBlocksSource, sets: readonly BlockSet[]): BoardBlocks {
  const categories: BoardCategory[] = []
  const ids = new Set<string>()
  source.categories.forEach((entry, i) => {
    const path = `blocks.categories[${i}]`
    let category: BoardCategory | null
    if (isInclude(entry)) {
      const target = findTarget(c, `${path}.include`, entry.include, sets)
      category = target ? clone(target.category) : null
    } else {
      category = resolveCategory(c, path, entry, sets)
    }
    if (!category) return
    if (ids.has(category.id)) c.fail(`${path}.id`, `duplicate category id "${category.id}" after resolving includes`)
    ids.add(category.id)
    categories.push(category)
  })
  const resolved: BoardBlocks = { categories }
  if (source.hats !== undefined) resolved.hats = source.hats
  return resolved
}

let cache: BlockSet[] | null = null

/**
 * The block sets bundled with this package: every `boards/<id>/` folder that has a `blocks.json` but no
 * `manifest.json`. A set is validated once on first use; it must not itself contain includes or hats.
 * @returns the sets, sorted by id
 */
export function loadBundledBlockSets(): BlockSet[] {
  if (cache) return cache
  const sets: BlockSet[] = []
  for (const id of blockSetFolders()) {
    sets.push({ id, blocks: assertBlockSet(id, pick(blockFiles, id, 'blocks.json')) })
  }
  cache = sets
  return sets
}

/**
 * Validates a shared block set: a catalogue without includes and without hats.
 * @param id - the set's id, for error messages
 * @param input - the parsed `blocks.json`
 * @returns the typed catalogue
 * @throws {BoardValidationError} listing every problem
 */
export function assertBlockSet(id: string, input: unknown): BoardBlocks {
  const result = validateBlocksShape(input)
  if (!result.ok) throw new BoardValidationError(`invalid block set "${id}"`, result.errors)
  const c = new Checker('blocks')
  if (hasIncludes(result.value)) c.fail('blocks.categories', 'a block set cannot include other sets')
  if (result.value.hats !== undefined)
    c.fail('blocks.hats', 'a block set cannot define hats (they carry a device id)')
  if (c.errors.length) throw new BoardValidationError(`invalid block set "${id}"`, c.errors)
  return result.value as BoardBlocks
}

/**
 * One bundled block set by id.
 * @param id - the folder id, e.g. `common`
 * @returns the set's id and its validated catalogue
 * @throws {Error} when no bundled set has that id
 */
export function getBundledBlockSet(id: string): BlockSet {
  const set = loadBundledBlockSets().find((s) => s.id === id)
  if (!set) {
    throw new Error(
      `no bundled block set "${id}" (bundled: ${loadBundledBlockSets()
        .map((s) => s.id)
        .join(', ')})`,
    )
  }
  return set
}
