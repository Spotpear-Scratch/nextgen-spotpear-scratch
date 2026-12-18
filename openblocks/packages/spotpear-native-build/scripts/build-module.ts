// Builds an extension's C++ into a native module in Node, with the same code the browser runs.
//
// node --experimental-strip-types scripts/build-module.ts --clang-wasm clang.wasm \
//   --headers spotpear-microbit-abi1.headers.tar.gz --firmware firmware/spotpear-microbit-abi1.json \
//   --module pybit_infrared --out build/ ext/IR.cpp [more .cpp/.h files]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { parseArgs } from 'node:util'
import { buildNativeModule, type FirmwareInfo } from '../src/build.ts'
import { createWasiClang } from '../src/clang.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'clang-wasm': { type: 'string' },
    headers: { type: 'string' },
    firmware: { type: 'string' },
    module: { type: 'string' },
    out: { type: 'string' },
  },
})
const { 'clang-wasm': clangWasm, headers, firmware, module, out } = values
if (!clangWasm || !headers || !firmware || !module || !out || !positionals.length) {
  throw new Error(
    'usage: build-module.ts --clang-wasm F --headers F --firmware F.json --module NAME --out DIR FILE...',
  )
}

const clang = createWasiClang({
  wasm: () => Promise.resolve(readFileSync(clangWasm)),
  headers: () => Promise.resolve(readFileSync(headers)),
})
const cpp = Object.fromEntries(positionals.map((f) => [basename(f), readFileSync(f, 'utf8')]))
const t0 = performance.now()
const r = await buildNativeModule({
  cpp,
  module,
  firmware: JSON.parse(readFileSync(firmware, 'utf8')) as FirmwareInfo,
  clang,
})
const ms = Math.round(performance.now() - t0)

mkdirSync(out, { recursive: true })
writeFileSync(join(out, `${module}.mpy`), r.mpy)
// Each .cpp file's bridge unit as FILE.bridge.cpp, the glue as module.c, each object as FILE.o (module.c.o for the glue).
for (const [file, unit] of Object.entries(r.sources.units)) writeFileSync(join(out, `${file}.bridge.cpp`), unit)
writeFileSync(join(out, 'module.c'), r.sources.glue)
writeFileSync(join(out, `${module}.config.h`), r.sources.config)
for (const [file, obj] of Object.entries(r.objects)) writeFileSync(join(out, `${file}.o`), obj)
for (const w of r.warnings) console.warn(w)
console.log(`${module}: ${r.functions.map((f) => f.python).join(', ')}`)
console.log(`firmware symbols: ${r.externsUsed.join(', ')}`)
console.log(`${join(out, `${module}.mpy`)}: ${r.mpy.length} bytes (text ${r.textSize}, bss ${r.bssSize}), ${ms} ms`)
