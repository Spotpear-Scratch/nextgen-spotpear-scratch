/**
 * The kits bundled with this package: every `kits/<id>/kit.yaml` with its `icon.svg`, resolved at build time the
 * way the boards and parts are (bundled-files.ts). What a kit names is checked against the bundled catalogue by
 * `kitReferenceProblems`, not here, so a kit loads while a part or pack it names is still being written.
 */
import { folderOf } from './bundled-files'
import { assertKit, type BundledKit } from './kits'
import { parseYaml } from './wiring/parse'

const kitFiles = import.meta.glob<string>('../kits/*/kit.yaml', { eager: true, query: '?raw', import: 'default' })
const kitIconFiles = import.meta.glob<string>('../kits/*/icon.svg', { eager: true, query: '?raw', import: 'default' })

let cache: BundledKit[] | null = null

/**
 * The kits bundled with this package, one per `kits/*` folder, sorted by id. Validated once on first use.
 * @returns one entry per folder with its kit and icon text
 * @throws {Error} when a file is invalid, its id is not its folder's name or its icon is missing
 */
export function loadBundledKits(): BundledKit[] {
  if (cache) return cache
  const kits: BundledKit[] = []
  for (const [path, text] of Object.entries(kitFiles)) {
    const folder = folderOf(path)
    const what = `kits/${folder}/kit.yaml`
    const kit = assertKit(parseYaml(text, what), what)
    if (kit.id !== folder) throw new Error(`${what}: "id" must equal the folder name (got "${kit.id}")`)
    let icon: string | null = null
    if (kit.icon !== undefined) {
      if (kit.icon !== 'icon.svg') throw new Error(`${what}: bundled kits must point "icon" at "icon.svg"`)
      const iconPath = path.replace(/kit\.yaml$/, 'icon.svg')
      if (!Object.hasOwn(kitIconFiles, iconPath))
        throw new Error(`${what}: "icon" names icon.svg, which is not there`)
      icon = kitIconFiles[iconPath]
    }
    kits.push({ id: kit.id, kit, icon })
  }
  kits.sort((a, b) => a.id.localeCompare(b.id))
  cache = kits
  return kits
}

/**
 * One bundled kit by folder id.
 * @param id - the kit id (folder name)
 * @returns the folder's kit and icon text
 * @throws {Error} when no bundled kit has that id
 */
export function getBundledKit(id: string): BundledKit {
  const kit = loadBundledKits().find((k) => k.id === id)
  if (!kit) {
    throw new Error(
      `no bundled kit "${id}" (bundled: ${loadBundledKits()
        .map((k) => k.id)
        .join(', ')})`,
    )
  }
  return kit
}
