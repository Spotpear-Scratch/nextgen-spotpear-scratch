/**
 * Fetch a MakeCode extension from GitHub: `pxt.json`, the TypeScript and translation files it lists. Files come
 * from raw.githubusercontent.com (CORS `*`, not counted against the GitHub API's limit); the GitHub API (CORS `*`,
 * 60 requests an hour without signing in) is asked at most once, for the list of `_locales` files when `pxt.json`
 * lists none. Nothing fetched is run.
 */
import { dependenciesOf, parsePxtJson } from './import-extension'
import type { ExtensionDependency, ExtensionFiles, ExtensionSource, ImportProgress } from './types'

export interface GitHubRepo {
  owner: string
  repo: string
  /** Branch, tag or commit; null for the default branch. */
  ref: string | null
}

export interface FetchOptions {
  /** The fetch to use (`globalThis.fetch` when not given). */
  fetch?: typeof fetch
  /** Ask the GitHub API for `_locales` files when `pxt.json` lists none (one API request). Default true. */
  listLocales?: boolean
  /** Called as the files arrive: `{stage: 'fetch', done, total, ...}` (ImportProgress). */
  onProgress?: (progress: ImportProgress) => void
}

export interface FetchedExtension {
  files: ExtensionFiles
  source: ExtensionSource
  dependencies: ExtensionDependency[]
  /** Requests made: to raw.githubusercontent.com and to api.github.com. */
  requests: { raw: number; api: number }
  /** The GitHub API's limit after the last API request, when one was made. */
  rateLimit: { limit: number; remaining: number; reset: Date } | null
  /** Listed files that were not fetched because the importer does not read them (C++, README...). */
  skipped: string[]
  notes: string[]
}

/** Raised with a message meant for the user. */
export class FetchError extends Error {
  readonly status: number | null
  readonly url: string
  constructor(message: string, url: string, status: number | null = null) {
    super(message)
    this.name = 'FetchError'
    this.url = url
    this.status = status
  }
}

const NAME = /^[A-Za-z0-9_.-]+$/
const MAX_FILES = 200
/** The C++ an extension's `shim=` functions are built from (@spotpear/native-build). */
const CPP_FILE = /\.(cpp|c|h)$/i
const MAX_FILE_BYTES = 2 * 1024 * 1024

/**
 * The repository a URL names: `https://github.com/<owner>/<repo>[/tree/<ref>]`, also without `https://`, with
 * `.git`, as MakeCode's `github:<owner>/<repo>#<ref>` or as `<owner>/<repo>`.
 * @param url - what the user pasted
 * @returns owner, repo and ref, or null when it is not a GitHub repository URL
 */
export function parseGitHubUrl(url: string): GitHubRepo | null {
  const text = url.trim()
  const short = /^(?:github:)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:#(.+))?$/.exec(text)
  if (short && !/^(https?:|github\.com$|www\.github\.com$)/.test(short[1])) {
    return { owner: short[1], repo: short[2], ref: short.at(3) ?? null }
  }
  let parsed: URL
  try {
    parsed = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return null
  }
  if (!/^(www\.)?github\.com$/i.test(parsed.hostname)) return null
  const parts = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  if (parts.length < 2) return null
  const owner = parts[0]
  const repo = parts[1].replace(/\.git$/, '')
  if (!NAME.test(owner) || !NAME.test(repo)) return null
  if (parts.length === 2) return { owner, repo, ref: null }
  if ((parts[2] === 'tree' || parts[2] === 'blob') && parts.length > 3) {
    // A blob URL points at a file: the ref is the first segment after it.
    const ref = parts[2] === 'tree' ? parts.slice(3).join('/') : parts[3]
    return { owner, repo, ref }
  }
  return null
}

/**
 * Whether a path from `pxt.json` may go into a URL: relative, no `..`.
 * @param p - a path as pxt.json lists it
 * @returns true when it stays inside the extension
 */
const safePath = (p: string): boolean =>
  !!p && !p.startsWith('/') && !p.includes('\\') && p.split('/').every((s) => s && s !== '.' && s !== '..')
const encodePath = (p: string): string => p.split('/').map(encodeURIComponent).join('/')

/**
 * Fetch an extension's files from GitHub.
 * @param url - a GitHub repository URL (see parseGitHubUrl)
 * @param options - the fetch to use
 * @returns the files by path and what was fetched
 */
export async function fetchExtension(url: string, options: FetchOptions = {}): Promise<FetchedExtension> {
  const repo = parseGitHubUrl(url)
  if (!repo) {
    throw new FetchError(`"${url}" is not a GitHub repository address (https://github.com/<owner>/<repo>).`, url)
  }
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis)
  const ref = repo.ref ?? 'HEAD'
  const rawBase = `https://raw.githubusercontent.com/${repo.owner}/${repo.repo}/${encodePath(ref)}/`
  const requests = { raw: 0, api: 0 }
  let rateLimit: FetchedExtension['rateLimit'] = null
  const notes: string[] = []

  const get = async (target: string, kind: 'raw' | 'api'): Promise<Response> => {
    requests[kind]++
    try {
      return await doFetch(target, kind === 'api' ? { headers: { Accept: 'application/vnd.github+json' } } : {})
    } catch (e) {
      throw new FetchError(`Could not reach GitHub (${target}): ${(e as Error).message}`, target)
    }
  }
  const failure = (response: Response, target: string, what: string): FetchError => {
    if (response.status === 404) {
      return new FetchError(
        `${what} was not found (${target}). Check the address: the repository may be private, or the branch ` +
          'may not exist.',
        target,
        404,
      )
    }
    if (response.status === 403 || response.status === 429) {
      return new FetchError(
        `GitHub refused the request for ${what} (HTTP ${response.status}): too many requests from this network. ` +
          'Wait a few minutes and try again.',
        target,
        response.status,
      )
    }
    return new FetchError(`Could not fetch ${what} (${target}): HTTP ${response.status}`, target, response.status)
  }
  const text = async (path: string): Promise<string> => {
    const target = rawBase + encodePath(path)
    const response = await get(target, 'raw')
    if (!response.ok) throw failure(response, target, path)
    const body = await response.text()
    if (body.length > MAX_FILE_BYTES) throw new FetchError(`${path} is larger than 2 MB.`, target)
    return body
  }

  const progress = (fields: Partial<Extract<ImportProgress, { stage: 'fetch' }>>): void =>
    options.onProgress?.({
      stage: 'fetch',
      repo: `${repo.owner}/${repo.repo}`,
      ref: repo.ref,
      done: 0,
      total: 0,
      ...fields,
    })
  progress({})

  const files: ExtensionFiles = {}
  try {
    files['pxt.json'] = await text('pxt.json')
  } catch (e) {
    if (e instanceof FetchError && e.status === 404) {
      throw new FetchError(
        `No pxt.json in ${repo.owner}/${repo.repo}${repo.ref ? ` at ${repo.ref}` : ''}: it is not a MakeCode ` +
          'extension, or the repository is private or does not exist.',
        e.url,
        404,
      )
    }
    throw e
  }
  const pxt = parsePxtJson(files['pxt.json'])
  const wanted = pxt.files.filter(
    (f) => safePath(f) && (f.endsWith('.ts') || CPP_FILE.test(f) || /^_locales\/.+\.json$/.test(f)),
  )
  const skipped = pxt.files.filter((f) => !wanted.includes(f))
  if (pxt.files.some((f) => !safePath(f))) notes.push('pxt.json lists paths outside the extension; they were skipped')

  let locales = wanted.filter((f) => f.startsWith('_locales/'))
  if (!locales.length && options.listLocales !== false) {
    const target =
      `https://api.github.com/repos/${repo.owner}/${repo.repo}/git/trees/${encodeURIComponent(ref)}` + '?recursive=1'
    const response = await get(target, 'api')
    const limit = Number(response.headers.get('x-ratelimit-limit'))
    if (limit) {
      rateLimit = {
        limit,
        remaining: Number(response.headers.get('x-ratelimit-remaining')),
        reset: new Date(Number(response.headers.get('x-ratelimit-reset')) * 1000),
      }
    }
    if (response.ok) {
      const tree = (await response.json()) as { tree?: { path?: unknown; type?: unknown }[] }
      locales = (tree.tree ?? [])
        .map((entry) => (entry.type === 'blob' && typeof entry.path === 'string' ? entry.path : ''))
        .filter((p) => /^_locales\/[^/]+\/[^/]+-strings\.json$/.test(p) && safePath(p))
    } else {
      notes.push(`translations not looked for: the GitHub API answered HTTP ${response.status}`)
    }
  }
  const all = [...new Set([...wanted, ...locales])]
  if (all.length > MAX_FILES) throw new FetchError(`pxt.json lists more than ${MAX_FILES} files.`, rawBase)
  const about = { total: all.length + 1, name: pxt.name, ...(pxt.version ? { version: pxt.version } : {}) }
  let done = 1
  progress({ ...about, done, path: 'pxt.json' })

  // A few at a time, to be gentle with GitHub.
  const queue = [...all]
  const worker = async (): Promise<void> => {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      try {
        files[path] = await text(path)
      } catch (e) {
        if (!(e instanceof FetchError) || e.status !== 404) throw e
        notes.push(`${path} is listed in pxt.json but not in the repository`)
      }
      progress({ ...about, done: ++done, path })
    }
  }
  await Promise.all([1, 2, 3, 4].map(worker))

  return {
    files,
    source: {
      url: `https://github.com/${repo.owner}/${repo.repo}${repo.ref ? `/tree/${repo.ref}` : ''}`,
      owner: repo.owner,
      repo: repo.repo,
      ref: repo.ref ?? undefined,
    },
    dependencies: dependenciesOf(pxt),
    requests,
    rateLimit,
    skipped,
    notes,
  }
}
