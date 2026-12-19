import ts from 'typescript'
import { describe, expect, test } from 'vitest'
import { dependenciesOf, formatReport, importFromGitHub } from '../src/index'

/**
 * An extension's files.
 * @param {string} name - its name in pxt.json
 * @param {string} source - main.ts
 * @param {Record<string, string>} [dependencies] - pxt.json's dependencies
 * @returns {Record<string, string>} the files
 */
const extension = (name, source, dependencies = {}) => ({
  'pxt.json': JSON.stringify({ name, version: '1.0.0', files: ['main.ts'], dependencies }),
  'main.ts': source,
})

/**
 * A fetch serving repositories from raw.githubusercontent.com at any ref; the API answers 404.
 * @param {Record<string, Record<string, string>>} repos - `owner/repo` -> files
 * @returns {(url: string) => Promise<Response>} the fetch
 */
const fakeGitHub = (repos) => async (url) => {
  const raw = /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/[^/]+\/(.+)$/.exec(url)
  const body = raw && repos[raw[1]]?.[decodeURIComponent(raw[2])]
  return body === undefined || body === null ? new Response('404', { status: 404 }) : new Response(body)
}

const clock = extension(
  'clock',
  `//% color=#123456
namespace clock {
    //% block="hour"
    export function hour(): number { return 7 }
}`,
)
const alarm = extension(
  'alarm',
  `//% color=#654321
namespace alarm {
    //% block="alarm hour"
    export function alarmHour(): number { return clock.hour() + 1 }
}`,
  { core: '*', neopixel: 'github:microsoft/pxt-neopixel#v0.7.6', clock: 'github:me/clock#v1' },
)

describe('dependenciesOf', () => {
  test('core parts, mapped extensions, GitHub and paths', () => {
    const deps = dependenciesOf({
      name: 'x',
      files: [],
      dependencies: {
        core: '*',
        radio: '*',
        neopixel: 'github:microsoft/pxt-neopixel',
        a: 'github:a/b',
        b: 'file:../b',
      },
    })
    expect(deps.map((d) => [d.name, d.kind])).toEqual([
      ['core', 'core'],
      ['radio', 'mapped'],
      ['neopixel', 'mapped'],
      ['a', 'github'],
      ['b', 'other'],
    ])
  })
})

describe('importFromGitHub', () => {
  test('imports a GitHub dependency as a pack of its own, which the driver calls', async () => {
    const fetch = fakeGitHub({ 'me/alarm': alarm, 'me/clock': clock })
    const result = await importFromGitHub('https://github.com/me/alarm', {
      fetch,
      typescript: ts,
      listLocales: false,
    })
    expect(result.dependencies.map((d) => d.pack.id)).toEqual(['makecode-clock'])
    expect(result.main.driver).toMatch(/^import mc_clock$/m)
    expect(result.main.driver).toContain('mc_clock.hour() + 1')
    expect(result.main.report.flagged).toEqual([])
    expect(result.main.report.dependencies).toEqual([
      expect.objectContaining({ name: 'core', status: 'core' }),
      expect.objectContaining({ name: 'neopixel', status: 'mapped' }),
      expect.objectContaining({ name: 'clock', status: 'imported', pack: 'makecode-clock' }),
    ])
    // pxt.json and main.ts of each
    expect(result.requests).toEqual({ raw: 4, api: 0 })
    expect(formatReport(result.main.report)).toContain('clock: github:me/clock#v1: imported as the draft pack')
  })

  test("reports what it fetches and translates; the dependencies' progress is marked as theirs", async () => {
    const fetch = fakeGitHub({ 'me/alarm': alarm, 'me/clock': clock })
    const events = []
    await importFromGitHub('https://github.com/me/alarm', {
      fetch,
      typescript: ts,
      listLocales: false,
      onProgress: (p) => events.push(p),
    })
    const line = (e) =>
      `${e.stage} ${e.repo}${e.ref ? `#${e.ref}` : ''}${e.dependency ? ' (dependency)' : ''}` +
      (e.stage === 'fetch' ? ` ${e.done}/${e.total}` : '')
    expect(events.map(line)).toEqual([
      'fetch me/alarm 0/0',
      'fetch me/alarm 1/2',
      'fetch me/alarm 2/2',
      'fetch me/clock#v1 (dependency) 0/0',
      'fetch me/clock#v1 (dependency) 1/2',
      'fetch me/clock#v1 (dependency) 2/2',
      'translate me/clock#v1 (dependency)',
      'translate me/alarm',
    ])
  })

  test('says why a dependency was not imported, and the driver call is left for a person', async () => {
    const fetch = fakeGitHub({ 'me/alarm': alarm })
    const result = await importFromGitHub('me/alarm', { fetch, typescript: ts, listLocales: false })
    expect(result.dependencies).toEqual([])
    const clockDep = result.main.report.dependencies.find((d) => d.name === 'clock')
    expect(clockDep.status).toBe('not imported')
    expect(clockDep.note).toMatch(/could not be imported: No pxt.json/)
    expect(result.main.report.warnings.join('\n')).toMatch(/clock \(github:me\/clock#v1\), which was not imported/)
  })

  test('limits: depth, count and loops', async () => {
    const chain = {
      'me/a': extension('a', 'namespace a {\n//% block="a"\nexport function f(): void {}\n}', { b: 'github:me/b' }),
      'me/b': extension('b', 'namespace b {\n//% block="b"\nexport function f(): void {}\n}', { c: 'github:me/c' }),
      'me/c': extension('c', 'namespace c {\n//% block="c"\nexport function f(): void {}\n}', { a: 'github:me/a' }),
    }
    const options = { fetch: fakeGitHub(chain), typescript: ts, listLocales: false }
    const deep = await importFromGitHub('me/a', { ...options, maxDepth: 1 })
    expect(deep.dependencies.map((d) => d.pack.id)).toEqual(['makecode-b'])
    expect(deep.dependencies[0].report.dependencies[0].note).toMatch(/more than 1 levels deep/)

    const loop = await importFromGitHub('me/a', { ...options, maxDepth: 5 })
    expect(loop.dependencies.map((d) => d.pack.id)).toEqual(['makecode-c', 'makecode-b'])
    expect(loop.dependencies[0].report.dependencies[0].note).toMatch(/loop/)

    const few = await importFromGitHub('me/a', { ...options, maxPackages: 0 })
    expect(few.main.report.dependencies[0].note).toMatch(/more than 0 dependencies/)
    expect(few.requests.raw).toBe(2)
  })
})
