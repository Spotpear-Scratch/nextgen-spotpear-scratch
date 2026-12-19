/**
 * `@spotpear/makecode-import`: a Microsoft MakeCode extension for the micro:bit -> a draft SpotPear block pack.
 * See README.MakeCode.md at the root of the repository.
 */
export { dependenciesOf, importExtension, ImportError, loadTypeScript, parsePxtJson } from './import-extension'
export { importFromGitHub } from './dependencies'
export type { ImportedFromGitHub, ImportFromGitHubOptions } from './dependencies'
export { FetchError, fetchExtension, parseGitHubUrl } from './github'
export type { FetchedExtension, FetchOptions, GitHubRepo } from './github'
export { ESP32_BOARDS } from './esp32'
export { formatReport } from './report'
export type {
  CheckResult,
  DependencyPack,
  EventFunction,
  ExtensionDependency,
  ExtensionFiles,
  ExtensionSource,
  FlaggedItem,
  ImportOptions,
  ImportProgress,
  ImportReport,
  ImportResult,
  NativeFunction,
  NativeModule,
  PxtJson,
  TargetReport,
  TypeScriptModule,
} from './types'
