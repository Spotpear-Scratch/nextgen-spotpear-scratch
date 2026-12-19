# Changelog

## Unreleased

- `flash()` reads the flash chip's JEDEC ID after the chip check and refuses, with a `FlashSizeError`
  (`detected`, `required`, in bytes), when the board's flash is smaller than the firmware needs: its manifest
  `flashSize`, the end of its partition table, or the end of an image. Nothing is written and the board is reset
  back to what it ran. An ID that names no known size is logged and the write goes ahead. `EspLoaderLike` gains
  `readFlashId()`. New helpers: `flashBytesOfId`, `parseFlashSize`, `formatFlashBytes`, `partitionTableEnd`.

- `uploadProgram(..., { beforeRestart })`: called once the program is on the board and checked, in the raw
  REPL, before the board restarts with it; for board settings the new program must find stored (the
  micro:bit's Bluetooth security). `FakeBoard` gains `modules` (firmware modules of its own that import, whose
  function calls are recorded in `calls`).

- `readMpyFormat` also reports the board's MicroPython version, in the same exchange: `MpyFormat.micropython`
  (`sys.implementation.version` as `[major, minor, micro]`, e.g. `[1, 29, 0]`; null when unknown), since
  MicroPython 1.24 and 1.29 load the same `.mpy` version. `MPY_FORMAT_PROGRAM` prints a second line,
  `parseMpyFormat(value, micropython?)` takes the version, and `parseMicroPythonVersion` reads the printed tuple.
  `FakeBoard` answers `sys.implementation.version` (option `micropythonVersion`, by default taken from `version`).

- Installing a .hex through a DAPLink interface chip (the BBC micro:bit, docs/design-microbit.md):
  `flashHex`, `requestDaplinkDevice`, `daplinkBoardId`, `imageForDevice`, `DaplinkError` (with `stage` and
  `touched`), `DAPLINK_VENDOR_ID`, and `fakeDaplink()` for tests. New dependency: `dapjs` 2.3.0, loaded
  with `import()` when an install starts. `FakeBoard` gains `installMicropython()`.

- Boards with a flat filesystem and no `binascii` (the BBC micro:bit, docs/design-microbit.md):
  `new Files(repl, { flat: true })` (`DL_FLAT_PREAMBLE`, `FlatFilesystemError`, `hexToBytes`) and
  `uploadProgram(..., { filesystem: 'flat' })`, which writes the program in place and rejects with
  `ProgramTooLargeError` when the board answers `ENOSPC`. `FakeBoard` plays such a board with
  `flat: true`.

- Recovery (`src/recovery.ts`, docs/design-board-recovery.md): `withRecovery()` diagnoses a failed
  operation (`unreadable-port` / `port-gone` / `silent` / `desync` / `board-error` / `other`) and
  climbs a ladder of strategies (`resync`, `reset-pulse`, `reacquire`) gated on `Capabilities`
  (declared by the board, available on the connection, verified in use); two actions per operation,
  10 s cap, 1.5 s silence budget. `SerialSession` gains `bytesReceived`, `cancelReads()` and
  `lastError`. `FakeBoard` plays `deaf` / `deafForever` and `reset()`; `FakeSerialPort` gains
  `canSignal`, `unreadable` and an EN pulse that resets the board.

- `AssetStore` (goal 5): `/assets/index.json` v1, `put` / `remove` / `list` / `freeSpace` /
  `clear`, atomic writes (temp file + rename, FAT `EEXIST` fallback), MD5 de-duplication,
  `factoryReset()`.
- Converters: `convert/rgb565.ts` (RGBA → RGB565, resize, LVGL v9 `lv_image_header_t`),
  `convert/wav.ts` (PCM → 16-bit WAV at 16 / 22.05 kHz with a resampler), `convert/gif.ts`
  (signature and size only; encoding deferred).
- `Files.statvfs(path)` takes the path to measure; `FakeBoard` gains `renameOverwrites` and
  `ENOSPC` on writes past `fsTotal`.

## 0.1.0 (2026-09-07)

Initial release (WS4 of the SpotPear Scratch refresh).

- Transport picker moved out of scratch-vm: native Web Serial → WebUSB polyfill → `@spotpear/web-serial-ble`,
  with the `?transport=` / `localStorage['spotpear.transport']` override and a
  `TransportUnavailableError` for browsers without any of the APIs.
- `SerialSession`: one reader loop over an opened `SerialPort`, byte queue with `readUntil` /
  `readExact` timeouts, raw-chunk `data` events (prompts without a newline reach the console),
  baud-rate changes, `release` / `reopen` for esptool.
- `Repl`: mpremote-style raw REPL with raw-paste mode (window flow control, whole-file transfers),
  plain raw-REPL fallback, `ReplError` tracebacks, soft reset.
- `probe()`: `spotpear_board.info()` JSON with an `os.uname()` fallback.
- `Files`: `ls`, `stat`, `read`, `write`, `remove`, `mkdir`, `rename`, `statvfs` over a `_dl_*` helper
  preamble installed once per board namespace.
- `uploadProgram()`: chunked raw-paste upload to a temporary file, rename, restart; abortable.
- Flasher on esptool-js 0.6.1: manifest or legacy descriptor, runtime-fetched images, MD5 via spark-md5,
  `chooseFlashStrategy` (classic EN/BOOT, `machine.bootloader()` via the REPL, manual recovery),
  `enterBootloaderViaRepl`.
- `FakeSerialPort` / `FakeBoard`: an in-memory Web Serial port over a scripted MicroPython with
  simulated round-trip time on a `VirtualClock`, exported for consumers' tests.
- Vitest suite: 56 tests, including a 30 KB upload at 20 ms RTT in about 3.1 s of simulated time.
