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

  test("sends the DAL's byte-level I2C as whole transactions", () => {
    expect(run('i2c')).toEqual([
      'i2c_redirect(20, 19)',
      'i2c_write(0xd0, [6b 00 01], 0)',
      'ack=1',
      'i2c_write(0xd0, [3b], 1)',
      'i2c_read(0xd0, 1, 0)',
      'byte=40',
      'i2c_write(0xec, [d0], 1)',
      'i2c_read(0xec, 1, 0)',
      'reg=40',
      `i2c_write(0xa0, [${[...Array(64).keys()].map((i) => i.toString(16).padStart(2, '0')).join(' ')}], 1)`,
      'i2c_write(0xa0, [40 41 42 43 44 45], 0)',
    ])
  })

  test("has CODAL's font, keeps the sensors' periods and the display's rotation, and mbed's AnalogIn", () => {
    expect(run('font-settings')).toEqual([
      'A=0c 92 5e d2 52',
      'outside=1',
      'sum=32876',
      'periods=20 20',
      'periods=80 50',
      'rotation=2',
      'get_analog(1)',
      'get_analog(1)',
      'analog=1.000 65535 NC=-1',
    ])
  })

  test("ticks a module's components from one timer event", () => {
    const out = run('component').map((l) => l.replace(/\(84, \d+/, '(84, V'))
    expect(out).toEqual([
      'listen(84, V)',
      'timer_event(84, V, 6000, 1)',
      'add=0',
      'add=0',
      'Dal::systemTick',
      'Codal::idleCallback',
      'status=2000 4000',
      'Codal::idleCallback',
      'timer_cancel(84, V)',
      'ignore(84, V, the listener)',
      'removed',
    ])
  })
})
