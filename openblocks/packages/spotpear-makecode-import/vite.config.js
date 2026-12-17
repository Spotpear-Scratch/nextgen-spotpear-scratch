/// <reference types="vitest/config" />
import dts from 'unplugin-dts/vite'
import { defineConfig } from 'vite'
import packageJson from './package.json'

// Dependencies stay imports of dist: `typescript` in particular is loaded with `import()` only when an extension
// is imported, so the application that bundles this package puts the compiler in a chunk of its own.
const externalDeps = Object.keys(packageJson.dependencies).map((name) => new RegExp(`^${name}(?:/.*)?$`))

export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.ts',
      fileName: 'index',
      // ESM for the GUI, CommonJS for Node tools and Jest.
      formats: ['es', 'cjs'],
    },
    minify: false,
    rolldownOptions: {
      external: externalDeps,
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
