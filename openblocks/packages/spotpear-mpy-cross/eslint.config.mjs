import { eslintConfigScratch } from 'eslint-config-scratch'
import { globalIgnores } from 'eslint/config'
import globals from 'globals'

export default eslintConfigScratch.defineConfig(
  eslintConfigScratch.recommended,
  {
    files: ['src/**'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['*', 'scripts/**', 'test/**'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['wasm/load.mjs'],
    languageOptions: {
      globals: globals.browser,
    },
  },
  globalIgnores([
    'coverage/**',
    'dist/**',
    'node_modules/**',
    'test-results/**',
    'test/fixtures/**',
    'wasm/mpy-cross-*',
  ]),
)
