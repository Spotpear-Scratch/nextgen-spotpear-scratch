// Builds a native C module for one of our ESP32 firmwares in Node, with the same code the browser runs
// (clang.wasm with the firmware's back end, mpy_ld in TypeScript).
//
// node --experimental-strip-types scripts/build-natmod.ts --clang-wasm clang-xtensa.wasm \
//   --headers spotpear-esp32s3-mp1.29.headers.tar.gz --firmware firmware/spotpear-esp32s3-mp1.29.json \
//   [--lib libextra.a] --module features1 --out build/ features1.c [more .c/.h files]
// The firmware's own libraries (compiler-rt's builtins) come from the header bundle; --lib adds more.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { parseArgs } from 'node:util'
import { createWasiClang } from '../src/clang.ts'
import { buildCModule, type NatmodFirmwareInfo } from '../src/natmod.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'clang-wasm': { type: 'string' },
    headers: { type: 'string' },
    firmware: { type: 'string' },
    lib: { type: 'string', multiple: true },
    module: { type: 'string' },
    out: { type: 'string' },
  },
})
const { 'clang-wasm': clangWasm, headers, firmware, module, out } = values
if (!clangWasm || !headers || !firmware || !module || !out || !positionals.length) {
  throw new Error(
    'usage: build-natmod.ts --clang-wasm F --headers F --firmware F.json [--lib F.a] --module NAME --out DIR FILE...',
  )
}

const clang = createWasiClang({
  wasm: () => Promise.resolve(readFileSync(clangWasm)),
  headers: () => Promise.resolve(readFileSync(headers)),
})
const sources = Object.fromEntries(positionals.map((f) => [basename(f), readFileSync(f, 'utf8')]))
const t0 = performance.now()
const r = await buildCModule({
  sources,
  module,
  firmware: JSON.parse(readFileSync(firmware, 'utf8')) as NatmodFirmwareInfo,
  clang,
  libraries: (values.lib ?? []).map((f) => ({ name: basename(f), data: readFileSync(f) })),
})
const ms = Math.round(performance.now() - t0)

mkdirSync(out, { recursive: true })
writeFileSync(join(out, `${module}.mpy`), r.mpy)
writeFileSync(join(out, `${module}.config.h`), r.config)
for (const [file, obj] of Object.entries(r.objects)) writeFileSync(join(out, file.replace(/\.c$/, '.o')), obj)
for (const w of r.warnings) console.warn(w)
if (r.libraryObjects.length) console.log(`from libraries: ${r.libraryObjects.join(', ')}`)
console.log(
  `${join(out, `${module}.mpy`)}: ${r.mpy.length} bytes (text ${r.textSize}, rodata ${r.rodataSize}, bss ${r.bssSize}), ${ms} ms`,
)
