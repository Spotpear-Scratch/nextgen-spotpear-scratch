import { assertBoardApi } from './api-audit'
import {
  apiFiles,
  blockFiles,
  boardFolders,
  connectionIconFiles,
  iconFiles,
  manifestFiles,
  pick,
  pickOptional,
  upgradeFiles,
} from './bundled-files'
import { assertBlocks } from './resolve-blocks'
import type { BoardApi, BundledBoard } from './types'
import { assertUpgrades, type UpgradeFile } from './upgrades'
import { assertManifest } from './validate-manifest'

// Every `boards/<id>/` folder with a manifest is picked up at build time: adding a folder with a manifest, a
// blocks.json and an icon.svg is all it takes for the board to be bundled (Vite resolves the globs of
// bundled-files.ts when the package is built or tested). A folder with only a blocks.json is a shared block set
// (see block-sets.ts).

let cache: BundledBoard[] | null = null

/**
 * The boards bundled with this package, one per `boards/*` folder, sorted by id. Their manifest and blocks are
 * validated once on first use (a broken bundled board is a build error, not a runtime surprise).
 * @returns one entry per folder with its manifest, blocks and icon text
 */
export function loadBundledBoards(): BundledBoard[] {
  if (cache) return cache
  const boards: BundledBoard[] = []
  for (const folder of boardFolders()) {
    const manifest = assertManifest(pick(manifestFiles, folder, 'manifest.json'))
    if (manifest.id !== folder) {
      throw new Error(`boards/${folder}/manifest.json: "id" must equal the folder name (got "${manifest.id}")`)
    }
    if (manifest.blocks !== 'blocks.json') {
      throw new Error(`boards/${folder}/manifest.json: bundled boards must point "blocks" at "blocks.json"`)
    }
    if (manifest.icon !== 'icon.svg') {
      throw new Error(`boards/${folder}/manifest.json: bundled boards must point "icon" at "icon.svg"`)
    }
    const blocks = assertBlocks(pick(blockFiles, folder, 'blocks.json'))
    const icon = pick(iconFiles, folder, 'icon.svg')
    let connectionIcon: string | null = null
    if (manifest.connectionIcon !== undefined) {
      if (manifest.connectionIcon !== 'connection.svg') {
        throw new Error(
          `boards/${folder}/manifest.json: bundled boards must point "connectionIcon" at "connection.svg"`,
        )
      }
      connectionIcon = pick(connectionIconFiles, folder, 'connection.svg')
    }
    const apiJson = pickOptional(apiFiles, folder)
    const api: BoardApi | null = apiJson === null ? null : assertBoardApi(apiJson, `boards/${folder}/api.json`)
    let upgrades: UpgradeFile | null = null
    if (manifest.upgrades !== undefined) {
      if (manifest.upgrades !== 'upgrades.json') {
        throw new Error(`boards/${folder}/manifest.json: bundled boards must point "upgrades" at "upgrades.json"`)
      }
      upgrades = assertUpgrades(
        pick(upgradeFiles, folder, 'upgrades.json'),
        manifest.blocksVersion ?? 1,
        `boards/${folder}/upgrades.json`,
      )
    } else if ((manifest.blocksVersion ?? 1) !== 1) {
      throw new Error(`boards/${folder}/manifest.json: blocksVersion ${manifest.blocksVersion} needs "upgrades"`)
    }
    boards.push({ id: manifest.id, manifest, blocks, icon, connectionIcon, api, upgrades })
  }
  cache = boards
  return boards
}

/**
 * One bundled board by folder id.
 * @param id - the board id (folder name), e.g. `spotpear-c3-minitv-144`
 * @returns the folder's manifest, blocks and icon text
 * @throws {Error} when no bundled board has that id
 */
export function getBundledBoard(id: string): BundledBoard {
  const board = loadBundledBoards().find((b) => b.id === id)
  if (!board)
    throw new Error(
      `no bundled board "${id}" (bundled: ${loadBundledBoards()
        .map((b) => b.id)
        .join(', ')})`,
    )
  return board
}

/**
 * A `data:` URL for an SVG icon's text, usable as an `<img src>`.
 * @param svg - the SVG document
 * @returns a `data:image/svg+xml` URL with the document percent-encoded
 */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
