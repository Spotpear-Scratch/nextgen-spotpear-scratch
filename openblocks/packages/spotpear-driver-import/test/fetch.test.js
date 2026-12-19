/**
 * Fetching a pack's files: pinned by sha256, cached by sha256, progress per file.
 */
import { describe, expect, test } from 'vitest'
import { DriverFetchError, fetchDriverFiles, sha256Hex } from '../src/index.ts'

const enc = (text) => new TextEncoder().encode(text)
const RAW = 'https://raw.githubusercontent.com/o/r/1.0.0/'

const listFor = async (files) => ({
  module: 'chip',
  sources: [
    {
      name: 'r',
      repo: 'https://github.com/o/r',
      version: '1.0.0',
      licence: 'MIT',
      files: await Promise.all(
        Object.entries(files).map(async ([as, text]) => ({ url: RAW + as, sha256: await sha256Hex(enc(text)), as })),
      ),
    },
  ],
})

const fakeFetch = (served) => {
  const calls = []
  const fn = async (url) => {
    calls.push(url)
    const path = url.slice(RAW.length)
    if (!(path in served)) return new Response('nope', { status: 404 })
    return new Response(served[path])
  }
  fn.calls = calls
  return fn
}

const memoryCache = () => {
  const store = new Map()
  return { store, get: async (k) => store.get(k), put: async (k, v) => void store.set(k, v) }
}

describe('fetchDriverFiles', () => {
  test('fetches every file in order, checks it, caches it and reports progress', async () => {
    const files = { 'chip/__init__.py': '', 'chip/basic.py': '# MIT licence header\nX = 1\n' }
    const list = await listFor(files)
    const fetch = fakeFetch(files)
    const cache = memoryCache()
    const progress = []
    const out = await fetchDriverFiles(list, { fetch, cache, onProgress: (p) => progress.push(p) })
    expect(out.map((f) => [f.as, f.text])).toEqual(Object.entries(files))
    expect(cache.store.size).toBe(2)
    expect(progress.map((p) => [p.phase, p.index, p.total, p.file.as, p.cached ?? null])).toEqual([
      ['start', 1, 2, 'chip/__init__.py', null],
      ['done', 1, 2, 'chip/__init__.py', false],
      ['start', 2, 2, 'chip/basic.py', null],
      ['done', 2, 2, 'chip/basic.py', false],
    ])
    expect(progress[1].source.licence).toBe('MIT')

    const again = fakeFetch({})
    const second = await fetchDriverFiles(list, { fetch: again, cache })
    expect(second.map((f) => f.text)).toEqual(Object.values(files))
    expect(again.calls).toEqual([])
  })

  test('refuses a file that is not the pinned one', async () => {
    const list = await listFor({ 'chip.py': 'X = 1\n' })
    const error = await fetchDriverFiles(list, { fetch: fakeFetch({ 'chip.py': 'X = 2\n' }) }).catch((e) => e)
    expect(error).toBeInstanceOf(DriverFetchError)
    expect(error.message).toContain('is not the one this pack was made for')
  })

  test('says which file could not be fetched', async () => {
    const list = await listFor({ 'chip.py': 'X = 1\n' })
    const error = await fetchDriverFiles(list, { fetch: fakeFetch({}) }).catch((e) => e)
    expect(error.message).toBe(`Could not fetch chip.py from ${RAW}chip.py: HTTP 404`)
    const offline = await fetchDriverFiles(list, {
      fetch: async () => {
        throw new TypeError('Failed to fetch')
      },
    }).catch((e) => e)
    expect(offline.message).toBe('Could not reach raw.githubusercontent.com for chip.py: Failed to fetch')
  })
})
