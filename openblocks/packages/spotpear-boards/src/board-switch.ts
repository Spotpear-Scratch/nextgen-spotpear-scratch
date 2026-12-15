/**
 * Changing the board of a project (docs/design-board-switch.md): which of the old board's blocks exist, exactly,
 * on the new board, and where a pin value goes. Pure functions over resolved catalogues and manifests; the VM
 * applies them to a project.
 */
import type { BoardBlock, BoardBlocks, BoardCategory, BoardManifest, BoardMenu, BoardPin } from './types'

/** One side of a switch: a board's device id (the opcode prefix), its resolved blocks and its manifest. */
export interface SwitchSide {
  deviceId: string
  blocks: BoardBlocks
  manifest: BoardManifest
}

/** What moves from one board to the other (decision 2). */
export interface BlockMatch {
  /** Old opcode -> new opcode, for the blocks, the menu shadows and the hats that move. */
  opcodes: Map<string, string>
  /**
   * Old opcode of a block that moves -> the names of its arguments whose value is a pin (a menu with a `pins`
   * source). The value sits in the block's field of that name, or in the menu shadow of the input of that name.
   */
  pinArguments: Map<string, string[]>
  /** Old opcode of a pin menu's shadow -> the name of its field holding the pin. */
  pinShadows: Map<string, string>
}

/**
 * The prefix of a board's hat opcodes, which a board writes out in full (`event_whenspotpearbegin`).
 * @param deviceId - the board's device id
 * @returns `event_when<deviceId>`
 */
export const hatPrefix = (deviceId: string): string => `event_when${deviceId}`

/**
 * The opcode of a menu's shadow block, as the VM's `_makeExtensionMenuId` makes it.
 * @param deviceId - the board's device id, which prefixes its categories
 * @param categoryId - the category the menu belongs to, as `blocks.json` writes it
 * @param menuName - the menu's key in the category's `menus`
 * @returns `<deviceId>_<categoryId>_menu_<menuName>`
 */
export const menuShadowOpcode = (deviceId: string, categoryId: string, menuName: string): string =>
  `${deviceId}_${categoryId}_menu_${menuName}`

/**
 * JSON with the keys of every object sorted, so two definitions written in another key order compare equal.
 * @param value - any JSON value
 * @returns its canonical text
 */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  )

/**
 * What a block does, for comparing two boards' blocks: its free-form note is left out, and so are its arguments'
 * defaults, which only say what a new block from the palette starts with (each board's for its own screen); a
 * block in a program carries its own values.
 * @param block - a block definition
 * @returns the parts that must be identical
 */
const definitionOf = (block: BoardBlock): unknown => ({
  ...block,
  notes: undefined,
  arguments:
    block.arguments &&
    Object.fromEntries(Object.entries(block.arguments).map(([name, arg]) => [name, { ...arg, default: undefined }])),
})

const isPinMenu = (menu: BoardMenu | undefined): boolean =>
  Boolean(menu && typeof menu.source === 'string' && (menu.source === 'pins' || menu.source.startsWith('pins:')))

/**
 * Whether two menus are the same menu. A menu filled from the board (`source`) is the same when its source and
 * written items are: the boards' own pins or engines then fill it, and the values are checked on the new board.
 * @param a - a menu of the old board
 * @param b - a menu of the new board
 * @returns true when they are the same
 */
const sameMenu = (a: BoardMenu | undefined, b: BoardMenu | undefined): boolean =>
  a !== undefined && b !== undefined && canonical(a) === canonical(b)

const blocksOf = (category: BoardCategory): BoardBlock[] =>
  category.blocks.filter((b): b is BoardBlock => typeof b === 'object')

/**
 * Whether a block of the old board is exactly a block of the new one: the same definition, and the same menus
 * behind its arguments.
 * @param a - the old board's block
 * @param aMenus - the old category's menus
 * @param b - the new board's block
 * @param bMenus - the new category's menus
 * @returns true when the block moves
 */
const sameBlock = (
  a: BoardBlock,
  aMenus: Record<string, BoardMenu>,
  b: BoardBlock,
  bMenus: Record<string, BoardMenu>,
): boolean => {
  if (canonical(definitionOf(a)) !== canonical(definitionOf(b))) return false
  return Object.values(a.arguments ?? {}).every((arg) => !arg.menu || sameMenu(aMenus[arg.menu], bMenus[arg.menu]))
}

/**
 * Which blocks of one board exist, exactly, on another (decision 2): blocks of the same category and opcode with
 * identical definitions and menus, their menu shadows, hats with the same name after the board's prefix and the
 * same definition, and the start hat, which every board has once.
 * @param from - the board the project has
 * @param to - the board chosen
 * @returns the opcodes that move and where their pin values sit
 */
export function matchingBlocks(from: SwitchSide, to: SwitchSide): BlockMatch {
  const opcodes = new Map<string, string>()
  const pinArguments = new Map<string, string[]>()
  const pinShadows = new Map<string, string>()
  const targetCategories = new Map(to.blocks.categories.map((c) => [c.id, c]))

  for (const category of from.blocks.categories) {
    const other = targetCategories.get(category.id)
    if (!other) continue
    const menus = category.menus ?? {}
    const otherMenus = other.menus ?? {}
    const otherBlocks = new Map(blocksOf(other).map((b) => [b.opcode, b]))
    for (const block of blocksOf(category)) {
      const match = otherBlocks.get(block.opcode)
      if (!match || !sameBlock(block, menus, match, otherMenus)) continue
      const opcode = `${from.deviceId}_${category.id}_${block.opcode}`
      opcodes.set(opcode, `${to.deviceId}_${category.id}_${block.opcode}`)
      const pins: string[] = []
      for (const [name, arg] of Object.entries(block.arguments ?? {})) {
        if (!arg.menu) continue
        opcodes.set(
          menuShadowOpcode(from.deviceId, category.id, arg.menu),
          menuShadowOpcode(to.deviceId, category.id, arg.menu),
        )
        if (isPinMenu(menus[arg.menu])) {
          pins.push(name)
          pinShadows.set(menuShadowOpcode(from.deviceId, category.id, arg.menu), arg.menu)
        }
      }
      if (pins.length) pinArguments.set(opcode, pins)
    }
  }

  const fromPrefix = hatPrefix(from.deviceId)
  const toPrefix = hatPrefix(to.deviceId)
  const targetHats = to.blocks.hats ?? []
  const beginOf = (hats: BoardBlock[]): BoardBlock | undefined => hats.find((h) => h.python.hat?.kind === 'begin')
  const begin = beginOf(from.blocks.hats ?? [])
  const targetBegin = beginOf(targetHats)
  if (begin && targetBegin) opcodes.set(begin.opcode, targetBegin.opcode)
  for (const hat of from.blocks.hats ?? []) {
    if (hat === begin || !hat.opcode.startsWith(fromPrefix)) continue
    const name = toPrefix + hat.opcode.slice(fromPrefix.length)
    const match = targetHats.find((h) => h.opcode === name)
    if (match && canonical(definitionOf({ ...hat, opcode: name })) === canonical(definitionOf(match))) {
      opcodes.set(hat.opcode, name)
    }
  }
  return { opcodes, pinArguments, pinShadows }
}

/**
 * The board whose blocks an opcode belongs to, among the given device ids: `<deviceId>_…` for blocks and menu
 * shadows, `event_when<deviceId>…` for hats. The longest id wins (`spotpears3box` before `spotpear`).
 * @param opcode - a block's opcode
 * @param deviceIds - the device ids of the boards the editor knows
 * @returns the device id, or null for a block of no board (Scratch's own)
 */
export function boardOfOpcode(opcode: string, deviceIds: readonly string[]): string | null {
  let found: string | null = null
  for (const id of deviceIds) {
    if (found !== null && found.length >= id.length) continue
    if (opcode.startsWith(`${id}_`) || opcode.startsWith(hatPrefix(id))) found = id
  }
  return found
}

const pinValue = (pin: BoardPin, index: number): string => String(pin.id ?? index)

/**
 * Where a pin value of the old board goes on the new board (decision 4): the pad its wire moved to, else the
 * pin of the same name when no wire used it, else nowhere.
 * @param value - the saved value (the old board's pin id, as text)
 * @param from - the old board's manifest
 * @param to - the new board's manifest
 * @param pads - old pad name -> new pad name, for the pads whose wires moved (`fitBoardWires`)
 * @param wired - the old board's pad names that had a wire
 * @returns `{value}` on the new board, or `{value: <old pin name>, moved: false}`, which the pin plan reports
 */
export function movePinValue(
  value: string,
  from: BoardManifest,
  to: BoardManifest,
  pads: ReadonlyMap<string, string>,
  wired: ReadonlySet<string>,
): { value: string; moved: boolean } {
  const fromPins = from.pins ?? []
  const toPins = to.pins ?? []
  const index = fromPins.findIndex((pin, i) => pinValue(pin, i) === value)
  if (index < 0) return { value, moved: false }
  const name = fromPins[index].name
  const target = pads.get(name) ?? (wired.has(name) ? undefined : name)
  const at = target === undefined ? -1 : toPins.findIndex((pin) => pin.name === target)
  if (at < 0) return { value: name, moved: false }
  return { value: pinValue(toPins[at], at), moved: true }
}

/** A board the editor knows, as `markOtherBoards` reads it. */
export interface OtherBoard {
  id: string
  deviceId: string
  name: string
  blocks: BoardBlocks
}

/**
 * Every opcode of a board's blocks and hats.
 * @param deviceId - the board's device id, which prefixes its block opcodes
 * @param blocks - its resolved catalogue
 * @returns `<deviceId>_<category>_<opcode>` for each block, and each hat's opcode
 */
export function boardOpcodes(deviceId: string, blocks: BoardBlocks): string[] {
  const out = blocks.categories.flatMap((category) =>
    blocksOf(category).map((block) => `${deviceId}_${category.id}_${block.opcode}`),
  )
  return out.concat((blocks.hats ?? []).map((hat) => hat.opcode))
}

/**
 * The sentence a block of another board carries (decision 3).
 * @param board - the name of the board in use
 * @param other - the name of the board the block is from
 * @returns the English sentence; the language packs translate it
 */
export const otherBoardReason = (board: string, other: string): string =>
  `Not on the ${board}: this block is from the ${other}. Replace it or delete it.`

/**
 * A capability report that also knows the blocks of every other board, as cannot run (decision 3): their
 * badge is ✗, their tooltip says which board they are from, and the upload gate (`missingOpcodes`) counts them.
 * @param report - the report of the board in use
 * @param boardName - that board's name
 * @param others - the other boards the editor knows
 * @returns a report with those blocks added
 */
export function markOtherBoards<R extends { blocks: Record<string, unknown> }>(
  report: R,
  boardName: string,
  others: readonly OtherBoard[],
): R {
  const blocks: Record<string, unknown> = { ...report.blocks }
  for (const other of others) {
    const reason = { kind: 'board', text: otherBoardReason(boardName, other.name) }
    for (const opcode of boardOpcodes(other.deviceId, other.blocks)) {
      if (Object.hasOwn(blocks, opcode)) continue
      blocks[opcode] = {
        state: 'missing',
        reasons: [reason],
        requirements: [],
        calls: [],
        origin: { kind: 'board', id: other.id, name: other.name },
        checkedAt: 0,
      }
    }
  }
  return { ...report, blocks }
}
