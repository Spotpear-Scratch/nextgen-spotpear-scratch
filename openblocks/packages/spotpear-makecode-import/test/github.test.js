import ts from 'typescript'
import { describe, expect, test } from 'vitest'
import { FetchError, fetchExtension, importExtension, parseGitHubUrl } from '../src/index'
import { readFixture } from './helpers.js'

/**
 * A fetch that serves fixture folders as GitHub would: raw files and the git tree API.
 * @param {Record<string, Record<string, string>>} repos - `owner/repo` -> files
 * @param {object} [options] - `status`: a status to answer every request with; `anyRef`: serve the files at any ref
 * @returns {((url: string) => Promise<Response>) & {calls: string[]}} the fetch, with the URLs it was asked for
 */
const fakeGitHub = (repos, options = {}) => {
  const calls = []
  const fakeFetch = async (url) => {
    calls.push(url)
    if (options.status) return new Response('refused', { status: options.status })
    const raw = /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/([^/]+)\/(.+)$/.exec(url)
    if (raw) {
      const files = repos[raw[1]]
      const body = files && (raw[2] === 'HEAD' || options.anyRef) ? files[decodeURIComponent(raw[3])] : undefined
      return body === undefined ? new Response('404: Not Found', { status: 404 }) : new Response(body)
    }
    const tree = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/git\/trees\/HEAD\?recursive=1$/.exec(url)
    if (tree && repos[tree[1]]) {
      return new Response(
        JSON.stringify({ tree: Object.keys(repos[tree[1]]).map((path) => ({ path, type: 'blob' })) }),
        { headers: { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '57', 'x-ratelimit-reset': '1800000000' } },
      )
    }
    return new Response('{"message":"Not Found"}', { status: 404 })
  }
  fakeFetch.calls = calls
  return fakeFetch
}

describe('parseGitHubUrl', () => {
  test.each([
    ['https://github.com/siyeenove/pxt_pybit', { owner: 'siyeenove', repo: 'pxt_pybit', ref: null }],
    ['https://github.com/siyeenove/pxt_pybit/', { owner: 'siyeenove', repo: 'pxt_pybit', ref: null }],
    ['github.com/siyeenove/pxt_pybit.git', { owner: 'siyeenove', repo: 'pxt_pybit', ref: null }],
    ['https://github.com/a/b/tree/v1.0.2', { owner: 'a', repo: 'b', ref: 'v1.0.2' }],
    ['https://github.com/a/b/tree/feature/x', { owner: 'a', repo: 'b', ref: 'feature/x' }],
    ['https://github.com/a/b/blob/master/pxt.json', { owner: 'a', repo: 'b', ref: 'master' }],
    ['github:a/b#v2', { owner: 'a', repo: 'b', ref: 'v2' }],
    ['a/b', { owner: 'a', repo: 'b', ref: null }],
  ])('%s', (url, expected) => {
    expect(parseGitHubUrl(url)).toEqual(expected)
  })
  test.each(['https://gitlab.com/a/b', 'https://github.com/a', 'https://github.com/a/b/issues', 'not a url', ''])(
    'refuses %s',
    (url) => {
      expect(parseGitHubUrl(url)).toBeNull()
    },
  )
})

describe('fetchExtension', () => {
  const pybit = readFixture('siyeenove_pxt_pybit')
  const tinker = readFixture('pisupply_pxt-tinker-kit')

  test('fetches pxt.json, the TypeScript, the C++ and the listed translations from raw.githubusercontent.com', async () => {
    const fetch = fakeGitHub({ 'siyeenove/pxt_pybit': pybit })
    const fetched = await fetchExtension('https://github.com/siyeenove/pxt_pybit', { fetch })
    expect(Object.keys(fetched.files).sort()).toEqual([
      'IR.cpp',
      '_locales/zh-cn/pxt-pybit-strings.json',
      'enums.d.ts',
      'main.ts',
      'pxt.json',
      'shims.d.ts',
    ])
    expect(fetched.files['IR.cpp']).toContain('namespace pybitInfrared')
    // README.md is not read by the importer, so not fetched.
    expect(fetched.skipped).toEqual(['README.md'])
    expect(fetched.requests).toEqual({ raw: 6, api: 0 })
    expect(fetched.rateLimit).toBeNull()
    expect(
      fetch.calls.every((u) => u.startsWith('https://raw.githubusercontent.com/siyeenove/pxt_pybit/HEAD/')),
    ).toBe(true)
    expect(fetched.source).toEqual({
      url: 'https://github.com/siyeenove/pxt_pybit',
      owner: 'siyeenove',
      repo: 'pxt_pybit',
    })

    const result = await importExtension(fetched.files, { typescript: ts, source: fetched.source })
    expect(result.report.blockCount).toBe(26)
    expect(result.report.source.url).toBe('https://github.com/siyeenove/pxt_pybit')
  })

  test('asks the GitHub API once for translations pxt.json does not list; dependencies are not fetched', async () => {
    const withLocale = { ...tinker, '_locales/de/TinkerKit-strings.json': '{"TinkerKit.LED|block":"LED an %p"}' }
    const fetch = fakeGitHub({ 'pisupply/pxt-tinker-kit': withLocale })
    const fetched = await fetchExtension('https://github.com/pisupply/pxt-tinker-kit', { fetch })
    expect(fetched.requests).toEqual({ raw: 3, api: 1 })
    expect(fetched.rateLimit).toEqual({ limit: 60, remaining: 57, reset: new Date(1800000000 * 1000) })
    expect(Object.keys(fetched.files)).toContain('_locales/de/TinkerKit-strings.json')
    expect(fetched.dependencies).toContainEqual({
      name: 'OLED',
      spec: 'github:PiSupply/pxt-oled-ssd1306',
      kind: 'github',
    })
    expect(fetch.calls.some((u) => /oled/i.test(u))).toBe(false)

    const quiet = fakeGitHub({ 'pisupply/pxt-tinker-kit': tinker })
    const noApi = await fetchExtension('pisupply/pxt-tinker-kit', { fetch: quiet, listLocales: false })
    expect(noApi.requests).toEqual({ raw: 2, api: 0 })
  })

  test('a repository without pxt.json, an unknown repository and a refusal are clear errors', async () => {
    const fetch = fakeGitHub({ 'a/not-makecode': { 'README.md': 'hello' } })
    await expect(fetchExtension('https://github.com/a/not-makecode', { fetch })).rejects.toThrow(
      /No pxt.json in a\/not-makecode: it is not a MakeCode extension/,
    )
    await expect(fetchExtension('https://github.com/a/missing/tree/dev', { fetch })).rejects.toMatchObject({
      name: 'FetchError',
      status: 404,
      message: expect.stringContaining('at dev'),
    })
    await expect(fetchExtension('https://gitlab.com/a/b', { fetch })).rejects.toThrow(FetchError)
    const limited = fakeGitHub({}, { status: 403 })
    await expect(fetchExtension('https://github.com/a/b', { fetch: limited })).rejects.toThrow(
      /refused the request for pxt.json \(HTTP 403\): too many requests/,
    )
    const offline = async () => {
      throw new TypeError('Failed to fetch')
    }
    await expect(fetchExtension('https://github.com/a/b', { fetch: offline })).rejects.toThrow(
      /Could not reach GitHub .*Failed to fetch/,
    )
  })

  test("reports its progress: pxt.json, then each file of the total, with the extension's name and version", async () => {
    const fetch = fakeGitHub({ 'siyeenove/pxt_pybit': pybit })
    const events = []
    await fetchExtension('https://github.com/siyeenove/pxt_pybit', { fetch, onProgress: (p) => events.push(p) })
    const repo = 'siyeenove/pxt_pybit'
    expect(events[0]).toEqual({ stage: 'fetch', repo, ref: null, done: 0, total: 0 })
    expect(events[1]).toEqual({
      stage: 'fetch',
      repo,
      ref: null,
      done: 1,
      total: 6,
      path: 'pxt.json',
      name: 'pxt-pybit',
      version: '1.0.2',
    })
    expect(events.map((e) => e.done)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(
      events
        .slice(2)
        .map((e) => e.path)
        .sort(),
    ).toEqual(['IR.cpp', '_locales/zh-cn/pxt-pybit-strings.json', 'enums.d.ts', 'main.ts', 'shims.d.ts'])
    // A file listed but missing still counts as done.
    const pxt = { name: 'x', version: '0.1.0', files: ['main.ts', 'gone.ts'] }
    const gone = []
    await fetchExtension('https://github.com/a/b/tree/abc123', {
      fetch: fakeGitHub(
        { 'a/b': { 'pxt.json': JSON.stringify(pxt), 'main.ts': 'namespace x {}' } },
        { anyRef: true },
      ),
      listLocales: false,
      onProgress: (p) => gone.push(p),
    })
    expect(gone.at(-1)).toMatchObject({ repo: 'a/b', ref: 'abc123', done: 3, total: 3 })
  })

  test('a listed file that is missing is a note; paths out of the extension are never requested', async () => {
    const pxt = { name: 'x', files: ['main.ts', 'gone.ts', '../secret.ts', '/abs.ts'] }
    const fetch = fakeGitHub({ 'a/b': { 'pxt.json': JSON.stringify(pxt), 'main.ts': 'namespace x {}' } })
    const fetched = await fetchExtension('https://github.com/a/b', { fetch, listLocales: false })
    expect(Object.keys(fetched.files)).toEqual(['pxt.json', 'main.ts'])
    expect(fetched.notes).toContain('gone.ts is listed in pxt.json but not in the repository')
    expect(fetched.notes).toContain('pxt.json lists paths outside the extension; they were skipped')
    expect(fetch.calls.some((u) => u.includes('secret') || u.includes('abs.ts'))).toBe(false)
  })
})
