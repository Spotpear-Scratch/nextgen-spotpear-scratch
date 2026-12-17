/**
 * `@spotpear/makecode-import`: a Microsoft MakeCode extension for the micro:bit -> a draft SpotPear block pack.
 * See README.MakeCode.md at the root of the repository.
 */
export { dependenciesOf, importExtension, ImportError, loadTypeScript, parsePxtJson } from './import-extension'
export { FetchError, fetchExtension, parseGitHubUrl } from './github'
export type { FetchedExtension, FetchOptions, GitHubRepo } from './github'
export { formatReport } from './report'
export type {
  CheckResult,
  EventFunction,
  ExtensionDependency,
  ExtensionFiles,
  ExtensionSource,
  FlaggedItem,
  ImportOptions,
  ImportReport,
  ImportResult,
  NativeFunction,
  NativeModule,
  PxtJson,
  TypeScriptModule,
} from './types'
