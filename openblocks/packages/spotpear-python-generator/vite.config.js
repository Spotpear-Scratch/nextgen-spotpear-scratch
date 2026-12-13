/// <reference types="vitest/config" />
import dts from 'unplugin-dts/vite'
import { defineConfig } from 'vite'
import packageJson from './package.json'

// Externalize all dependencies, peerDependencies, and optionalDependencies, but not devDependencies.
// `blockly` is a peer dependency: `dist/index.js` keeps its `import ... from 'blockly/core'`.
const externalDeps = [
  ...Object.keys(packageJson.dependencies || {}),
  ...Object.keys(packageJson.peerDependencies || {}),
  ...Object.keys(packageJson.optionalDependencies || {}),
].map((name) => new RegExp(`^${name}(?:/.*)?$`))

export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.ts',
      fileName: 'index',
      formats: ['es'],
    },
    // Keep identifiers (the `PythonGenerator` class name is observable) and readable output; consumers minify.
    minify: false,
    rolldownOptions: {
      external: externalDeps,
    },
  },
  plugins: [
    // Generate TypeScript declaration files
    dts({
      insertTypesEntry: true,
      tsconfigPath: 'tsconfig.json',
    }),
  ],
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.js'],
    setupFiles: ['./test/setup.js'],
    testTimeout: 30000,
    reporters: [
      'default',

      // This is mainly interesting for reporting GHA test results on PRs through `publish-unit-test-result-action`,
      // but including it even outside of CI isn't expensive and might help catch configuration issues that would
      // otherwise lead to "CI only" problems.
      'junit',

      // The `github-actions` reporter is added by default if running in GHA, but not if reporters are customized.
      // For our purposes, it's somewhat redundant with `junit`, but it's kinda nice when looking at GHA output.
      ...(process.env.GITHUB_ACTIONS === 'true' ? ['github-actions'] : []),
    ],
    outputFile: {
      junit: 'test-results/junit.xml',
    },
  },
})
