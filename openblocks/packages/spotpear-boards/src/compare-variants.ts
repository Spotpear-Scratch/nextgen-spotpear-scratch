/**
 * What differs between the versions of a board or a part, for what a kit uses of it (docs/design-kits.md
 * decision 2). Every screen that talks about versions (the version question, the ⓘ beside the switch, a kit's
 * note) is fed by `compareVariants`, so a new version or a new kit adds rows without screen work.
 *
 * The texts are English. A text with a value is made from one of `COMPARE_SENTENCES`, so a language pack
 * translates it as a sentence (`makeTranslator`); a pin's use (`LED Col 7`) and its remedy are the manifest's
 * own texts, and the kit's notes are given already in the person's language.
 */
import type { BoardManifest, VariantFacts, VariantLack } from './types'
import { VARIANT_FACTS } from './types'
import { boardVariants, withVariant } from './variants'
import { BOARD_USE_TAG, withPartVariant } from './wiring/catalogue'
import type { PartDefinition } from './wiring/types'

/** How one version stands on one row: fine, usable with care, lacking something the kit needs, or just a fact. */
export type CompareStatus = 'ok' | 'warn' | 'missing' | 'info'

export interface CompareCell {
  status: CompareStatus
  /** English; see `COMPARE_SENTENCES`. */
  text: string
}

export interface CompareRow {
  /** `pin`: a pin the kit uses; `feature`: something a version is without; `fact`: memory; `note`: the kit's. */
  kind: 'pin' | 'feature' | 'fact' | 'note'
  /** The pin (`P9`), the module or function (`microphone`), the fact (`ram`) or `note`. */
  id: string
  /** English: what the row is about (`P9: IR receiver`, `RAM`). */
  label: string
  /** By version id, one per compared version. */
  cells: Record<string, CompareCell>
  /** A pin row: how to free the pin on a version that uses it (the manifest's `remedy`). */
  remedy?: string
}

/** A pin the kit uses, and what for. */
export interface KitPinUse {
  /** The pin of the compared board or part (`P9`). */
  pin: string
  /** What the kit does with it (`IR receiver`), English. */
  what: string
}

/** What a kit uses of a board or part: what the versions are compared on. */
export interface KitUses {
  pins?: KitPinUse[]
  /** The modules and functions the kit's blocks and drivers call (`microphone`, `microbit.set_volume`). */
  calls?: string[]
  /** A note per version id, in the language it is shown in. */
  notes?: Record<string, string>
}

export interface CompareOptions {
  /** The versions to compare, in this order (the kit's allowed ones); every version when absent. */
  variants?: string[]
}

export interface VariantComparison {
  /** The compared versions, in order. */
  variants: { id: string; name: string }[]
  /** Only the rows where the versions differ. */
  rows: CompareRow[]
  /** The used pins no compared version uses itself: what is the same on all of them. */
  same: KitPinUse[]
}

/** Every fixed text and sentence the comparison is made of, for the language packs. */
export const COMPARE_SENTENCES = [
  '{pin}: {what}',
  'Free',
  'Yes',
  'Not on this version',
  'Missing: the kit uses it',
  'RAM',
  'Flash',
  'Not stated',
  '{size} bytes',
  '{size} KB',
  '{size} MB',
  'Note',
] as const

const FACT_LABELS: Record<keyof VariantFacts, string> = { ram: 'RAM', flash: 'Flash' }

/**
 * A size in bytes as a person reads it.
 * @param bytes - the size
 * @returns `128 KB`, `2 MB` or `300 bytes`
 */
export function formatBytes(bytes: number): string {
  if (bytes >= 1 << 20 && bytes % (1 << 20) === 0) return `${bytes / (1 << 20)} MB`
  if (bytes >= 1 << 10) return `${Math.round((bytes / (1 << 10)) * 10) / 10} KB`
  return `${bytes} bytes`
}

/** One compared version: what the rows read of it. */
interface Version {
  id: string
  name: string
  facts: VariantFacts
  without: string[]
  lacks: VariantLack[]
  /** What the version itself does with a pin, and how to free it; null when the pin is free. */
  use: (pin: string) => { text: string; remedy?: string } | null
}

const isManifest = (subject: BoardManifest | PartDefinition): subject is BoardManifest => 'manifestVersion' in subject

function versionsOf(subject: BoardManifest | PartDefinition): Version[] {
  if (isManifest(subject)) {
    return boardVariants(subject).map((variant) => {
      const pins = withVariant(subject, variant.id).pins ?? []
      return {
        id: variant.id,
        name: variant.name,
        facts: variant.facts ?? {},
        without: variant.without ?? [],
        lacks: variant.lacks ?? [],
        use: (name) => {
          const pin = pins.find((p) => p.name === name)
          if (!pin?.usedByBoard) return null
          return { text: pin.function ?? name, ...(pin.remedy !== undefined && { remedy: pin.remedy }) }
        },
      }
    })
  }
  return Object.entries(subject.variants ?? {}).map(([id, variant]) => {
    const { pins } = withPartVariant(subject, id)
    return {
      id,
      name: variant.name ?? id,
      facts: variant.facts ?? {},
      without: variant.without ?? [],
      lacks: [],
      use: (pinId) => {
        const pin = Object.hasOwn(pins, pinId) ? pins[pinId] : null
        if (!pin?.tags?.includes(BOARD_USE_TAG)) return null
        return { text: pin.note ?? pin.label }
      },
    }
  })
}

/**
 * Whether the kit calls what a version is without.
 * @param name - a `without` entry: a module or `module.function`
 * @param called - what the kit calls
 * @returns true when a call is that name, or a function of that module
 */
const isCalled = (name: string, called: readonly string[]): boolean =>
  called.some((call) => call === name || call.startsWith(`${name}.`))

const differ = (cells: Record<string, CompareCell>): boolean => {
  const all = Object.values(cells).map((cell) => `${cell.status}\n${cell.text}`)
  return new Set(all).size > 1
}

/**
 * The rows on which the versions of a board or part differ, for what a kit uses of it.
 * @param subject - a board's manifest as written (with `variants`) or a part with `variants`
 * @param uses - the pins the kit uses, what it calls and its notes per version
 * @param options - which versions to compare
 * @returns the versions and the rows that differ between them: pins, then features, facts and the note
 */
export function compareVariants(
  subject: BoardManifest | PartDefinition,
  uses: KitUses,
  options: CompareOptions = {},
): VariantComparison {
  const all = versionsOf(subject)
  const versions = options.variants
    ? options.variants.flatMap((id) => all.filter((version) => version.id === id))
    : all
  const rows: CompareRow[] = []
  const same: KitPinUse[] = []
  const cellsOf = (cell: (version: Version) => CompareCell): Record<string, CompareCell> =>
    Object.fromEntries(versions.map((version) => [version.id, cell(version)]))

  for (const used of uses.pins ?? []) {
    let remedy: string | undefined
    const cells = cellsOf((version) => {
      const use = version.use(used.pin)
      if (!use) return { status: 'ok', text: 'Free' }
      remedy ??= use.remedy
      return { status: 'warn', text: use.text }
    })
    if (Object.values(cells).every((cell) => cell.status === 'ok')) same.push(used)
    if (!differ(cells)) continue
    rows.push({
      kind: 'pin',
      id: used.pin,
      label: `${used.pin}: ${used.what}`,
      cells,
      ...(remedy !== undefined && { remedy }),
    })
  }

  const called = uses.calls ?? []
  // What a version is without, by the groups its `lacks` names in words; an entry in no group by its API name.
  const groups = new Map<string, string[]>()
  for (const version of versions) {
    for (const lack of version.lacks)
      groups.set(lack.label, [...new Set([...(groups.get(lack.label) ?? []), ...lack.without])])
  }
  const grouped = new Set([...groups.values()].flat())
  for (const name of new Set(versions.flatMap((version) => version.without))) {
    if (!grouped.has(name)) groups.set(name, [name])
  }
  for (const [label, names] of groups) {
    const cells = cellsOf((version): CompareCell => {
      const lacking = names.filter((name) => version.without.includes(name))
      if (!lacking.length) return { status: 'ok', text: 'Yes' }
      return lacking.some((name) => isCalled(name, called))
        ? { status: 'missing', text: 'Missing: the kit uses it' }
        : { status: 'info', text: 'Not on this version' }
    })
    if (differ(cells)) rows.push({ kind: 'feature', id: names.join(' '), label, cells })
  }

  for (const fact of VARIANT_FACTS) {
    const cells = cellsOf((version): CompareCell => {
      const value = version.facts[fact]
      return { status: 'info', text: value === undefined ? 'Not stated' : formatBytes(value) }
    })
    if (differ(cells)) rows.push({ kind: 'fact', id: fact, label: FACT_LABELS[fact], cells })
  }

  const notes = uses.notes ?? {}
  if (versions.some((version) => Object.hasOwn(notes, version.id))) {
    const cells = cellsOf((version): CompareCell => {
      const note = Object.hasOwn(notes, version.id) ? notes[version.id] : undefined
      return { status: 'info', text: note ?? '' }
    })
    if (differ(cells)) rows.push({ kind: 'note', id: 'note', label: 'Note', cells })
  }

  return { variants: versions.map(({ id, name }) => ({ id, name })), rows, same }
}
