/**
 * The `require_api("<major.minor>")` line generated programs open with (docs section 1): only when the board's
 * `api.json` actually has `require_api` in its main module, so a board whose firmware predates it is never sent a
 * call it cannot run.
 */
import type { BoardApi } from '@spotpear/boards'

/**
 * The version a program should require, or null when the board API has no `require_api`.
 * @param api - the board's `api.json` (null when unknown)
 * @param apiVersion - the manifest's `firmware.apiVersion`
 * @param module - the board's main module (default `spotpear`)
 * @returns `major.minor`, or null
 */
export function requireApiVersion(
  api: BoardApi | null | undefined,
  apiVersion: string | null | undefined,
  module = 'spotpear',
): string | null {
  if (!api || !apiVersion) return null
  const main = Object.prototype.hasOwnProperty.call(api.modules, module) ? api.modules[module] : null
  if (!main || !Object.prototype.hasOwnProperty.call(main.functions, 'require_api')) return null
  const parts = apiVersion.replace(/-.*$/, '').split('.')
  const major = parseInt(parts[0], 10) || 0
  const minor = parts.length > 1 ? parseInt(parts[1], 10) || 0 : 0
  return `${major}.${minor}`
}
