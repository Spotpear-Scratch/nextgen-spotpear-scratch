/**
 * Prepares the driver importer's board check (run.sh): for each curated pack, the files an upload from the editor
 * would put in /lib (the fetched driver from the cache, sha256 checked, and our compatibility layer, compiled with
 * mpy-cross for the board), the fake devices, and two scripts around the pack's generated fixture program
 * (spotpear-python-generator/test/fixtures/packs/<id>.expected.py): fake.py runs it against fake devices,
 * real.py on the board's real I2C bus, where no sensor is attached.
 *
 *   node prepare.mjs <out dir> [id ...]
 * The cache is filled by update-packs.sh (~/.cache/spotpear/driver-import/files/<sha256>/file.py).
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OPENBLOCKS = path.resolve(HERE, '../../../openblocks')
const { compile } = await import(path.join(OPENBLOCKS, 'packages/spotpear-mpy-cross/dist/index.js'))
const CACHE = path.join(os.homedir(), '.cache/spotpear/driver-import/files')
const PACKS = path.join(OPENBLOCKS, 'packages/spotpear-boards/packs')
const COMPAT = path.join(OPENBLOCKS, 'packages/spotpear-boards/compat')
const FIXTURES = path.join(OPENBLOCKS, 'packages/spotpear-python-generator/test/fixtures/packs')
const TARGET = { micropython: '1.29', march: 'rv32imc' } // the C3 MiniTV

/** What fake.py sets up before the program and reports after it, per pack. */
const FAKES = {
  'drv-bme280': { setup: 'fakebus.setup({0x76: fakebus.bme280()})', report: '' },
  'drv-vl53l0x': { setup: 'fakebus.setup({0x29: fakebus.vl53l0x()})', report: '' },
  'drv-sht3x': {
    setup: 'sht = fakebus.SHT3x()\nfakebus.setup({0x44: sht})',
    report: 'print("heater on:", sht.heater, "commands:", " ".join("%04x" % c for c in sht.commands))',
  },
  'drv-dht': {
    setup:
      'fakebus.setup({})\n' +
      '# DHT22: 50.0 %, 25.0 °C; DHT11: 41 %, 23 °C\n' +
      'fakebus.DHT_READINGS[:] = [bytes((0x01, 0xF4, 0x00, 0xFA, 0xEF)), bytes((41, 0, 23, 0, 64))]',
    report: '',
  },
  'drv-ssd1306': {
    setup: 'oled = fakebus.SSD1306()\nfakebus.setup({0x3C: oled})',
    report: [
      'import hashlib, binascii',
      'buf = G["_oled_1"].panel.buffer',
      'lit = lambda x, y: (buf[(y >> 3) * 128 + x] >> (y & 7)) & 1',
      'print("commands sent:", oled.commands, "pixel bytes sent:", oled.data)',
      'print("lit pixels:", sum(bin(b).count("1") for b in buf))',
      'print("rectangle (10,5):", lit(10, 5), "line end (127,63):", lit(127, 63), "line middle (64,32):", lit(64, 32), "empty (100,10):", lit(100, 10))',
      'print("frame sha256:", binascii.hexlify(hashlib.sha256(bytes(buf)).digest()).decode())',
      'print("drawing blocks back on the board screen:", spotpear._canvas is not G["_oled_1"].canvas)',
    ].join('\n'),
  },
}

const out = path.resolve(process.argv[2] ?? '')
const ids = process.argv.slice(3).length ? process.argv.slice(3) : Object.keys(FAKES)
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')

const compileTo = async (text, file, dest) => {
  const { mpy } = await compile(text, { ...TARGET, file })
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.writeFileSync(dest, mpy)
}

for (const id of ids) {
  const pack = JSON.parse(fs.readFileSync(path.join(PACKS, id, 'pack.json'), 'utf8'))
  const dir = path.join(out, id)
  fs.rmSync(dir, { recursive: true, force: true })
  const lib = path.join(dir, 'lib')
  for (const source of pack.fetch.sources) {
    for (const file of source.files) {
      const cached = path.join(CACHE, file.sha256, 'file.py')
      const bytes = fs.readFileSync(cached)
      if (sha256(bytes) !== file.sha256) throw new Error(`${cached}: sha256 does not match`)
      await compileTo(bytes.toString('utf8'), file.as, path.join(lib, file.as.replace(/\.py$/, '.mpy')))
    }
  }
  for (const name of [...pack.fetch.compat, 'fakebus']) {
    const src = name === 'fakebus' ? path.join(HERE, 'fakebus.py') : path.join(COMPAT, `${name}.py`)
    await compileTo(fs.readFileSync(src, 'utf8'), `${name}.py`, path.join(lib, `${name}.mpy`))
  }
  // The program as the editor generates it, without init_display(): the board's own main.py set the screen up
  // already, and setting it up a second time only costs memory.
  const program = fs
    .readFileSync(path.join(FIXTURES, `${id}.expected.py`), 'utf8')
    .replace(/^init_display\(\)\n/m, '')
  const run = (setup, report) =>
    [
      'import gc, spotpear',
      setup,
      `PROGRAM = ${JSON.stringify(program)}`,
      'G = {"__name__": "__main__"}',
      'gc.collect()',
      'free = gc.mem_free()',
      'try:',
      '    exec(PROGRAM, G)',
      '    print("program ran to the end")',
      'except Exception as e:',
      '    print("program stopped:", repr(e))',
      report,
      'gc.collect()',
      'print("heap the program kept:", free - gc.mem_free())',
      '',
    ].join('\n')
  const fake = FAKES[id]
  fs.writeFileSync(
    path.join(dir, 'fake.py'),
    run(`import fakebus\n${fake.setup}`, `${fake.report}\nfakebus.restore()`),
  )
  if (id === 'drv-dht') {
    fs.writeFileSync(
      path.join(dir, 'fake-timeout.py'),
      run('import fakebus\nfakebus.setup({})\nfakebus.DHT_READINGS[:] = []', 'fakebus.restore()'),
    )
  }
  fs.writeFileSync(path.join(dir, 'real.py'), run('', 'print("I2C #1 scan:", spotpear.i2c(1).scan())'))
  console.log(`${id}: ${fs.readdirSync(lib, { recursive: true }).length} files in lib`)
}
