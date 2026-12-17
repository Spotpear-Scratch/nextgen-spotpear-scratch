import { expect, test, vi } from 'vitest'

// Nothing of mpy-cross is loaded when the package is imported, only when a version is first used.
test('loads each WebAssembly build on first use', async () => {
  const load = await import('../wasm/load.mjs')
  const factories = {
    1.18: vi.fn(load.factories['1.18']),
    1.24: vi.fn(load.factories['1.24']),
    1.29: vi.fn(load.factories['1.29']),
  }
  const compileWasm = vi.fn(load.compileWasm)
  vi.doMock('../wasm/load.mjs', () => ({ ...load, factories, compileWasm }))
  const { compile } = await import('../src/index.ts')

  expect(factories['1.18']).not.toHaveBeenCalled()
  expect(compileWasm).not.toHaveBeenCalled()

  await compile('x = 1\n', { micropython: '1.18' })
  await compile('x = 2\n', { micropython: '1.18' })
  expect(factories['1.24']).not.toHaveBeenCalled()
  expect(factories['1.29']).not.toHaveBeenCalled()
  expect(compileWasm).toHaveBeenCalledTimes(1)
  expect(compileWasm.mock.calls[0][0].pathname).toMatch(/mpy-cross-1\.18\.wasm$/)
})
