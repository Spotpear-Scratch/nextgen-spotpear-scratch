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
    files: ['*', 'scripts/**'], // package root and the build scripts
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['test/**'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      // The tests spell out `${...}` template placeholders as plain strings on purpose.
      'no-template-curly-in-string': 'off',
    },
  },
  globalIgnores(['coverage/**', 'dist/**', 'node_modules/**', 'test-results/**', 'test/fixtures/**']),
)
