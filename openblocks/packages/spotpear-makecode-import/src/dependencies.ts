/**
 * Import an extension from GitHub with the GitHub extensions it depends on. Each dependency becomes a draft pack of
 * its own, imported before the extension that needs it, and the extension's driver calls its driver. Parts of
 * MakeCode (core, radio...) and the extensions the translator maps to MicroPython's own modules (neopixel) are not
 * fetched. A limit on depth and on the number of packs keeps the GitHub requests few.
 */
import { FetchError, fetchExtension, parseGitHubUrl } from './github'
import type { FetchedExtension, FetchOptions } from './github'
import { ImportError, importExtension, loadTypeScript } from './import-extension'
import type { DependencyPack, ImportResult, TypeScriptModule } from './types'

export interface ImportFromGitHubOptions extends FetchOptions {
  /** The TypeScript compiler; loaded with `import('typescript')` when not given. */
  typescript?: TypeScriptModule
  /** How many levels of dependencies are fetched: 1 is the extension's own. Default 2. */
  maxDepth?: number
  /** How many dependencies are imported in all. Default 5. */
  maxPackages?: number
}

export interface ImportedFromGitHub {
  /** The extension the URL names. */
  main: ImportResult & { fetched: FetchedExtension }
  /** Its dependencies' draft packs, each before the packs that need it. */
  dependencies: (ImportResult & { fetched: FetchedExtension })[]
  /** Requests made in all: to raw.githubusercontent.com and to api.github.com. */
  requests: { raw: number; api: number }
}

/**
 * Fetch and import an extension and the GitHub extensions it depends on.
 * @param url - a GitHub repository URL (see parseGitHubUrl)
 * @param options - fetch, TypeScript and the limits
 * @returns the extension's import, its dependencies' imports and the requests made
 */
export async function importFromGitHub(
  url: string,
  options: ImportFromGitHubOptions = {},
): Promise<ImportedFromGitHub> {
  const maxDepth = options.maxDepth ?? 2
  const maxPackages = options.maxPackages ?? 5
  const ts = options.typescript ?? (await loadTypeScript())
  const requests = { raw: 0, api: 0 }
  const dependencies: ImportedFromGitHub['dependencies'] = []
  /** Repositories being imported (null) or imported, by `owner/repo#ref`. */
  const seen = new Map<string, (ImportResult & { fetched: FetchedExtension }) | null>()
  let fetchedPackages = 0

  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis)
  const countingFetch: typeof fetch = (input, init) => {
    const target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    requests[target.startsWith('https://api.github.com/') ? 'api' : 'raw']++
    return doFetch(input, init)
  }
  const onProgress = options.onProgress
  const fetchCounted = (target: string, dependency: boolean): Promise<FetchedExtension> =>
    fetchExtension(target, {
      ...options,
      fetch: countingFetch,
      onProgress: onProgress && dependency ? (p) => onProgress({ ...p, dependency }) : onProgress,
    })

  const visit = async (fetched: FetchedExtension, depth: number): Promise<ImportResult> => {
    const packs: DependencyPack[] = []
    const notes: Record<string, string> = {}
    for (const dep of fetched.dependencies.filter((d) => d.kind === 'github')) {
      const repo = parseGitHubUrl(dep.spec)
      if (!repo) {
        notes[dep.name] = 'a folder inside a repository: SpotPear Blocks imports whole repositories only'
        continue
      }
      const key = `${repo.owner}/${repo.repo}#${repo.ref ?? ''}`.toLowerCase()
      const known = seen.get(key)
      if (known === null) {
        notes[dep.name] = 'it depends on this extension in turn (a loop)'
        continue
      }
      if (known) {
        packs.push(packOf(dep.name, known))
        continue
      }
      if (depth >= maxDepth) {
        notes[dep.name] = `more than ${maxDepth} levels deep: not fetched`
        continue
      }
      if (fetchedPackages >= maxPackages) {
        notes[dep.name] = `more than ${maxPackages} dependencies: not fetched`
        continue
      }
      fetchedPackages++
      seen.set(key, null)
      try {
        const depFetched = await fetchCounted(dep.spec, true)
        const result = { ...(await visit(depFetched, depth + 1)), fetched: depFetched }
        seen.set(key, result)
        dependencies.push(result)
        packs.push(packOf(dep.name, result))
      } catch (e) {
        seen.delete(key)
        if (!(e instanceof FetchError) && !(e instanceof ImportError)) throw e
        notes[dep.name] = `could not be imported: ${e.message}`
      }
    }
    onProgress?.({
      stage: 'translate',
      repo: `${fetched.source.owner}/${fetched.source.repo}`,
      ref: fetched.source.ref ?? null,
      ...(depth > 0 ? { dependency: true } : {}),
    })
    return importExtension(fetched.files, {
      typescript: ts,
      source: fetched.source,
      dependencies: packs,
      dependencyNotes: notes,
    })
  }

  const fetched = await fetchCounted(url, false)
  const repo = parseGitHubUrl(url)
  if (repo) seen.set(`${repo.owner}/${repo.repo}#${repo.ref ?? ''}`.toLowerCase(), null)
  const main = { ...(await visit(fetched, 0)), fetched }
  return { main, dependencies, requests }
}

const packOf = (name: string, result: ImportResult): DependencyPack => ({
  name,
  namespace: result.report.namespace,
  module: result.report.module,
  pack: result.pack.id,
})
