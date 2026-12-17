/*
 * @spotpear/device-link
 *
 * Talk to a MicroPython board (SpotPear) over Web Serial: pick a transport, own the port in a byte session,
 * drive the raw REPL with raw-paste uploads, probe the board, move files, and flash firmware with esptool-js.
 *
 *   import { requestPort, SerialSession, Repl, probe, uploadProgram } from '@spotpear/device-link'
 *   const session = await SerialSession.open(await requestPort())
 *   const repl = new Repl(session)
 *   console.log(await probe(repl))
 *   await uploadProgram(repl, 'print("hello")\n')
 */
export { type Clock, type VirtualClockOptions, realClock, sleep, VirtualClock } from './clock'
export {
  DEFAULT_SERIAL_OPTIONS,
  indexOfBytes,
  SerialSession,
  type SerialSessionOptions,
  type ReadPurpose,
  type SessionEvent,
  TimeoutError,
  toBytes,
} from './session'
export { type EnterRawOptions, type ExecOptions, type ExecResult, Repl, ReplError, type ReplOptions } from './repl'
export {
  type BoardInfo,
  boardInfoFromInfo,
  boardInfoFromUname,
  parseBuildDate,
  parseMachineVersion,
  parseUname,
  probe,
} from './probe'
export {
  base64ToBytes,
  bytesToBase64,
  DL_FLAT_PREAMBLE,
  DL_PREAMBLE,
  type FileEntry,
  Files,
  type FilesOptions,
  type FileStat,
  FlatFilesystemError,
  hexToBytes,
  type Statvfs,
  uniqueEntries,
  type WriteOptions,
} from './files'
export {
  DAPLINK_VENDOR_ID,
  daplinkBoardId,
  DaplinkError,
  type DapjsLike,
  type DapLinkLike,
  type DaplinkStage,
  type FakeDaplink,
  fakeDaplink,
  type FakeDaplinkOptions,
  flashHex,
  type FlashHexOptions,
  type FlashHexResult,
  type HexFirmware,
  type HexImage,
  imageForDevice,
  requestDaplinkDevice,
  type UsbDeviceLike,
  type UsbLike,
} from './daplink'
export {
  MPY_ARCHS,
  MPY_FORMAT_PROGRAM,
  type MpyFormat,
  parseMicroPythonVersion,
  parseMpyFormat,
  readMpyFormat,
} from './mpy'
export {
  ProgramTooLargeError,
  uploadProgram,
  UploadCheckError,
  type UploadOptions,
  type UploadResult,
  type UploadStage,
  writeInPlace,
  type WriteInPlaceOptions,
} from './upload'
export {
  ASSET_INDEX_FILE,
  ASSET_INDEX_VERSION,
  type AssetEntry,
  type AssetFormat,
  assetFileName,
  type AssetIndex,
  type AssetKind,
  type AssetSource,
  AssetStore,
  type AssetStoreOptions,
  DEFAULT_ASSET_ROOT,
  emptyIndex,
  factoryReset,
  type FactoryResetOptions,
  type NewAssetEntry,
  parseIndex,
  type PutOptions,
} from './assets'
export {
  type EncodeLvglOptions,
  encodeLvglRgb565,
  fitInBox,
  LV_COLOR_FORMAT_RGB565,
  LV_IMAGE_HEADER_MAGIC,
  LV_IMAGE_HEADER_SIZE,
  type LvglImage,
  type LvImageHeader,
  lvImageHeader,
  type LvImageHeaderFields,
  packRgb565,
  parseLvImageHeader,
  type ResizeMode,
  resizeRgba,
  type Rgb565Options,
  type RgbaImage,
  rgbaToRgb565,
} from './convert/rgb565'
export {
  encodeWav,
  type EncodeWavOptions,
  floatToInt16,
  int16ToFloat32,
  mixToMono,
  parseWavHeader,
  type PcmSource,
  resample,
  WAV_HEADER_SIZE,
  WAV_RATES,
  type WavHeader,
  type WavRate,
} from './convert/wav'
export {
  ADPCM_BLOCK_ALIGN,
  DEFAULT_SOUND_RATE,
  encodeImaAdpcmBlock,
  encodeImaAdpcmWav,
  type EncodeSoundOptions,
  encodeSoundWav,
  samplesPerBlock,
  SOUND_RATES,
  type SoundRate,
  WAVE_FORMAT_IMA_ADPCM,
} from './convert/adpcm'
export { gifSize, isGif } from './convert/gif'
export {
  decodeLvglIndexed,
  encodeLvglIndexed,
  type IndexedBits,
  type IndexedImage,
  type IndexedOptions,
  LV_COLOR_FORMAT_I4,
  LV_COLOR_FORMAT_I8,
  padToPivot,
  quantize,
  type Quantized,
} from './convert/indexed'
export {
  BACKDROP_BUNDLE_NAME,
  BACKDROP_ROOT,
  backdropBundle,
  fnv1a32,
  safeName,
  SPRITE_INDEX_FILE,
  SPRITE_ROOT,
  type SpriteBundle,
  spriteBundle,
  type SpriteCostumeFile,
  spriteIndexJson,
  uploadSprites,
  type UploadSpritesOptions,
  type UploadSpritesResult,
} from './sprites'
export {
  SOUND_INDEX_FILE,
  SOUND_ROOT,
  type SoundBundle,
  soundBundle,
  type SoundFile,
  soundIndexJson,
  uploadSounds,
  type UploadSoundsOptions,
  type UploadSoundsResult,
} from './sounds'
export {
  BOOTLOADER_CMD_SEQUENCE,
  type BridgeInfoLike,
  chooseFlashStrategy,
  enterBootloaderViaRepl,
  type EspLoaderLike,
  type EsptoolLike,
  fetchImage,
  type FirmwareDescriptor,
  flash,
  type FlashImage,
  type FlashManifest,
  type FlashOptions,
  type FlashResult,
  type FlashStrategy,
  type LegacyFirmwareDescriptor,
  md5Hex,
  normalizeManifest,
  type TransportLike,
  ChipMismatchError,
  chipMatches,
  downloadImages,
  FirmwareDownloadError,
  FirmwareIntegrityError,
  sha256Hex,
} from './flasher'
export {
  type ConnectionInfo,
  describeConnection,
  detectTransportEnv,
  getTransportPreference,
  requestPort,
  selectSerialApi,
  getCurrentTransport,
  pulseReset,
  POST_RESET_QUIET_MS,
  reacquirePort,
  waitForPort,
  selectTransport,
  TRANSPORT_KINDS,
  type TransportEnv,
  type TransportKind,
  TransportUnavailableError,
} from './transport'
export {
  type BoardApiResult,
  boardApi,
  buildProbeRequest,
  type ProbeBuses,
  type ProbeI2cRequest,
  probePeripherals,
  type ProbePeripheral,
  type ProbeRequest,
  type ProbeResult,
} from './api'
export {
  FakeBoard,
  type FakeBoardMode,
  type FakeBoardOptions,
  type FakeProbeTable,
  normalizePath,
} from './fake-board'
export { FakeSerialPort, type FakeSerialPortOptions } from './fake-port'
export { parsePyArgs, pyBytes, pyStr, unescapePy } from './py'

export {
  Capabilities,
  diagnose,
  isDeviceLost,
  isRomDownloadBanner,
  pick,
  RecoveryExhaustedError,
  UnrecoverableError,
  withRecovery,
  ALWAYS_AVAILABLE,
  MAX_ACTIONS,
  SILENCE_MS,
  STRATEGY_IDS,
  TOTAL_MS,
} from './recovery'
export type {
  CapabilityState,
  Diagnosis,
  Evidence,
  RecoveryContext,
  RecoveryEvent,
  RecoveryOptions,
  StrategyId,
} from './recovery'
