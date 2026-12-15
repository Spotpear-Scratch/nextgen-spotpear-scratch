import { boundedNumberType } from './argument-types'
import { withCapabilityFields } from './badges'
import { hasWords } from './l10n'
import type { BoardArgument, BoardBlock, BoardBlocks } from './types'

/** scratch-blocks `OUTPUT_SHAPE_ROUND`. */
const OUTPUT_SHAPE_ROUND = 2

/** A block definition for `ScratchBlocks.Blocks[type] = {init() { this.jsonInit(json) }}`. */
export interface ScratchBlockDefinition {
  type: string
  json: Record<string, unknown>
}

const XML_ESCAPES: Record<string, string> = { '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }
const xmlEscape = (text: string): string => text.replace(/[<>&'"]/g, (c) => XML_ESCAPES[c])

/**
 * Turns a hat's `text` (`when button [KEY_OPTION] pressed`) and arguments into a scratch-blocks JSON definition.
 * Hat arguments are dropdown fields with inline `options`. With `options.say` the hat's words and the menu items
 * that are words are said in the app's language.
 * @param hat - the hat block
 * @param options - badge / requirement glyphs, the language
 * @returns `{type, json}` for `Blocks[type] = {init() { this.jsonInit(json) }}`
 */
function hatDefinition(hat: BoardBlock, options: ScratchBlockDefinitionOptions): ScratchBlockDefinition {
  const args: Record<string, unknown>[] = []
  const say = options.say ?? ((text: string): string => text)
  const message0 = say(hat.text).replace(/\[(.+?)]/g, (_match, name: string) => {
    const arg: BoardArgument | undefined = hat.arguments?.[name]
    const itemOptions = (arg?.options ?? []).map((item) => [
      hasWords(item.text) ? say(item.text) : item.text,
      item.value,
    ])
    args.push({ type: 'field_dropdown', name, options: itemOptions })
    return `%${args.length}`
  })
  const json: Record<string, unknown> = {
    message0,
    extensions: ['colours_event', 'shape_hat'],
  }
  if (args.length) json.args0 = args
  // The capability badge leads every hat (docs section 5); the GUI swaps its image as reports arrive.
  if (options.badge !== false) withCapabilityFields(json, 'unknown', options.requirements ?? [])
  return { type: hat.opcode, json }
}

export interface ScratchBlockDefinitionOptions {
  /** Prepend the capability badge field to hats (default true). */
  badge?: boolean
  /** Requirement glyphs rendered next to the badge (a pack's `requires.features`). */
  requirements?: readonly string[]
  /** Says a hat's text and its menu items in the app's language (`makeTranslator`); English without it. */
  say?: (text: string) => string
}

function boundedNumberDefinition(shadowType: string, min: number, max: number): ScratchBlockDefinition {
  return {
    type: shadowType,
    json: {
      message0: '%1',
      args0: [{ type: 'field_number', name: 'NUM', value: '0', min, max, precision: 1 }],
      output: 'Number',
      outputShape: OUTPUT_SHAPE_ROUND,
      extensions: ['colours_textfield'],
    },
  }
}

/** The 16x16 matrix shadow, on the parameterised `field_matrix_nxn` field the GUI registers. */
export const MATRIX16X16_DEFINITION: ScratchBlockDefinition = Object.freeze({
  type: 'matrix16x16',
  json: {
    message0: '%1',
    args0: [{ type: 'field_matrix_nxn', name: 'MATRIX', width: 16, height: 16 }],
    outputShape: OUTPUT_SHAPE_ROUND,
    output: 'Number',
    extensions: ['colours_pen'],
  },
})

/**
 * The scratch-blocks definitions a board needs beyond what the VM's category metadata already produces: its hat
 * blocks, the bounded number shadows its arguments use and the `matrix16x16` shadow when a block takes one.
 * @param blocks - the board's block catalogue
 * @param options - badge / requirement glyphs on the hats
 * @returns definitions in a stable order: hats, shadows
 */
export function toScratchBlockDefinitions(
  blocks: BoardBlocks,
  options: ScratchBlockDefinitionOptions = {},
): ScratchBlockDefinition[] {
  const definitions: ScratchBlockDefinition[] = (blocks.hats ?? []).map((hat) => hatDefinition(hat, options))
  const shadows = new Map<string, ScratchBlockDefinition>()
  for (const category of blocks.categories) {
    for (const block of category.blocks) {
      if (block === '---') continue
      for (const arg of Object.values(block.arguments ?? {})) {
        if (arg.type === 'number' && arg.min !== undefined && arg.max !== undefined) {
          const bounded = boundedNumberType(arg.min, arg.max)
          if (bounded && !shadows.has(bounded.shadowType)) {
            shadows.set(bounded.shadowType, boundedNumberDefinition(bounded.shadowType, bounded.min, bounded.max))
          }
        } else if (arg.type === 'matrix16x16' && !shadows.has('matrix16x16')) {
          shadows.set('matrix16x16', MATRIX16X16_DEFINITION)
        }
      }
    }
  }
  return definitions.concat([...shadows.values()])
}

/**
 * Toolbox XML of the board's hat blocks, for the Events category of the upload-mode toolbox.
 * @param blocks - the board's block catalogue
 * @returns `<block type="..."/>` per hat, newline-separated
 */
export function toHatToolboxXml(blocks: BoardBlocks): string {
  return (blocks.hats ?? []).map((hat) => `<block type="${xmlEscape(hat.opcode)}"/>`).join('\n')
}
