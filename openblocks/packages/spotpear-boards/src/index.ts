/*
 * @spotpear/boards
 *
 * Board manifests for the SpotPear Scratch editor. A board is a folder with a `manifest.json` (identity,
 * connection, firmware, Python module), a `blocks.json` (categories, blocks with Python templates, hat blocks)
 * and an `icon.svg`. This package bundles the boards under `boards/`, validates manifests loaded at runtime and
 * converts a board's data into what the editor's layers consume:
 *
 *   toDeviceInfo(manifest, blocks)          the VM device's getInfo()
 *   toFirmwareDescriptor(manifest, baseUrl) the flasher's image list
 *   toScratchBlockDefinitions(blocks)       hat blocks and shadows the GUI defines on scratch-blocks
 *   toHatToolboxXml(blocks)                 the Events category of the upload-mode toolbox
 *   parseTemplate(template)                 the `${...}` syntax the Python generator executes
 *
 * Boards share blocks through block sets (`boards/common/blocks.json`): `validateBlocks` splices every
 * `{"include": "<set>:<category>"}` reference in, so consumers only ever see resolved catalogues.
 */
export { BOUNDED_NUMBER_TYPES, boundedNumberType, type BoundedNumberType } from './argument-types'
export { assertBlockSet, getBundledBlockSet, hasIncludes, loadBundledBlockSets } from './block-sets'
export {
  EXTENSION_SOURCE_PREFIX,
  USER_SOURCE,
  makeCodeSettingValues,
  resolveBoardSettings,
  settingModules,
  settingTexts,
  settingsToApply,
  settingsToStore,
  type ResolvedSetting,
  type SettingNotice,
  type SettingRequest,
  type SettingToApply,
  type StoredSetting,
} from './board-settings'
export { getBundledBoard, loadBundledBoards, svgDataUrl } from './bundled'
export {
  type BlockMatch,
  boardOfOpcode,
  boardOpcodes,
  hatPrefix,
  markOtherBoards,
  matchingBlocks,
  menuShadowOpcode,
  movePinValue,
  type OtherBoard,
  otherBoardReason,
  type SwitchSide,
} from './board-switch'
export { getBundledPack, loadBundledPacks } from './bundled-packs'
export { getBundledKit, loadBundledKits } from './bundled-kits'
export {
  COMPARE_SENTENCES,
  compareVariants,
  formatBytes,
  type CompareCell,
  type CompareOptions,
  type CompareRow,
  type CompareStatus,
  type KitPinUse,
  type KitUses,
  type VariantComparison,
} from './compare-variants'
export {
  assertKit,
  kitDiagram,
  kitReferenceProblems,
  kitUses,
  KIT_VERSION,
  localizeKit,
  validateKit,
  type BundledKit,
  type KitBoard,
  type KitCatalogue,
  type KitDefinition,
  type KitPackSource,
  type KitPart,
  type KitPlug,
  type KitTexts,
} from './kits'
export {
  BADGE_FIELD,
  BADGE_SIZE,
  BADGE_TEXT,
  badgeDataUrl,
  badgeImageField,
  badgeStateOf,
  badgeSvg,
  CAPABILITY_STATES,
  type CapabilityState,
  GLYPH_FIELD_PREFIX,
  glyphImageFields,
  withCapabilityFields,
} from './badges'
export {
  type ApiState,
  type BlockCapability,
  type BlockOrigin,
  blockTooltip,
  type CallCheck,
  type CapabilityInput,
  type CapabilityPack,
  type CapabilityReason,
  type CapabilityReport,
  checkCapabilities,
  describeState,
  missingOpcodes,
  type PackCapability,
  type PeripheralCapability,
  peripheralState,
  type ProbeResult,
  worstState,
} from './capabilities'
export {
  BOARD_INFO_FEATURES,
  capabilityFeaturesOf,
  FEATURES,
  INFORMATIONAL_FEATURE,
  isBoardFeature,
  isCapabilityFeature,
} from './features'
export { FEATURE_GLYPHS, featureGlyph, featureGlyphDataUrl } from './glyphs'
export {
  assertBoardApi,
  auditBlocks,
  EXTERNAL_MODULES,
  formatProblems,
  moduleFromPython,
  PYTHON_BUILTIN_FUNCTIONS,
  validateBoardApi,
  type AuditOptions,
  type Problem,
  type ProblemKind,
} from './api-audit'
export {
  extractBlockCalls,
  extractCalls,
  parseParameterList,
  PYTHON_KEYWORDS,
  scanPython,
  scanTemplate,
  splitArguments,
  type Call,
  type DefinedFunction,
  type ScopeNames,
} from './template-calls'
export {
  API_SPEC,
  apiSatisfies,
  assertPack,
  assertPackIndex,
  clashingCategoryIds,
  DRIVER_FILE,
  driverModuleName,
  packAppliesToBoard,
  validatePack,
  validatePackIndex,
  validatePackTranslation,
} from './validate-pack'
export {
  engineItems,
  manifestEngines,
  pinMenuText,
  projectPlaceholder,
  resolveMenuItems,
  toDeviceInfo,
  type ExistingEngine,
  toFirmwareDescriptor,
  toLibraryInfo,
  toLinkDescriptor,
  vmArgumentType,
  type DeviceArgumentInfo,
  type DeviceBlockInfo,
  type DeviceCategoryInfo,
  type DeviceMenuInfo,
  type FirmwareAlternativeDescriptor,
  type FirmwareDescriptor,
  type LinkDescriptor,
} from './device-info'
export {
  computePinPlan,
  engineLabel,
  planIssueText,
  planMeta,
  type PinPlan,
  type PlanBlock,
  type PlanBlockMeta,
  type PlanClaim,
  type PlanEngine,
} from './pin-plan'
export { manifestFolder, resolveManifestUrls, resolveUrl } from './resolve-urls'
export {
  MATRIX16X16_DEFINITION,
  toHatToolboxXml,
  toScratchBlockDefinitions,
  type ScratchBlockDefinition,
  type ScratchBlockDefinitionOptions,
} from './scratch-blocks'
export {
  parseTemplate,
  TEMPLATE_FILTERS,
  templateArgumentNames,
  TemplateSyntaxError,
  type PlaceholderSegment,
  type PlaceholderSource,
  type TemplateFilter,
  type TemplateSegment,
  type TextSegment,
} from './template'
export {
  BOARD_STATUSES,
  MANIFEST_VERSION,
  PACK_FEATURES,
  PACK_VERSION,
  PACKS_INDEX_VERSION,
  PY_ORDER_NAMES,
  PYTHON_BUILTINS,
  type BlockPack,
  type BlockSet,
  type BoardApi,
  type BoardApiFunction,
  type BoardApiModule,
  type BundledPack,
  type PackBus,
  type PackIdRegister,
  type PackIndex,
  type PackPeripheral,
  type PackRequires,
  type PackTarget,
  type BoardArgument,
  type BoardArgumentType,
  type BoardBlock,
  type BoardBlockInclude,
  type BoardBlockPython,
  type BoardBlocks,
  type BoardBlocksSource,
  type BoardBlockType,
  type BoardBuses,
  type BoardCategory,
  type BoardCategoryInclude,
  type BoardCategorySource,
  type BoardConnection,
  type BoardDisplay,
  type BoardFirmware,
  type BoardHatPython,
  type BoardI2cBus,
  type BoardManifest,
  type BoardMenu,
  type BoardMenuItem,
  type BoardPin,
  type BoardSetting,
  type BoardSettingOption,
  type BoardSettingRaw,
  type BoardVariant,
  VARIANT_FACTS,
  type VariantFacts,
  type VariantLack,
  type BoardProbe,
  type BoardProgramMode,
  type BoardPython,
  type BoardStatus,
  type BoardTransport,
  type BundledBoard,
  type FirmwareAlternative,
  type FirmwareImage,
  type HatKind,
  type PyOrderName,
  type PythonBuiltin,
  type ValidationError,
  type ValidationResult,
} from './types'
export { assertBlocks, validateBlocks, type ValidateBlocksOptions } from './resolve-blocks'
export { assertManifest, validateManifest } from './validate-manifest'
export { boardVariant, boardVariants, variantOfBanner, withVariant, withVariantApi } from './variants'
export { BoardValidationError } from './validation'
export {
  EDITOR_FORMAT,
  applyRules,
  assertUpgrades,
  projectVersions,
  stampProject,
  stampSprite,
  upgradeProject,
  upgradeSprite,
} from './upgrades'
export type { AppliedStep, UpgradeBoard, UpgradeFile, UpgradeReport, UpgradeRule, UpgradeStep } from './upgrades'
export {
  deviceInfoTexts,
  hasWords,
  hatTexts,
  makeTranslator,
  sameArguments,
  translateDeviceInfo,
  type TextPack,
} from './l10n'
export * from './wiring/index'
