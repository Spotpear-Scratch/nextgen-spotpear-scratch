/// <reference types="vitest/config" />
import dts from 'unplugin-dts/vite'
import { defineConfig } from 'vite'
import packageJson from './package.json'

// Externalize all dependencies, peerDependencies, and optionalDependencies, but not devDependencies.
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
    // Keep identifiers (`Serial` / `SerialPort` class names are observable) and readable output; consumers minify.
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
      // The public types use the ambient Web Serial / Web Bluetooth declarations (`SerialOptions`,
      // `BluetoothDevice`, ...). Source-level `/// <reference types>` directives are dropped from the emitted
      // declarations, so put them on the entry file here; the two `@types` packages are runtime dependencies.
      beforeWriteFile: (filePath, content) =>
        filePath.endsWith('/index.d.ts')
          ? {
              content: `/// <reference types="w3c-web-serial" />\n/// <reference types="web-bluetooth" />\n${content}`,
            }
          : undefined,
    }),
  ],
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 30000,
    server: {
      deps: {
        // esptool-js ships ESM with extensionless relative imports; let Vite resolve them.
        inline: ['esptool-js'],
      },
    },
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
