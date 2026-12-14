/**
 * SpotPear's texts in another language (docs/design-wiring.md decision 37). A language pack gives, by the
 * English text, the texts that are said as they are (`texts`: a block's words, a menu item, a category) and the
 * sentences that carry values (`sentences`: `{pin} is not wired to a pin of the board`). The code that makes a
 * text goes on writing English; `makeTranslator` turns it into the pack's language where it is shown.
 */
import type { DeviceCategoryInfo } from './device-info'
import type { BoardBlocks } from './types'

/** What a language pack holds for texts that are not messages of the interface. */
export interface TextPack {
  /** English text -> the text in the pack's language. */
  texts?: Record<string, string>
  /** English sentence with `{placeholders}` -> the sentence in the pack's language, with the same ones. */
  sentences?: Record<string, string>
}

interface Pattern {
  match: RegExp
  names: string[]
  translation: string
  /** How much of the sentence is fixed text: the most specific pattern is tried first. */
  weight: number
}

const PLACEHOLDER = /\{([a-zA-Z][a-zA-Z0-9.]*)\}/g

/**
 * A sentence with placeholders as an expression that finds their values in a finished text.
 * @param sentence - the English sentence
 * @param translation - the same sentence in the pack's language
 * @returns the expression, the names of its values in order, and the translation to fill
 */
const patternOf = (sentence: string, translation: string): Pattern => {
  const names: string[] = []
  let source = ''
  let last = 0
  for (const found of sentence.matchAll(PLACEHOLDER)) {
    source += sentence.slice(last, found.index).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // A value named twice is the same text both times.
    source += names.includes(found[1]) ? `\\${names.indexOf(found[1]) + 1}` : '([\\s\\S]+?)'
    if (!names.includes(found[1])) names.push(found[1])
    last = found.index + found[0].length
  }
  source += sentence.slice(last).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const weight = sentence.replace(PLACEHOLDER, '').length
  return { match: new RegExp(`^${source}$`), names, translation, weight }
}

/**
 * Whether a text has words to translate: a pin name (`IO6`), a number or an engine (`I2C #1`) has none.
 * @param text - a text of a block, a menu or a category
 * @returns true when it has a word in lower case
 */
export const hasWords = (text: string): boolean => /\p{Ll}{2}/u.test(text)

/**
 * The function that says a text in a pack's language. A text the pack has (`texts`) is exchanged; a text made
 * from one of its sentences is said with that sentence, each value translated in its turn (a value may be a
 * text of the pack, or a sentence itself); anything else is returned as it is.
 * @param pack - the language pack, or null for English
 * @returns text -> text
 */
export function makeTranslator(pack: TextPack | null | undefined): (text: string) => string {
  const texts = pack?.texts ?? {}
  const patterns = Object.entries(pack?.sentences ?? {})
    .map(([sentence, translation]) => patternOf(sentence, translation))
    .sort((a, b) => b.weight - a.weight)
  if (!Object.keys(texts).length && !patterns.length) return (text) => text
  const known = new Map<string, string>()
  const translate = (text: string, depth = 0): string => {
    if (typeof text !== 'string' || text === '') return text
    const before = known.get(text)
    if (before !== undefined) return before
    let out = text
    if (Object.hasOwn(texts, text)) out = texts[text]
    else if (depth < 3) {
      for (const pattern of patterns) {
        const found = pattern.match.exec(text)
        if (!found) continue
        const values = new Map(pattern.names.map((name, k) => [name, translate(found[k + 1], depth + 1)]))
        out = pattern.translation.replace(PLACEHOLDER, (whole, name: string) => values.get(name) ?? whole)
        break
      }
    }
    if (known.size < 5000) known.set(text, out)
    return out
  }
  return (text) => translate(text)
}

type Categories = Pick<DeviceCategoryInfo, 'name' | 'blocks' | 'menus'>[]

/**
 * Goes through the texts of a device's block categories that a language pack covers: the category names, the
 * words of the blocks and the items of the menus that are written out and have words.
 * @param info - the categories (`toDeviceInfo`)
 * @param visit - called with each text and the function that puts another text in its place
 */
const eachText = (info: Categories, visit: (text: string, put: (text: string) => void) => void): void => {
  for (const category of info) {
    visit(category.name, (text) => (category.name = text))
    for (const block of category.blocks) {
      if (typeof block === 'object' && typeof block.text === 'string')
        visit(block.text, (text) => (block.text = text))
    }
    for (const menu of Object.values(category.menus)) {
      // A menu filled when it opens holds the name of the function that fills it.
      if (!Array.isArray(menu.items)) continue
      for (const item of menu.items) {
        if (typeof item === 'object' && typeof item.text === 'string' && hasWords(item.text)) {
          visit(item.text, (text) => (item.text = text))
        }
      }
    }
  }
}

/**
 * Says the texts of a device's block categories in another language, in place: the category names, the words of
 * the blocks (their `[ARGUMENTS]` stay) and the items of the menus that are written out. Menus filled when
 * they open are translated where they are filled.
 * @param info - the categories (`toDeviceInfo`)
 * @param translate - text -> text (`makeTranslator`)
 * @returns the same categories
 */
export function translateDeviceInfo<T extends Categories[number]>(
  info: T[],
  translate: (text: string) => string,
): T[] {
  eachText(info, (text, put) => put(translate(text)))
  return info
}

/**
 * Every text of a device's block categories that a language pack has to cover.
 * @param info - the categories (`toDeviceInfo`); they are not changed
 * @returns the texts, each once
 */
export function deviceInfoTexts(info: Categories): string[] {
  const out = new Set<string>()
  eachText(info, (text) => {
    if (hasWords(text)) out.add(text)
  })
  return [...out]
}

/**
 * Every text of a catalogue's hat blocks that a language pack has to cover: their words and the menu items that
 * are words (`toScratchBlockDefinitions` says them with its `say` option).
 * @param blocks - a board's or a pack's block catalogue
 * @returns the texts, each once
 */
export function hatTexts(blocks: BoardBlocks): string[] {
  const out = new Set<string>()
  for (const hat of blocks.hats ?? []) {
    out.add(hat.text)
    for (const argument of Object.values(hat.arguments ?? {})) {
      for (const item of argument.options ?? []) if (hasWords(item.text)) out.add(item.text)
    }
  }
  return [...out]
}

/**
 * Whether a translated block text can stand for the English one: the same `[ARGUMENTS]`, each as often.
 * @param english - the English text
 * @param translated - the translation
 * @returns true when no argument was lost, added or renamed
 */
export function sameArguments(english: string, translated: string): boolean {
  const names = (text: string): string => (text.match(/\[[A-Za-z0-9_]+\]/g) ?? []).sort().join()
  return names(english) === names(translated)
}
