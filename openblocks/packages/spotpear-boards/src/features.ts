/**
 * The feature vocabulary (docs/design-packs-and-capabilities.md section 5): the capabilities a board declares in
 * its manifest `features`, that a pack may require (`requires.features`) and that the badges render as glyphs.
 * Board manifests may also carry informational descriptors the firmware reports (`display-128x128`, `buttons-2`,
 * `pins-4`, `fat-vfs`); those never satisfy a requirement and have no glyph.
 */

/** Capability features, in the order the glyphs are rendered. */
export const FEATURES: readonly string[] = Object.freeze([
  'gpio',
  'pwm',
  'adc',
  'dac',
  'touch',
  'i2c',
  'i3c',
  'spi',
  'uart',
  'onewire',
  'i2s',
  'sd',
  'usb',
  'wifi',
  'ble',
  'display',
  'audio-out',
  'audio-in',
  'battery',
])

/** Bare words the firmware's `spotpear_board.info()["features"]` reports that are not capabilities. */
export const BOARD_INFO_FEATURES: readonly string[] = Object.freeze(['led', 'espnow', 'ota', 'assets'])

/**
 * An informational descriptor: a name with a hyphenated qualifier (`display-466x466`, `buttons-2`, `timers-5`,
 * `ble-direct`, `bootloader-cmd`, `littlefs-vfs`).
 */
export const INFORMATIONAL_FEATURE = /^[a-z][a-z0-9]*(?:-[a-z0-9.]+)+$/

/**
 * Whether a feature name is part of the capability vocabulary.
 * @param feature - a feature name
 * @returns true for `i2c`, false for `display-128x128`
 */
export const isCapabilityFeature = (feature: string): boolean => FEATURES.includes(feature)

/**
 * Whether a manifest may list a feature: a capability, a known informational word or a hyphenated descriptor.
 * @param feature - a feature name
 * @returns true when the validator accepts it
 */
export const isBoardFeature = (feature: string): boolean =>
  isCapabilityFeature(feature) || BOARD_INFO_FEATURES.includes(feature) || INFORMATIONAL_FEATURE.test(feature)

/**
 * The capability features of a list (manifest `features` or the board's live `info()` list), in vocabulary
 * order, without duplicates.
 * @param features - any feature names
 * @returns the capability subset
 */
export const capabilityFeaturesOf = (features: readonly string[] | null | undefined): string[] =>
  FEATURES.filter((feature) => (features ?? []).includes(feature))
