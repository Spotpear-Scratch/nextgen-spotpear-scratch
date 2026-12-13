import type { BoardManifest, FirmwareImage } from './types'

const ABSOLUTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i

/**
 * Resolves `url` against `baseUrl`. Absolute URLs (and `data:` URIs) are returned unchanged. A base that is
 * itself relative (a path under the editor's origin such as `static/boards/x/`) is joined textually so the
 * result stays relative to the page; an absolute base uses the URL resolution rules.
 * @param url - the location to resolve
 * @param baseUrl - the manifest's location (or its folder, ending with `/`)
 * @returns the resolved location
 */
export function resolveUrl(url: string, baseUrl: string | null | undefined): string {
  if (!baseUrl || ABSOLUTE.test(url)) return url
  if (url.startsWith('/')) return url
  if (ABSOLUTE.test(baseUrl)) return new URL(url, baseUrl).href
  const folder = baseUrl.endsWith('/') ? baseUrl : baseUrl.slice(0, baseUrl.lastIndexOf('/') + 1)
  // Collapse `./` and `../` textually so the joined path stays relative.
  const parts = `${folder}${url}`.split('/')
  const out: string[] = []
  for (const part of parts) {
    if (part === '.') continue
    if (part === '..' && out.length && out[out.length - 1] !== '..') out.pop()
    else out.push(part)
  }
  return out.join('/')
}

/**
 * The folder a manifest was loaded from: `.../manifest.json` -> `.../`.
 * @param manifestUrl - the manifest's location
 * @returns the folder, ending with `/`
 */
export function manifestFolder(manifestUrl: string): string {
  return manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1)
}

/**
 * Returns a copy of the manifest with `icon`, `blocks` and every firmware image `url` resolved against `baseUrl`.
 * @param manifest - a validated manifest
 * @param baseUrl - the manifest's location or folder; `null` leaves the manifest unchanged
 * @returns a new manifest object
 */
export function resolveManifestUrls(manifest: BoardManifest, baseUrl: string | null | undefined): BoardManifest {
  const resolved: BoardManifest = {
    ...manifest,
    icon: resolveUrl(manifest.icon, baseUrl),
    blocks: resolveUrl(manifest.blocks, baseUrl),
  }
  if (manifest.connectionIcon !== undefined) resolved.connectionIcon = resolveUrl(manifest.connectionIcon, baseUrl)
  if (manifest.firmware) {
    const firmware = { ...manifest.firmware }
    if (firmware.images) {
      firmware.images = firmware.images.map((image: FirmwareImage) => ({
        ...image,
        url: resolveUrl(image.url, baseUrl),
      }))
    }
    for (const name of ['bootloader', 'partitionTable', 'app'] as const) {
      const image = firmware[name]
      if (image) firmware[name] = { ...image, url: resolveUrl(image.url, baseUrl) }
    }
    resolved.firmware = firmware
  }
  return resolved
}
