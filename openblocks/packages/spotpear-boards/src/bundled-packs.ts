import {
  packBlockFiles,
  packDriverFiles,
  packFiles,
  packFolders,
  packIconFiles,
  pick,
  pickNamed,
} from './bundled-files'
import { assertBlocks } from './resolve-blocks'
import type { BundledPack } from './types'
import { assertPack } from './validate-pack'

// Every `packs/<id>/` folder with a pack.json is bundled at build time, the way boards are (bundled.ts).

let cache: BundledPack[] | null = null

/**
 * The block packs bundled with this package, one per `packs/*` folder, sorted by id. Validated once on first use.
 * @returns one entry per folder with its pack.json, blocks, icon and driver text
 */
export function loadBundledPacks(): BundledPack[] {
  if (cache) return cache
  const packs: BundledPack[] = []
  for (const folder of packFolders()) {
    const pack = assertPack(pick(packFiles, folder, 'pack.json'))
    if (pack.id !== folder) {
      throw new Error(`packs/${folder}/pack.json: "id" must equal the folder name (got "${pack.id}")`)
    }
    if (pack.blocks !== 'blocks.json') {
      throw new Error(`packs/${folder}/pack.json: bundled packs must point "blocks" at "blocks.json"`)
    }
    if (pack.icon !== undefined && pack.icon !== 'icon.svg') {
      throw new Error(`packs/${folder}/pack.json: bundled packs must point "icon" at "icon.svg"`)
    }
    if (pack.driver !== undefined && !/^[a-z_][a-z0-9_]*\.py$/.test(pack.driver)) {
      throw new Error(`packs/${folder}/pack.json: bundled packs must point "driver" at a "<module>.py" in the folder`)
    }
    const blocks = assertBlocks(pick(packBlockFiles, folder, 'blocks.json'))
    const icon = pack.icon === undefined ? null : pick(packIconFiles, folder, 'icon.svg')
    const driver = pack.driver === undefined ? null : pickNamed(packDriverFiles, folder, pack.driver)
    packs.push({ id: pack.id, pack, blocks, icon, driver })
  }
  cache = packs
  return packs
}

/**
 * One bundled pack by folder id.
 * @param id - the pack id (folder name)
 * @returns the folder's pack.json, blocks, icon and driver text
 * @throws {Error} when no bundled pack has that id
 */
export function getBundledPack(id: string): BundledPack {
  const pack = loadBundledPacks().find((p) => p.id === id)
  if (!pack) {
    throw new Error(
      `no bundled pack "${id}" (bundled: ${loadBundledPacks()
        .map((p) => p.id)
        .join(', ')})`,
    )
  }
  return pack
}
