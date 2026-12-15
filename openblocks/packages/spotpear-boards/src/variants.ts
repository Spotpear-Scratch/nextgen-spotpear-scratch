/**
 * Board variants: versions of one board that share its entry in the library, its blocks and its saved projects,
 * and differ in what their pins do and in what they have (the micro:bit V1 and V2). A manifest lists them under
 * `variants`; `withVariant` lays one over the manifest as written, and `withVariantApi` takes out of the board's
 * API what the variant lacks, so the blocks that need it carry the ✗ badge.
 */
import type { BoardApi, BoardManifest, BoardVariant } from './types'

/**
 * The variants of a board.
 * @param manifest - the board's manifest as written
 * @returns the variants in the order written, empty for a board with one version
 */
export const boardVariants = (manifest: BoardManifest): BoardVariant[] => manifest.variants ?? []

/**
 * One variant of a board.
 * @param manifest - the board's manifest as written
 * @param id - the variant's id; null or an id the board does not have means the first variant
 * @returns the variant, or null for a board without variants
 */
export function boardVariant(manifest: BoardManifest, id: string | null | undefined): BoardVariant | null {
  const variants = boardVariants(manifest)
  return variants.find((variant) => variant.id === id) ?? variants.at(0) ?? null
}

/**
 * The variant a board's banner names.
 * @param manifest - the board's manifest as written
 * @param machine - what `os.uname().machine` said
 * @returns the id of the variant whose `bannerPrefix` starts the banner (the longest when several do), or null
 */
export function variantOfBanner(manifest: BoardManifest, machine: string): string | null {
  let found: BoardVariant | null = null
  for (const variant of boardVariants(manifest)) {
    const prefix = variant.bannerPrefix
    if (prefix === undefined || prefix === '' || !machine.startsWith(prefix)) continue
    if (found === null || prefix.length > (found.bannerPrefix ?? '').length) found = variant
  }
  return found?.id ?? null
}

/**
 * The manifest of one variant: the manifest as written with the variant's `mcu`, its extra features and its pins
 * laid over it. Give it the manifest as written, not the result of an earlier call.
 * @param manifest - the board's manifest as written
 * @param id - the variant's id (see `boardVariant` for an id the board does not have)
 * @returns the variant's manifest; the manifest itself for a board without variants
 */
export function withVariant(manifest: BoardManifest, id: string | null | undefined): BoardManifest {
  const variant = boardVariant(manifest, id)
  if (!variant) return manifest
  const out: BoardManifest = { ...manifest }
  if (variant.mcu !== undefined) out.mcu = variant.mcu
  if (variant.features) out.features = [...new Set([...(manifest.features ?? []), ...variant.features])]
  if (variant.pins && manifest.pins) {
    const changed = new Map(variant.pins.map((pin) => [pin.name, pin]))
    out.pins = manifest.pins.map((pin) => ({ ...pin, ...changed.get(pin.name) }))
  }
  return out
}

/**
 * A board's API as one variant has it.
 * @param api - what `api.json` describes: the board with everything any variant has (null without the file)
 * @param manifest - the board's manifest as written
 * @param id - the variant's id (see `boardVariant` for an id the board does not have)
 * @returns the API without the modules and functions the variant's `without` names
 */
export function withVariantApi(
  api: BoardApi | null,
  manifest: BoardManifest,
  id: string | null | undefined,
): BoardApi | null {
  const without = boardVariant(manifest, id)?.without ?? []
  if (!api || without.length === 0) return api
  const modules = { ...api.modules }
  for (const name of without) {
    const dot = name.indexOf('.')
    const module = dot < 0 ? name : name.slice(0, dot)
    if (!Object.hasOwn(modules, module)) continue
    if (dot < 0) {
      delete modules[module]
      continue
    }
    const functions = { ...modules[module].functions }
    delete functions[name.slice(dot + 1)]
    modules[module] = { ...modules[module], functions }
  }
  return { ...api, modules }
}
