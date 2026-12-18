/**
 * Board settings (`manifest.settings`): choices a project makes for its board that the editor stores on the board
 * at every upload, such as the micro:bit's Bluetooth security. A project saves the values that are not the
 * default, each with where it came from: the person (`user`) or an extension that needs it (`extension:<pack id>`,
 * from the pack's `targets[board].settings`). The person's choice wins; extensions that disagree get the option
 * listed last (the strictest), and the editor says so.
 */
import type { BoardManifest, BoardSetting, BoardSettingOption, BoardSettingRaw } from './types'

/** The source of a value the person chose. */
export const USER_SOURCE = 'user'
/** A value an extension asked for has the source `extension:<pack id>`. */
export const EXTENSION_SOURCE_PREFIX = 'extension:'

/** A value a project saves: the option and where it came from. */
export interface StoredSetting {
  value: string
  source: string
}

/** What one extension asks of the board's settings: setting id -> option value. */
export interface SettingRequest {
  /** `extension:<pack id>` */
  source: string
  values: Record<string, string>
}

/** A setting with the value in force. */
export interface ResolvedSetting {
  id: string
  setting: BoardSetting
  value: string
  /** `default`, `user` or `extension:<pack id>` */
  source: string
  isDefault: boolean
  /** What the extensions ask for, valid options only. */
  requests: { source: string; value: string }[]
}

/**
 * Something the editor says about a setting: extensions that disagree (`conflict`, `value` is the one used), the
 * person's choice over an extension's (`overridden`, `value` is what the extensions asked), a saved or asked value
 * that is none of the options (`unknown-value`).
 */
export interface SettingNotice {
  kind: 'conflict' | 'overridden' | 'unknown-value'
  setting: string
  sources: string[]
  value: string
  values?: string[]
}

/** What an upload runs on the board for one setting. */
export interface SettingToApply {
  id: string
  label: string
  value: string
  python: string
  /** The firmware module the statements import, or null. */
  module: string | null
  /** The option is the default: a board without the module behaves that way already. */
  isDefault: boolean
}

const optionOf = (setting: BoardSetting, value: unknown): BoardSettingOption | undefined =>
  setting.options.find((option) => option.value === value)

/**
 * The firmware modules a board's settings need, each once: the connect probe looks for them.
 * @param manifest - the board's manifest
 * @returns the module names
 */
export function settingModules(manifest: Pick<BoardManifest, 'settings'>): string[] {
  return [...new Set((manifest.settings ?? []).flatMap((s) => (s.requires ? [s.requires.module] : [])))]
}

/**
 * The texts of a board's settings that the language packs translate: labels and descriptions.
 * @param manifest - the board's manifest
 * @returns the texts, in order
 */
export function settingTexts(manifest: Pick<BoardManifest, 'settings'>): string[] {
  return (manifest.settings ?? []).flatMap((setting) => [
    setting.label,
    ...(setting.description ? [setting.description] : []),
    ...setting.options.flatMap((option) => [option.label, ...(option.description ? [option.description] : [])]),
  ])
}

/**
 * The value in force for each of a board's settings.
 * @param settings - the board's settings (`manifest.settings`)
 * @param stored - what the project saved: setting id -> value and source
 * @param requests - what the extensions loaded for the board ask for, one entry per extension (with `values` `{}`
 *   when it asks for nothing): a saved `extension:` value stands in for an extension that is not among them
 * @returns each setting with its value and source, and what the editor should say about them
 */
export function resolveBoardSettings(
  settings: readonly BoardSetting[],
  stored: Readonly<Record<string, StoredSetting>>,
  requests: readonly SettingRequest[],
): { settings: ResolvedSetting[]; notices: SettingNotice[] } {
  const notices: SettingNotice[] = []
  const loaded = new Set(requests.map((request) => request.source))
  const resolved = settings.map((setting): ResolvedSetting => {
    const id = setting.id
    const asked: { source: string; value: string }[] = []
    const ask = (source: string, value: string) => {
      if (optionOf(setting, value)) asked.push({ source, value })
      else notices.push({ kind: 'unknown-value', setting: id, sources: [source], value })
    }
    for (const request of requests) {
      if (Object.hasOwn(request.values, id)) ask(request.source, request.values[id])
    }
    const saved = Object.hasOwn(stored, id) ? stored[id] : undefined
    if (saved && saved.source.startsWith(EXTENSION_SOURCE_PREFIX) && !loaded.has(saved.source)) {
      ask(saved.source, saved.value)
    }
    const done = (value: string, source: string): ResolvedSetting => ({
      id,
      setting,
      value,
      source,
      isDefault: value === setting.default,
      requests: asked,
    })

    if (saved?.source === USER_SOURCE) {
      if (optionOf(setting, saved.value)) {
        const others = asked.filter((request) => request.value !== saved.value)
        if (others.length) {
          notices.push({
            kind: 'overridden',
            setting: id,
            sources: others.map((request) => request.source),
            value: others[0].value,
          })
        }
        return done(saved.value, USER_SOURCE)
      }
      notices.push({ kind: 'unknown-value', setting: id, sources: [USER_SOURCE], value: saved.value })
    }
    if (!asked.length) return done(setting.default, 'default')
    const rank = (value: string) => setting.options.findIndex((option) => option.value === value)
    const winner = asked.reduce((best, request) => (rank(request.value) > rank(best.value) ? request : best))
    const values = [...new Set(asked.map((request) => request.value))]
    if (values.length > 1) {
      notices.push({
        kind: 'conflict',
        setting: id,
        sources: asked.map((request) => request.source),
        values: asked.map((request) => request.value),
        value: winner.value,
      })
    }
    return done(winner.value, winner.source)
  })
  return { settings: resolved, notices }
}

/**
 * What a project saves of its settings: the values that are not the default, each with its source, and the default
 * the person chose over an extension's request (without it, the extension's value would be in force again).
 * @param resolved - the settings in force (`resolveBoardSettings`)
 * @returns setting id -> value and source
 */
export function settingsToStore(resolved: readonly ResolvedSetting[]): Record<string, StoredSetting> {
  const out: Record<string, StoredSetting> = {}
  for (const setting of resolved) {
    if (setting.source === 'default') continue
    if (setting.isDefault && !(setting.source === USER_SOURCE && setting.requests.length)) continue
    out[setting.id] = { value: setting.value, source: setting.source }
  }
  return out
}

/**
 * What an upload runs on the board: every setting, the default too, since the board keeps the last value stored.
 * @param resolved - the settings in force (`resolveBoardSettings`)
 * @returns one entry per setting
 */
export function settingsToApply(resolved: readonly ResolvedSetting[]): SettingToApply[] {
  return resolved.flatMap((entry) => {
    const option = optionOf(entry.setting, entry.value)
    if (!option) return []
    return [
      {
        id: entry.id,
        label: entry.setting.label,
        value: entry.value,
        python: option.python,
        module: entry.setting.requires?.module ?? null,
        isDefault: entry.isDefault,
      },
    ]
  })
}

const MAKECODE = 'MakeCode'

/**
 * A value of `yotta.config` by its dotted name (`microbit-dal.bluetooth.open`).
 * @param config - pxt.json's `yotta.config`
 * @param name - the dotted name
 * @returns `{found, value}`
 */
const configValue = (config: unknown, name: string): { found: boolean; value: unknown } => {
  let at: unknown = config
  for (const key of name.split('.')) {
    if (!at || typeof at !== 'object' || Array.isArray(at) || !Object.hasOwn(at, key)) {
      return { found: false, value: undefined }
    }
    at = (at as Record<string, unknown>)[key]
  }
  return { found: true, value: at }
}

/**
 * Whether a value of `yotta.config` is an option's: `1` and `"1"` are the same; null is only null.
 * @param a - the option's value
 * @param b - the extension's value
 * @returns true when they are the same
 */
const sameValue = (a: BoardSettingRaw['value'], b: unknown): boolean => {
  if (a === null || b === null) return a === b
  return (typeof b === 'string' || typeof b === 'number' || typeof b === 'boolean') && String(a) === String(b)
}

const said = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value))

/**
 * The board settings a MakeCode extension's `pxt.json` asks for through `yotta.config`, read by the names the
 * options give for MakeCode (`raw` with `system: "MakeCode"`). An option fits when every name the extension sets
 * has the option's value; the names it leaves out are free. When several options fit, the default is used if it is
 * one of them (MakeCode fills what an extension leaves out with its defaults); otherwise, or when none fits, the
 * combination is reported and nothing is asked.
 * @param settings - the board's settings
 * @param config - pxt.json's `yotta.config`, or undefined
 * @returns setting id -> option value, and the warnings for the import report
 */
export function makeCodeSettingValues(
  settings: readonly BoardSetting[],
  config: unknown,
): { values: Record<string, string>; warnings: string[] } {
  const values: Record<string, string> = {}
  const warnings: string[] = []
  for (const setting of settings) {
    const names = [
      ...new Set(
        setting.options.flatMap((option) =>
          (option.raw ?? []).filter((r) => r.system === MAKECODE).map((r) => r.name),
        ),
      ),
    ]
    const set = names.flatMap((name) => {
      const found = configValue(config, name)
      return found.found ? [{ name, value: found.value }] : []
    })
    if (!set.length) continue
    const fits = setting.options.filter((option) =>
      set.every(({ name, value }) => {
        const raw = (option.raw ?? []).find((r) => r.system === MAKECODE && r.name === name)
        return raw !== undefined && sameValue(raw.value, value)
      }),
    )
    const chosen = fits.length === 1 ? fits[0] : (fits.find((option) => option.value === setting.default) ?? null)
    if (chosen) {
      values[setting.id] = chosen.value
      continue
    }
    warnings.push(
      `yotta.config sets ${set.map(({ name, value }) => `${name} = ${said(value)}`).join(', ')}, which is none ` +
        `of the ${setting.label} choices (${setting.options.map((option) => option.label).join(', ')}): not used`,
    )
  }
  return { values, warnings }
}
