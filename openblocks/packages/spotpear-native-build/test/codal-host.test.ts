// The CODAL-shaped headers of the ESP32 firmware (board-firmware/cmodules/spotpear_codal/include), compiled by the
// host's C++ compiler into small programs whose firmware calls are recording stubs (fixtures/codal-host/stubs.h):
// what the inline code of the headers asks of the firmware, and of the ESP32's GPIO registers. Skipped without g++.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, test } from 'vitest'

const INCLUDE = fileURLToPath(new URL('../../../../board-firmware/cmodules/spotpear_codal/include', import.meta.url))
const FIXTURES = fileURLToPath(new URL('fixtures/codal-host', import.meta.url))
const hasGxx = (() => {
  try {
    execFileSync('g++', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()
const work = hasGxx ? mkdtempSync(join(tmpdir(), 'codal-host-')) : ''
afterAll(() => {
  if (work) rmSync(work, { recursive: true, force: true })
})

/**
 * Compiles a fixture program against the headers, as for one chip, and runs it.
 * @param name the fixture, without .cpp
 * @param soc the ESP-IDF target the header bundle is for (its spotpear_soc.h)
 * @returns the lines the program printed
 */
function run(name: string, soc = 'esp32c3'): string[] {
  const dir = join(work, soc)
  const exe = join(dir, name)
  execFileSync('mkdir', ['-p', dir])
  writeFileSync(join(dir, 'spotpear_soc.h'), `#define SPOTPEAR_SOC_${soc.toUpperCase()} 1\n`)
  execFileSync('g++', [
    '-std=gnu++11',
    '-Wall',
    '-Werror',
    `-I${dir}`,
    `-I${INCLUDE}`,
    `${FIXTURES}/${name}.cpp`,
    '-o',
    exe,
  ])
  return execFileSync(exe, { encoding: 'utf8' }).trim().split('\n')
}

describe.skipIf(!hasGxx)('the CODAL headers on the host', () => {
  test('system_timer_wait_cycles waits as long as CODAL does on the micro:bit V2', () => {
    expect(run('wait-cycles')).toEqual(['wait_us(499)', 'wait_us(15)', 'wait_us(1)', 'wait_us(1)', 'wait_us(469)'])
  })
})
