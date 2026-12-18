// The CODAL-shaped headers of the ESP32 firmware (board-firmware/cmodules/spotpear_codal/include, with the shared
// compatibility layer's board-firmware/compat/include and its ESP32 back end's headers), compiled by the
// host's C++ compiler into small programs whose firmware calls are recording stubs (fixtures/codal-host/stubs.h):
// what the inline code of the headers asks of the firmware, and of the ESP32's GPIO registers. Skipped without g++.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, test } from 'vitest'

const INCLUDE = fileURLToPath(new URL('../../../../board-firmware/cmodules/spotpear_codal/include', import.meta.url))
const COMPAT = fileURLToPath(new URL('../../../../board-firmware/compat', import.meta.url))
const FIXTURES = fileURLToPath(new URL('fixtures/codal-host', import.meta.url))
const CODAL = fileURLToPath(new URL('../../../../board-firmware/cmodules/spotpear_codal', import.meta.url))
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
 * @param firmware the firmware's own files to link in (cmodules/spotpear_codal), compiled as C++
 * @returns the lines the program printed
 */
function run(name: string, soc = 'esp32c3', firmware: string[] = []): string[] {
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
    `-I${COMPAT}/backends/esp32/include`,
    `-I${COMPAT}/include`,
    `${FIXTURES}/${name}.cpp`,
    // The firmware's radio objects (uBit.radio's constructor, PacketBuffer::EmptyPacket).
    `${COMPAT}/backends/esp32/spotpear_radio_objects.cpp`,
    ...(firmware.length ? [`-I${CODAL}`, '-x', 'c++', ...firmware.map((f) => `${CODAL}/${f}`)] : []),
    '-o',
    exe,
  ])
  return execFileSync(exe, { encoding: 'utf8' }).trim().split('\n')
}

describe.skipIf(!hasGxx)('the CODAL headers on the host', () => {
  test('system_timer_wait_cycles waits as long as CODAL does on the micro:bit V2', () => {
    expect(run('wait-cycles')).toEqual(['wait_us(499)', 'wait_us(15)', 'wait_us(1)', 'wait_us(1)', 'wait_us(469)'])
  })

  const gpio = [
    // PIN_CNF |= 3: the first use makes P1 an input through the firmware, then DIR goes out
    'gpio(1)',
    'get_digital(1)',
    'ENABLE_W1TS=00000008',
    'PIN_CNF[1]=3',
    'OUT_W1TS=00000008',
    'OUT_W1TC=00000008',
    'ENABLE_W1TC=00000008',
    'IN=00000002',
    'IN=00000000',
    // pull-up through the firmware, open drain in GPIO_PIN3_REG
    'set_pull(1, 2)',
    'GPIO_PIN3=00000004',
    'set_pull(1, 0)',
    'GPIO_PIN3=00000000',
    // no firmware call for indexes that are no micro:bit pin
    'P1.IN=00000000 P1.PIN_CNF[0]=2',
    'gpio(2)',
    'get_digital(2)',
    'OUT_W1TS=00000010',
    'pin 2 out=1 OUT=00000004 DIR=00000002',
  ]
  test('maps NRF_P0 to the ESP32-C3 GPIO registers', () => {
    expect(run('nrf-gpio', 'esp32c3')).toEqual([...gpio, 'gpio(17)', 'raise: no pin P17'])
  })

  test('maps NRF_P0 to the ESP32-S3 GPIO registers, GPIO 32 and up in the second ones', () => {
    expect(run('nrf-gpio', 'esp32s3')).toEqual([
      ...gpio,
      'gpio(11)',
      'get_digital(11)',
      'ENABLE1_W1TS=00000002',
      'OUT_W1TS=00000008',
      'OUT1_W1TS=00000002',
      'IN=00000802',
      'gpio(17)',
      'raise: no pin P17',
    ])
  })

  test('runs the nRF timers in microseconds and the clocks as started', () => {
    expect(run('nrf-timer')).toEqual([
      'HFCLKSTARTED=1 HFCLKSTAT=10001',
      'CC[3]=1000',
      'wait_us(250)',
      'CC[3]=1250',
      'wait_us(20)',
      'CC[0]=320',
      'CC[0]=64',
    ])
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

  test("gives CODAL's and mbed's SPI the object's pins, clock and mode at each transfer", () => {
    expect(run('spi')).toEqual([
      'spi_configure(15, 14, 13, 4000000, 3)',
      'spi_transfer([2c], 1)',
      'in=a0',
      'bits=-1002',
      'spi_configure(2, -1, 1, 1000000, 0)',
      'spi_transfer([01 02 03], 2)',
      'rx=a0 a1',
      'set_digital(108, 1)',
    ])
  })

  test("keeps CODAL's data log in two files, read back as one CSV", () => {
    expect(run('log')).toEqual([
      'csv(19)=x,y,z|1,2|,3,4|5,,|',
      'rows=3 from1=2',
      'getRows=,3,4|5,,|',
      'piece=z|1,2',
      'html=0',
      'serial(,6,',
      ')',
      'cleared=0',
      'serial(w',
      ')',
      'serial(7',
      ')',
      'csv(4)=w|7|',
    ])
  })

  test("keeps CODAL's key-value pairs in a file, with CODAL's limits", () => {
    expect(run('storage')).toEqual([
      'put=0',
      'put=0',
      'put=0',
      'size=2 file=96',
      'get=robot 9 -3',
      'missing=NULL',
      'long key=-1001',
      'big=-1001',
      'remove=0',
      'again=-1012',
      'size=1',
      ...[20, 21, 22, 23, 24].map((i) => `full at ${i}: -1005`),
    ])
  })

  test("keeps the time of a TimedInterruptIn's last edge from the pin's events, and stops listening", () => {
    expect(run('timed-interrupt')).toEqual([
      'event_on(1, 2, 101)',
      'listen(101, 2)',
      'listen(101, 3)',
      'timestamp=0',
      'timestamp=123456',
      'get_digital(1)',
      'timestamp=42 read=0',
      'ignore(101, 2, the listener)',
      'ignore(101, 3, the listener)',
      // the pin's interrupt is off again once the InterruptIn is gone
      'event_on(1, 0, 101)',
      'gone',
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

  test("gives CODAL's radio API with CODAL's checks over the firmware's six radio functions", () => {
    expect(run('radio')).toEqual([
      'enable',
      'enable=0',
      'config(7, -1, -1)',
      'group=0',
      'config(-1, 9, -1)',
      'power=0 -1001 -1001',
      'config(-1, -1, 83)',
      'band=0 -1001',
      'send(2: 01 02)',
      'send=0 -1001',
      'send(2: 6f 6b)',
      'string=0',
      'recv=3 [68 69 ff] rssi=-42 -42',
      'empty=1',
      'recv(buf)=-1001',
      'event=-1002',
      'disable',
      'disable=0',
    ])
  })

  test("gives CODAL's Bluetooth UART service and manager over the firmware's seven Bluetooth functions", () => {
    expect(run('ble')).toEqual([
      'running=1 connected=1',
      'start',
      'advertise(0)',
      'advertise(1)',
      'power=-1001 -1002 bonds=0',
      'start',
      'readable=1 rx=11 tx=0',
      'read until(,)',
      'until=[hello]',
      'getc=w',
      'read=[orl]',
      'until(async)=[]',
      'read until(!)',
      'until(sleep)=[d] waits=2',
      'left=1 getc=120',
      'spin=-1001 -1001',
      'send(abcd)',
      'send=4',
      'send(abcd)',
      'send(ef)',
      'send(sleep)=6',
      'event(;, 0)',
      'event(NULL, 5)',
      'eventOn=0 eventAfter=0',
      'not connected: send=-1002 connected=0',
      'raise: the Bluetooth IO pin service: not on this board',
    ])
  })
})

/**
 * Compiles a micro:bit back-end firmware file of the compatibility layer with a fixture program, against host
 * stand-ins for the CODAL and MakeCode headers it includes (fixtures/codal-host/microbit), and runs it.
 * @param name the fixture, without .cpp
 * @param source the firmware file in board-firmware/compat/backends/microbit
 * @returns the lines the program printed
 */
function runMicrobit(name: string, source: string): string[] {
  const dir = join(work, 'microbit')
  const exe = join(dir, name)
  execFileSync('mkdir', ['-p', dir])
  execFileSync('g++', [
    '-std=gnu++11',
    '-Wall',
    '-Werror',
    `-I${FIXTURES}/microbit`,
    `${FIXTURES}/${name}.cpp`,
    `${COMPAT}/backends/microbit/${source}`,
    '-o',
    exe,
  ])
  return execFileSync(exe, { encoding: 'utf8' }).trim().split('\n')
}

describe.skipIf(!hasGxx)("the micro:bit's firmware side on the host", () => {
  test("gives MakeCode's SPI and microbit.spi each their own NRF52SPI on SPIM2, set up again by whoever transfers", () => {
    expect(runMicrobit('spi-microbit', 'spotpear_spi.cpp')).toEqual([
      "-- MakeCode's default SPI",
      'free SPIM2',
      'new #1(15, 14, 13) on SPIM2',
      '#1 write(12)',
      'got ed',
      "-- Python's",
      'free SPIM2',
      'new #2(0, 1, 2) on SPIM2',
      '#2 setFrequency(2000000)',
      '#2 setMode(1, 8)',
      'init 0',
      'python #2',
      '-- each takes SPIM2 back',
      '#1 setMode(0, 8)',
      '#1 write(34)',
      '#1 write(56)',
      '#2 setMode(1, 8)',
      'python #2',
      '#1 setMode(0, 8)',
      '#1 setMode(3, 8)',
      '#1 setFrequency(4000000)',
      '#2 setMode(1, 8)',
      '#1 setMode(3, 8)',
      '#1 write(78)',
      '-- spiPins, by pin number and by id',
      'delete #1',
      'free SPIM2',
      'new #3(8, 1, 2) on SPIM2',
      'raise: not a micro:bit pin',
      '#3 write(9a)',
      '-- spiTransfer',
      'raise: SPI buffers differ in length',
      '#3 transfer(tx, 3, rx, 3)',
      '#3 transfer(tx, 3, NULL, 0)',
      '#3 transfer(NULL, 0, rx, 3)',
      'allocSPI #3',
      "-- Python's init again, 16 bits",
      'delete #2',
      'free SPIM2',
      'new #4(0, 1, 2) on SPIM2',
      '#4 setFrequency(1000000)',
      '#4 setMode(0, 16)',
      'init -1001',
    ])
  })

  test("runs CODAL's AnimatedDisplay over MicroPython's display code, in its tick or in the caller's fiber", () => {
    expect(runMicrobit('display-microbit', 'spotpear_display.cpp')).toEqual([
      "-- scrollAsync, in MicroPython's display tick; busy until it ends",
      "python: scroller 'HI'",
      'python: animate every 50 ms',
      '  scroll frame 0',
      'd.scrollAsync("HI", 50) = 0',
      'd.scrollAsync("X") = -1006',
      'd.printAsync(narrow) = -1006',
      '  scroll frame 1',
      '  scroll frame 2',
      'python: async_stop',
      'event 6 1',
      "python: scroller 'X'",
      'python: animate every 30 ms',
      '  scroll frame 0',
      'd.scrollAsync("X", 30) = 0',
      '  scroll frame 1',
      'python: async_stop',
      'event 6 1',
      '-- bad delays',
      'd.scrollAsync("A", 0) = -1001',
      'd.scroll("A", -1) = -1001',
      'd.print("AB", 0) = -1001',
      "d.printCharAsync('A', -1) = -1001",
      'd.animate(wide, 0, 5) = -1001',
      '-- a blocking scroll waits for the async one, then runs here',
      "python: scroller 'A'",
      'python: animate every 30 ms',
      '  scroll frame 0',
      'd.scrollAsync("A", 30) = 0',
      'sleep 10',
      '  scroll frame 1',
      'sleep 10',
      'python: async_stop',
      'event 6 1',
      "python: scroller 'B'",
      'python: stop',
      '  scroll frame 0',
      'sleep 20',
      '  scroll frame 1',
      'sleep 20',
      'event 6 1',
      'd.scroll("B", 20) = 0',
      '-- print a string, a character at a time, then a blank',
      'python: stop',
      "  char 'A'",
      'sleep 100',
      "  char 'B'",
      'sleep 100',
      "  char ' '",
      'sleep 100',
      'event 6 1',
      'd.print("AB", 100) = 0',
      '-- print one character: shown at once, nothing runs',
      'python: stop',
      "  char 'Z'",
      'd.print("Z") = 0',
      'python: stop',
      "  char 'Y'",
      "d.printChar('Y') = 0",
      'python: animate every 70 ms',
      "  char 'X'",
      "d.printCharAsync('X', 70) = 0",
      'python: async_stop',
      'event 6 1',
      '-- print an image at (1, 0) with alpha, held 200 ms, async',
      'python: stop',
      'python: animate every 200 ms',
      '  .#.../..#../.##../..#../.#...',
      'd.printAsync(narrow, 1, 0, 1, 200) = 0',
      'python: async_stop',
      'event 6 1',
      '-- print an image with no delay: pasted, nothing runs',
      'python: stop',
      'd.print(narrow, 3) = 0',
      '-- scroll a 2-wide image right to left, blocking',
      'python: stop',
      '  ...../...../...../...../.....',
      'sleep 40',
      '  ....#/...../....#/...../....#',
      'sleep 40',
      '  ...#./....#/...##/....#/...#.',
      'sleep 40',
      '  ..#../...#./..##./...#./..#..',
      'sleep 40',
      '  .#.../..#../.##../..#../.#...',
      'sleep 40',
      '  #..../.#.../##.../.#.../#....',
      'sleep 40',
      '  ...../#..../#..../#..../.....',
      'sleep 40',
      'event 6 1',
      'd.scroll(narrow, 40) = 0',
      '-- scroll it left to right, stride 2, async',
      'python: animate every 40 ms',
      '  ...../...../...../...../.....',
      'd.scrollAsync(narrow, 40, 2) = 0',
      '  #..../.#.../##.../.#.../#....',
      '  ..#../...#./..##./...#./..#..',
      '  ....#/...../....#/...../....#',
      'python: async_stop',
      'event 6 1',
      '-- animate a 10-wide image 5 columns at a time, blocking, cleared at the end',
      'python: stop',
      '  #..../.#.../..#../...#./....#',
      'sleep 200',
      '  ....#/...#./..#../.#.../#....',
      'sleep 200',
      'event 6 1',
      'd.animate(wide, 200, 5) = 0',
      '-- animate from column 3, a column at a time, not cleared: what was shown moves left with it',
      'python: stop',
      'd.print(narrow) = 0',
      'python: stop',
      '  ...#./#...#/#..../#..../.....',
      'sleep 10',
      '  ..#../...#./....#/...../.....',
      'sleep 10',
      '  .#.../..#../...#./....#/.....',
      'sleep 10',
      '  #..../.#.../..#../...#./....#',
      'sleep 10',
      '  ...../#..../.#.../..#../...##',
      'sleep 10',
      '  ...../...../#..../.#..#/..##.',
      'sleep 10',
      '  ...../...../....#/#..#./.##..',
      'sleep 10',
      '  ...../....#/...#./..#../##...',
      'sleep 10',
      '  ....#/...#./..#../.#.../#....',
      'sleep 10',
      'event 6 1',
      'd.animate(wide, 10, 1, 3, 0) = 0',
      '-- stopAnimation ends an async animation and clears the display',
      'python: animate every 100 ms',
      '  #..../.#.../..#../...#./....#',
      'd.animateAsync(wide, 100, 5) = 0',
      'python: stop',
      'event 6 1',
      '  ...../...../...../...../.....',
      "python: scroller 'OK'",
      'python: animate every 10 ms',
      '  scroll frame 0',
      'd.scrollAsync("OK", 10) = 0',
      "-- Python takes the display: CODAL's animation ends",
      'python: stop',
      'event 6 1',
      'python: animate every 10 ms',
      "  char 'P'",
      'd.printAsync("PY", 10) = 0',
      "  char 'Y'",
      '-- stopAnimation from another fiber ends a blocking scroll',
      'python: stop',
      'event 6 1',
      "python: scroller 'ABC'",
      'python: stop',
      '  scroll frame 0',
      'sleep 10',
      'python: stop',
      'event 6 1',
      'd.scroll("ABC", 10) = 0',
      "python: scroller 'D'",
      'python: animate every 10 ms',
      '  scroll frame 0',
      'd.scrollAsync("D", 10) = 0',
    ])
  })

  test("runs CODAL's display on the LED matrix and CODAL's buttons, in the firmware's files", () => {
    expect(run('display-esp', 'esp32c3', ['spotpear_display.cpp', 'spotpear_buttons.c'])).toEqual([
      '-- nothing on the screen before the first call',
      '-- scrollAsync',
      'matrix start shown=1',
      'r=0',
      'busy=-1006',
      'busy=-1006',
      '120 ms: .....|.....|.....|.....|.....',
      '160 ms: ....#|.....|.....|.....|....#',
      '200 ms: ...##|....#|....#|....#|...##',
      '240 ms: ..###|...#.|...#.|...#.|..###',
      '280 ms: .###.|..#..|..#..|..#..|.###.',
      '320 ms: ###..|.#...|.#...|.#...|###..',
      '360 ms: ##...|#....|#....|#....|##...',
      '400 ms: #....|.....|.....|.....|#....',
      '440 ms: .....|.....|.....|.....|.....',
      'event_fire(7, 1)',
      '-- print a string, blocking: a character per delay, then blank',
      '760 ms: .##..|#..#.|####.|#..#.|#..#.',
      '840 ms: ###..|#..#.|###..|#..#.|###..',
      '920 ms: .....|.....|.....|.....|.....',
      'event_fire(7, 1)',
      'r=0',
      '-- printChar, a single character and print(char): shown at once and kept',
      'r=0',
      'r=0',
      '1040 ms: ###..|...#.|.##..|#....|####.',
      '-- an image with alpha over what is shown, then the bad delays',
      'r=0',
      '1080 ms: ###..|.#.#.|.##..|##.#.|####.',
      'bad=-1001 -1001 -1001 -1001',
      '-- the image, brightness, greyscale, rotation',
      '1120 ms: #...#|.....|.....|.....|.....',
      '1160 ms: 8...8|.....|.....|.....|.....',
      '1200 ms: #...4|.....|.....|.....|.....',
      '1240 ms: ....#|.....|.....|.....|....4',
      'brightness=255 mode=1 rotation=1 pixel=64',
      '-- disable, enable',
      'matrix shown=0',
      'enabled=0',
      'matrix shown=1',
      '-- scroll an image, blocking',
      '1280 ms: .....|.....|.....|.....|.....',
      '1320 ms: ...#.|...#.|...#.|...#.|...#.',
      '1360 ms: .#...|.#...|.#...|.#...|.#...',
      'event_fire(7, 1)',
      '1400 ms: .....|.....|.....|.....|.....',
      'r=0',
      '-- animate 2 frames, then cleared',
      '1440 ms: #....|.....|.....|.....|.....',
      '1480 ms: ....#|.....|.....|.....|.....',
      'event_fire(7, 1)',
      '1520 ms: .....|.....|.....|.....|.....',
      'r=0',
      '-- stopAnimation mid-scroll',
      '1560 ms: ....#|....#|....#|....#|....#',
      '1600 ms: ...#.|...#.|...##|...#.|...#.',
      '1640 ms: ..#..|..#..|..###|..#..|..#..',
      'event_fire(7, 1)',
      '1680 ms: .....|.....|.....|.....|.....',
      'free=0',
      '1720 ms: #.#..|.#...|#.#..|.....|.....',
      "-- buttons: the board's, polled from the first use",
      'board buttons',
      'gpio 8 in, pull 2',
      'poll timer 1',
      'gpio 10 in, pull 2',
      'A=0 B=0',
      '-- a click with a bounce',
      'event_fire(1, 1)',
      'A=1',
      'event_fire(1, 2)',
      'event_fire(1, 3)',
      'A=0 was=1 was=0',
      '-- held: hold, then a long click',
      'event_fire(2, 1)',
      'event_fire(2, 5)',
      'event_fire(2, 2)',
      'event_fire(2, 4)',
      '-- A+B once something listens to it',
      'event_fire(1, 1)',
      'event_fire(2, 1)',
      'event_fire(3, 1)',
      'AB=1',
      'event_fire(1, 2)',
      'event_fire(3, 2)',
      'event_fire(3, 3)',
      'event_fire(2, 2)',
      'AB was=1',
      '-- a button on a pin, active low',
      'gpio(2)',
      'gpio 4 in, pull 2',
      'event_fire(102, 1)',
      'event_fire(102, 2)',
      'event_fire(102, 3)',
      '-- no logo on this board',
      'raise: the touch logo: not on this board',
    ])
  })
})
