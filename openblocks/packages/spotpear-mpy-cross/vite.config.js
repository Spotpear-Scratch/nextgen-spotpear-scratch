/// <reference types="vitest/config" />
import dts from 'unplugin-dts/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.ts',
      fileName: 'index',
      formats: ['es'],
    },
    minify: false,
    rolldownOptions: {
      // wasm/ is shipped as it is (see wasm/load.mjs): dist/index.js imports ../wasm/load.mjs.
      external: [/\/wasm\/load\.mjs$/],
    },
  },
  plugins: [
    dts({
      insertTypesEntry: true,
      tsconfigPath: 'tsconfig.json',
    }),
  ],
  test: {
    environment: 'node',
    include: ['test/**/*.test.js'],
    testTimeout: 60000,
    reporters: ['default', 'junit', ...(process.env.GITHUB_ACTIONS === 'true' ? ['github-actions'] : [])],
    outputFile: {
      junit: 'test-results/junit.xml',
    },
  },
})
