# @spotpear/mpy-cross

MicroPython's `mpy-cross` compiled to WebAssembly, so the editor can turn Python into `.mpy` files in
the browser (and in Node), for the three MicroPython versions our boards run:

| `micropython` | Boards                                              | Source                                        | `.mpy` | Native code                                            |
| ------------- | --------------------------------------------------- | --------------------------------------------- | ------ | ------------------------------------------------------ |
| `1.18`        | micro:bit V2 (MicroPython for micro:bit v2.1.2)     | micropython v1.18 (`da4b38e`)                 | 5      | `armv7em` (the micro:bit firmware refuses `armv7emsp`) |
| `1.24`        | SpotPear ESP32 boards on older firmware             | lv_micropython `acfeb7b` (MicroPython 1.24.1) | 6.3    | `rv32imc` (C3), `xtensawin` (S3)                       |
| `1.29`        | SpotPear ESP32 boards (1.29 and the master preview) | micropython v1.29.0 (`0fd6c57`)               | 6.3    | `rv32imc` (C3), `xtensawin` (S3)                       |

The output is byte for byte what the native `mpy-cross` of the same version writes with the same options
(`test/byte-identity.test.js`).

1.24 and 1.29 both write `.mpy` version 6.3, which both firmwares load, so the `.mpy` version a board reports
cannot choose between them; the board's MicroPython version (`sys.implementation.version`) does. 1.29 compiles
what 1.24 rejects (template strings, float constants folded by `const()`), so a board on 1.24 firmware needs
the 1.24 build.

The firmware's MicroPython master preview (1.30.0-preview, `board-firmware/Makefile`) also loads `.mpy` 6.3 with
the same native-code ABI, and takes 1.29's files as they are; the editor gives it the 1.29 build. Master's own
`mpy-cross` compiles a little more (positional-only parameters, PEP 570) and names internal arguments differently in
the code info; nothing the editor generates needs that.

## Use

```js
import { compile, MpyCrossError } from '@spotpear/mpy-cross'

const { mpy } = await compile(source, { micropython: '1.18', file: 'ir.py', march: 'armv7em' })

try {
  await compile('def (:\n', { micropython: '1.24' })
} catch (e) {
  if (e instanceof MpyCrossError) console.log(e.kind, e.line, e.message) // SyntaxError 1 "SyntaxError on line 1: invalid syntax"
}
```

`compile(source, options)` takes the source as text or UTF-8 bytes and resolves to `{ mpy, stderr }`.

| Option        | mpy-cross                                                               | Default    |
| ------------- | ----------------------------------------------------------------------- | ---------- |
| `micropython` | which build: `'1.18'`, `'1.24'` or `'1.29'`                             | required   |
| `file`        | `-s`: the source name stored in the `.mpy` file and used in messages    | `main.py`  |
| `march`       | `-march`: native code architecture (`NATIVE_ARCHS[version]` lists them) | none       |
| `emit`        | `-X emit=`: `bytecode`, `native` or `viper` for undecorated functions   | `bytecode` |
| `optimize`    | `-O`: 0–3                                                               | 0          |

- A source that does not compile rejects with an `MpyCrossError`: `kind` is the Python exception
  (`SyntaxError`, `IndentationError`, `ViperTypeError`, `MemoryError`, ...), `line` the line it names,
  `stderr` the full message.
- Options mpy-cross does not have (an architecture missing from that version, `native`/`viper` without
  `march`, an unknown version) reject with a plain `Error` before anything is loaded.
- Native code (`@micropython.native`, `@micropython.viper`, or `emit`) needs `march`. The native 1.18
  `mpy-cross` falls back to its host's architecture (x64 on a PC) when `march` is missing; the WebAssembly
  one has no host architecture and reports `SyntaxError: invalid arch`, as 1.24 and 1.29 do.
- 1.29's `mpy-cross` also takes `-march=rv64imc` (without an emitter for it), `debug` (a text listing instead of
  a `.mpy` file) and `host`; `NATIVE_ARCHS['1.29']` leaves them out.
- `preload(version)` loads a build ahead of the first compile.

### Loading

Importing the package loads nothing but a few kilobytes of JavaScript. The first compile for a version
loads that version's Emscripten module (`wasm/mpy-cross-<version>.mjs`) and `.wasm` file; the compiled
WebAssembly module is kept, and each compile runs in a fresh instance of it (a few milliseconds), so
no state carries over from one compile to the next.

`wasm/load.mjs` holds the `import()` and `new URL('./mpy-cross-<version>.wasm', import.meta.url)` calls and is
not bundled into `dist/`, so the app's bundler (webpack 5 in scratch-gui) sees them: each Emscripten
module becomes its own lazily loaded chunk and each `.wasm` file an asset. In Node the `.wasm` file is
read from disk.

| File                             | Size   | gzip   |
| -------------------------------- | ------ | ------ |
| `mpy-cross-1.18.wasm`            | 262 kB | 101 kB |
| `mpy-cross-1.24.wasm`            | 312 kB | 115 kB |
| `mpy-cross-1.29.wasm`            | 338 kB | 129 kB |
| `mpy-cross-<version>.mjs` (each) | 54 kB  | 15 kB  |

The builds use WebAssembly exception handling for `setjmp`/`longjmp` (Chrome 95, Firefox 100,
Safari 15.2 and later; Node 17 and later).

## The WebAssembly builds

The built files are committed in `wasm/`, with `wasm/SHA256SUMS` and `wasm/BUILD-INFO.txt` (compiler and
source versions). The build needs the Emscripten SDK (a 300 MB download) and git access to both MicroPython repositories (micropython and lv_micropython); committing the result keeps
`npm run build` and the editor's CI free of that toolchain, and the files change only when a pin
changes. The build is reproducible: from fresh clones in another directory it gives the same bytes.

```sh
npm run build:wasm     # scripts/build-wasm.sh [work dir]: rebuild wasm/ from the pins
npm run check:wasm     # wasm/ matches wasm/SHA256SUMS
```

`scripts/build-wasm.sh` pins everything:

- **Emscripten SDK 7.0.5**, installed in `~/.cache/spotpear/emsdk` (or `EMSDK_DIR`) if missing.
- **MicroPython v1.18** (`da4b38e7562dfa451917f9d7f344a7f26de8c7bd`, the `lib/micropython` of
  micropython-microbit-v2 v2.1.2), **lv_micropython** `acfeb7b7ead9eedc636d2d82c8a8d9908ea5ffac` (MicroPython
  1.24.1, what our ESP32 firmware was built from before 1.29) and **MicroPython v1.29.0**
  (`0fd6c573ea815774668bbb16b8e197c8822368b2`), each fetched shallow into the work directory
  (default `~/.cache/spotpear/mpy-cross-wasm`). `JOBS` sets make's parallel jobs.
- Neither our micro:bit firmware patch (`tools/makecode-import/firmware/`) nor the ESP32 patches
  (`board-firmware/patches/`) touch `py/` or `mpy-cross/`, so mpy-cross is built from unpatched sources.

It builds each version with MicroPython's own `mpy-cross` Makefile and `CC=emcc` (`-Oz -flto`), from a
copy of `mpy-cross/` whose `gccollect.c` is replaced by `scripts/gccollect-wasm.c`: a garbage collector
that never collects, since a conservative stack scan cannot see pointers held in WebAssembly locals.
`src/index.ts` therefore gives each compile a heap of 16 bytes per byte of source (at least 1 MiB, at
most 192 MiB); a compile needs up to 7.

## Tests

`npm test` runs, in Node:

- `test/byte-identity.test.js`: the 65 cases of `test/fixtures/cases.json` (bytecode, native and viper;
  `armv7em`, `rv32imc`, `xtensawin`; `-O2`/`-O3`; the PoC IR decoders, the Pybit pack, the board-firmware
  modules, a constants file and a file only 1.29 compiles) against `test/fixtures/expected/`: the `.mpy` files, or error messages,
  of the native `mpy-cross` of the same version.
- `test/compile.test.js`: headers, options, errors, parallel compiles, a large source.
- `test/lazy.test.js`: nothing is loaded before the first compile, and each `.wasm` file once.

`npm run fixtures` (`scripts/make-fixtures.mjs`) rewrites `test/fixtures/expected/` with native
`mpy-cross` programs built from the same pinned trees (run `build:wasm` first), or with the programs named
by `MPY_CROSS_1_18`, `MPY_CROSS_1_24` and `MPY_CROSS_1_29`. The native programs use `setjmp` for MicroPython's non-local
returns, as the WebAssembly builds do: MicroPython 1.18's x86-64 version crashes on any Python error when
built by current GCC. This changes no `.mpy` file; the committed fixtures are also what the existing
native programs of `board-firmware` and the micro:bit PoC write.
