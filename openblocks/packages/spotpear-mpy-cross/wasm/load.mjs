// Loads the WebAssembly builds of mpy-cross (built by scripts/build-wasm.sh; this file is not generated).
//
// Plain JavaScript beside the builds, outside the Vite bundle: a bundler that builds an app with this
// package sees the literal `import()` and `new URL(..., import.meta.url)` calls here, and emits each
// build as its own lazily loaded chunk and asset.

/** The Emscripten module factory of each version. */
export const factories = {
  1.18: () => import('./mpy-cross-1.18.mjs').then((m) => m.default),
  1.24: () => import('./mpy-cross-1.24.mjs').then((m) => m.default),
  1.29: () => import('./mpy-cross-1.29.mjs').then((m) => m.default),
}

/** Where the .wasm file of each version is. */
export const wasmUrls = {
  1.18: () => new URL('./mpy-cross-1.18.wasm', import.meta.url),
  1.24: () => new URL('./mpy-cross-1.24.wasm', import.meta.url),
  1.29: () => new URL('./mpy-cross-1.29.wasm', import.meta.url),
}

/**
 * Compile the .wasm file at a URL: fetched in browsers, read from the file system in Node.
 * @param {URL} url the file
 * @returns {Promise<WebAssembly.Module>} the compiled module
 */
export async function compileWasm(url) {
  if (url.protocol === 'file:') {
    const { readFile } = await import(/* webpackIgnore: true */ /* @vite-ignore */ 'node:fs/promises')
    return WebAssembly.compile(await readFile(url))
  }
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`mpy-cross: cannot load ${url.href}: HTTP ${response.status}`)
  }
  return WebAssembly.compile(await response.arrayBuffer())
}
