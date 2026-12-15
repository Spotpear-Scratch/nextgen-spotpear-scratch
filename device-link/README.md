# @spotpear/device-link

Talk to a MicroPython board (a SpotPear MiniTV or box) from the browser over **Web Serial**,
whichever API provides it: the native `navigator.serial`, the WebUSB polyfill on Android, or
[`@spotpear/web-serial-ble`](../web-serial-ble) over Web Bluetooth.

- **transport** picks the API by capability (native serial → WebUSB → BLE) with a
  `?transport=` / `localStorage` override and a clear error for browsers that have none.
- **SerialSession** owns an opened `SerialPort`: one reader loop, a byte queue with
  `readUntil()` / `readExact()` and timeouts, `data` / `close` events that carry raw chunks
  (a `>>> ` prompt reaches a console listener exactly as the board sent it), baud-rate
  changes, and `release()` / `reopen()` so esptool can borrow the port.
- **Repl** drives the MicroPython raw REPL the way `mpremote` does: `enterRaw()`,
  `exec()` with **raw-paste mode** (flow-controlled windows, whole-file transfers) and a
  plain raw-REPL fallback, `ReplError` with the board's traceback, `softReset()`.
- **probe()** identifies the board from `spotpear_board.info()` (JSON) or `os.uname()`.
- **Files** — `ls`, `stat`, `read`, `write`, `remove`, `mkdir`, `rename`, `statvfs`, one
  `exec()` each after a small `_dl_*` helper preamble.
- **uploadProgram()** writes a program with raw-paste chunks (not one REPL line per round
  trip), renames it into place and restarts the board.
- **AssetStore** — the flash asset store (`/assets/index.json` plus converted costume and
  sound files), atomic writes, MD5 de-duplication, `factoryReset()`.
- **Converters** — pure `RGBA → RGB565` with the LVGL v9 image header, `PCM → 16-bit WAV`
  with a resampler; the browser rasterises costumes and hands the pixels over.
- **flash()** flashes a manifest of images with esptool-js 0.6, choosing the reset strategy
  from the bridge INFO (classic EN/BOOT, `machine.bootloader()` via the REPL, manual recovery).
- **FakeSerialPort / FakeBoard** — an in-memory `SerialPort` over a scripted MicroPython
  (friendly and raw REPL, raw-paste, filesystem) with a simulated round-trip time on a
  **VirtualClock**, for this package's tests and for consumers' tests.

```js
import { requestPort, SerialSession, Repl, probe, uploadProgram, Files } from '@spotpear/device-link'

const port = await requestPort() // native serial, WebUSB polyfill or BLE, whichever the browser has
const session = await SerialSession.open(port, { baudRate: 115200 })
session.on('data', (chunk) => console.log(new TextDecoder().decode(chunk))) // raw REPL traffic

const repl = new Repl(session)
const info = await probe(repl) // { board, machine, version, firmwareVersion, features, ... }

await uploadProgram(repl, 'print("hello")\n', {
  onProgress: (written, total) => console.log(`${written}/${total}`),
})

const files = new Files(repl)
console.log(await files.ls('/'))
await session.close()
```

## API

### Transport

| Function                   | What it does                                                                                                            |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `selectTransport(env)`     | `'serial' \| 'usb' \| 'ble' \| null` from `{hasSerial, hasUsb, hasBluetooth, hasHid, isAndroid, platform, preference}`. |
| `getTransportPreference()` | `?transport=serial\|usb\|ble` or `localStorage['spotpear.transport']`.                                                  |
| `detectTransportEnv()`     | Reads the browser's capabilities (uses `userAgentData` for the platform when both serial and USB exist).                |
| `selectSerialApi()`        | The `Serial` object to use; throws `TransportUnavailableError` (Firefox, Safari without Bluefy).                        |
| `requestPort(options?)`    | `selectSerialApi().requestPort(options)`.                                                                               |

Android Chrome (and "desktop mode", which reports itself as Linux without WebHID) goes
through the WebUSB polyfill even though it exposes `navigator.serial`.

### `SerialSession`

```js
const session = await SerialSession.open(port, options)
```

| Option                                                                    | Default                                                |
| ------------------------------------------------------------------------- | ------------------------------------------------------ |
| `baudRate`, `dataBits`, `stopBits`, `parity`, `flowControl`, `bufferSize` | 115200, 8, 1, none, none, 255                          |
| `clock`                                                                   | the platform clock                                     |
| `maxQueued`                                                               | 1 MiB (older bytes are dropped when nobody is reading) |

`write(bytes | string)`, `readUntil(marker, timeoutMs, purpose?)`, `readExact(n, timeoutMs, purpose?)`
(both throw `TimeoutError` with the bytes seen so far), `readAvailable(purpose?)`, `discard()`,
`available`, `on('data' | 'output' | 'protocol' | 'close' | 'error', fn)`, `setBaudRate(n)` (close +
reopen), `release()` (close the port but keep it: for esptool), `reopen()`, `close()` (emits
`close`). A device disconnect ends the reader loop, closes the session and emits `close`.

**Output versus protocol (TODO 45).** `data` carries every raw chunk. `output` carries what a person
should see in a console (the friendly REPL's echo, the program's output, the prompt, the `soft reboot`
banner) and `protocol` what the raw REPL exchanges consumed (the banner, the raw-paste handshake,
helpers' answers). A read's `purpose` (default `protocol`) says what the bytes it consumes are; bytes
nobody reads follow `session.mode`: `output` (the default, the friendly REPL: sent to the `output`
listeners as they arrive, and kept queued for a read that may still want them, without a second
report) or `protocol` (they wait for the next read). `Repl` sets the mode to `protocol` in
`enterRaw()` and back to `output` in `exitRaw()` / `reset()`, and reads the friendly prompt and the
friendly-mode `soft reboot` banner as `output`.

### `Repl`

`new Repl(session, { clock?, useRawPaste?, timeoutMs? })`

- `interrupt()` — `\r\x03\x03`.
- `enterRaw({ softReset? })` — interrupt, `\r\x01`, wait for the raw REPL banner; with
  `softReset` the board is reset from raw mode (clean heap, `main.py` not started).
- `exec(code, { timeoutMs? })` → `{ stdout, stderr }`; throws `ReplError` (`message` is the
  last traceback line, `traceback` and `stdout` are attached). Prefers raw-paste mode
  (`\x05A\x01` → `R\x01` + window + credits) and falls back to the plain raw REPL (256-byte
  chunks 10 ms apart) on boards that lack it; the decision is remembered per connection.
- `exitRaw()` — `\r\x02`, back to the friendly REPL.
- `softReset()` — `\x04`; in the friendly REPL this restarts `main.py`.
- `namespaceEpoch` grows on every reset (helpers must be re-installed), `roundTrips`
  counts reads that had to wait for the board.

### `probe(repl, { timeoutMs? })` → `BoardInfo`

`{ board, machine, version, firmwareVersion, features, source: 'spotpear_board' | 'uname', raw }`.
`timeoutMs` bounds each exchange (default: the REPL's): the editor identifies a board with a
short one, because a MicroPython REPL answers within a fraction of a second and a board still
printing something else after that (a vendor firmware's log, a boot loop) is reported as "no
firmware" with a reflash offer instead of waiting out the REPL deadline on every recovery rung.
`FakeSerialPort({ micropython: false, chatter: 'log line\r\n', chatterMs })` plays such a board.
Tries `json.dumps(spotpear_board.info())` first; without that module it prints `os.uname()`
and parses it, taking the firmware version from the `(version X)` suffix of the machine
string.

### `Files`

`ls(path)`, `stat(path)`, `read(path)` (base64 lines from the board), `write(path, data,
{ onProgress, chunkSize = 4096, abortSignal })`, `remove(path)` (file or empty directory),
`mkdir(path)`, `rename(from, to)`, `statvfs(path = '/')` → `{ total, free }` of the
filesystem holding `path`. The `_dl_*` preamble
(`DL_PREAMBLE`) is installed once per `namespaceEpoch`.

`new Files(repl, { flat: true })` is for a board whose filesystem has no folders and whose
MicroPython has no `binascii`, `os.rename` or `os.stat` (the BBC micro:bit): its preamble
(`DL_FLAT_PREAMBLE`) uses `os.listdir`, `os.size`, `os.remove` and `open` alone, `read`
comes back as hex, a path is a file name (`/main.py` and `main.py` are the same file), and
`mkdir`, `rename`, `statvfs` and a path with a folder throw `FlatFilesystemError`.

### `AssetStore` (goal 5: sprites and sounds in flash)

```js
const store = new AssetStore(new Files(repl), { root: '/assets' })
const entry = await store.put({ name: 'costume1', kind: 'image', format: 'rgb565', width: 128, height: 96 }, bytes, {
  onProgress: (done, total) => console.log(done, total),
})
console.log(await store.list(), await store.freeSpace())
await store.remove('costume1')
```

The store is a directory (`/assets`: its own LittleFS partition mounted there on the S3 boards, a
plain directory on the C3's single FAT) with an `index.json`:

```json
{
  "version": 1,
  "assets": [
    {
      "name": "costume1",
      "kind": "image",
      "file": "costume1.bin",
      "width": 128,
      "height": 96,
      "format": "rgb565",
      "bytes": 24588,
      "md5": "…",
      "source": { "scratchAssetId": "…", "md5ext": "….svg" }
    }
  ]
}
```

`kind` is `image` or `sound`, `format` is `rgb565`, `gif` or `wav`. `readIndex()` (a missing
file is an empty store; the directory is created), `writeIndex()`, `list()`, `freeSpace()`
(`statvfs` of the store's filesystem), `put(entry, bytes, { onProgress, abortSignal })`,
`remove(name)`, `clear()`. Every file is written as `<name>.tmp` and renamed into place (with
the remove-then-rename fallback FAT needs), and the index is always the last write, so a
lost connection never leaves an index naming a half-written file. Entries are de-duplicated
by MD5: the same bytes under a second name share one file, the same name with the same
bytes is a no-op, and a replaced asset's old file is dropped once nothing references it.
`factoryReset(files, { root, program })` removes `main.py` and empties the store (the
directory itself stays: it is a mount point on the S3 boards).

### Converters (`src/convert/`)

Pure functions, tested under Node with known vectors; the GUI's `lib/asset-convert.js`
rasterises SVG/PNG costumes through a canvas and calls these.

- `rgb565.ts`: `rgbaToRgb565(image, { byteSwap, background })` (alpha blended over the
  background, little-endian unless `byteSwap` for `LV_COLOR_16_SWAP` builds), `fitInBox()`,
  `resizeRgba(image, w, h, 'nearest' | 'bilinear')`, `lvImageHeader()` /
  `parseLvImageHeader()`, and `encodeLvglRgb565(image, { box, resize, byteSwap })` which
  returns header + pixels. The LVGL v9 header (`lv_image_header_t`, 12 bytes, little-endian):

  | offset | size | field      | value                             |
  | ------ | ---- | ---------- | --------------------------------- |
  | 0      | 1    | magic      | `0x19` (`LV_IMAGE_HEADER_MAGIC`)  |
  | 1      | 1    | cf         | `0x12` (`LV_COLOR_FORMAT_RGB565`) |
  | 2      | 2    | flags      | 0                                 |
  | 4      | 2    | w          | width                             |
  | 6      | 2    | h          | height                            |
  | 8      | 2    | stride     | `w * 2`                           |
  | 10     | 2    | reserved_2 | 0                                 |
  | 12     | …    | data       | `h` rows of `stride` bytes        |

  This is what `lv_bin_decoder` reads from a `.bin` file, so
  `lv.image.set_src(img, 'S:/assets/costume1.bin')` shows a stored asset directly.

- `wav.ts`: `encodeWav({ channels, sampleRate }, { sampleRate: 16000 | 22050, channels: 1 | 2 })`
  (mixdown by averaging, linear-interpolation `resample()`, 16-bit PCM, canonical 44-byte
  RIFF header), `parseWavHeader()`, `floatToInt16()` / `int16ToFloat32()`.
- `gif.ts`: deferred. Scratch has no GIF costumes, and a browser-side encoder (LZW plus a
  palette quantiser) is not trivial; `isGif()` / `gifSize()` let a GIF a user already has be
  stored verbatim with `format: "gif"`.

### Recovery: `withRecovery(ctx, run, options)`

One place for a board that stops answering (`docs/design-board-recovery.md`). `run` is the operation,
started again from scratch after each strategy; `ctx` is `{session, repl, capabilities, reacquire?}`
with `session` / `repl` as functions because a reset can replace them. `diagnose()` decides what went
wrong; `Capabilities` (built from `manifest.connection.recovery`, then `probe(port)`, which never
touches the lines) decides what may be tried; a strategy that changes nothing is marked failed and a
pulse the port refuses is marked unavailable, both reported through `onEvent`. `UnrecoverableError`
carries the advice for a port this browser cannot read; `RecoveryExhaustedError` names what was tried.
`options.signal` (an `AbortSignal`) cancels the whole thing: the attempt's pending reads fail at once,
no further strategy runs, and the promise rejects with the signal's reason; the session is left for the
caller to close (the editor cancels a scan this way when the connect dialog is closed).

### `uploadProgram(repl, source, options)` → `UploadResult`

Options: `name = 'main.py'`, `onProgress(written, total)`, `abortSignal`, `chunkSize`,
`timeoutMs`, `restartTimeoutMs`, `clock`. The transfer goes to `<name>.tmp` in raw-paste
chunks, is renamed into place, then the board is put back in the friendly REPL and
soft-reset; the promise resolves once the `soft reboot` banner has been seen. An abort
removes the temporary file and still restarts the board; `result.aborted` is `true`.
Result: `{ bytes, roundTrips, durationMs, aborted }`.

`filesystem: 'flat'` uploads in place for a board without rename (see `Files`): a soft reset
in the raw REPL first, so that the old program is not running, then `<name>` itself is
written in 256-byte chunks and checked with `os.size`. With no temporary file, a failed or
aborted upload removes `<name>`: the board has no program afterwards. A board that answers
`ENOSPC` rejects with `ProgramTooLargeError`.

### Flasher

- `chooseFlashStrategy(bridgeInfo)` → `{ connectMode, after, bootloaderCmd }`: `null` (USB)
  or a v1 bridge with EN and BOOT → `default_reset` / `hard_reset`; anything else →
  `no_reset` / `stub_reboot` with `machine.bootloader()` asked first.
- `enterBootloaderViaRepl(session)` — the profile §8 `bootloader_cmd` sequence.
- `flash(port, manifest, options)` — manifest `{ version?, chip?, flashSize?, flashMode?,
flashFreq?, images: [{ name, addr, url }] }` (the legacy `{ bootloader, partitionTable, app }`
  descriptor is accepted too, see `normalizeManifest`). Images are fetched at flash time,
  MD5 comes from `spark-md5`. Options: `session` (released, and asked for
  `machine.bootloader()` when needed), `bridgeInfo`, `baudRate = 921600`, `onLog`,
  `onProgress(image, written, total)`, `onTerminal`, `esptool` (inject a module; the default
  is `import('esptool-js')`), `fetchImage`, `clock`. After writing: `hard_reset` with RTS
  asserted first, or `flashBegin(0, 0)` + `flashFinish(true)` from the stub. A failed
  `no_reset` connect logs the manual-recovery instruction and retries once. Reopen the
  session yourself afterwards.

### Installing a .hex through DAPLink (`src/daplink.ts`)

For a board whose interface chip is a DAPLink (the BBC micro:bit): the .hex goes over WebUSB with `dapjs`,
not through the serial port, which may stay open.

- `requestDaplinkDevice(usb = navigator.usb)` → the interface's USB device. One DAPLink device the page may
  already use is taken; otherwise the browser's list is shown (it needs a user gesture). Throws
  `DaplinkError` (`unavailable` without WebUSB, `choose` when nothing was picked).
- `daplinkBoardId(device)` → the first four characters of the USB serial number (`9904` is a micro:bit V2);
  `imageForDevice(firmware, device)` → the image whose `usbBoardIds` has it, or null.
- `flashHex(device, { images: [{ name, url, size?, sha256?, usbBoardIds }] }, options)` →
  `{ image, boardId, bytes }`. The image is fetched and its SHA-256 checked before the board is touched
  (`FirmwareDownloadError`, `FirmwareIntegrityError`); then `DAPLink.connect()`, `flash()`, `disconnect()`.
  The board restarts by itself. Options: `onLog`, `onProgress(image, written, total)` (dapjs reports after
  every 62 bytes: thin it out before showing it), `fetchImage`, `dapjs` (inject a module; the default is
  `import('dapjs')`). Throws `DaplinkError` with `stage` `board` (no image for this board id), `connect` or
  `write`; `touched` is true only for `write`.
- `fakeDaplink({ serialNumber?, failAt?, progress?, onFlashed? })` → `{ device, usb, dapjs, flashed,
choosers }` for tests; with `onFlashed: () => board.installMicropython()` a `FakeBoard` made with
  `micropython: false` answers as MicroPython after the install.

Measured on a micro:bit V2: the 1.2 MB MicroPython v2.1.2 image takes 22 s.

### Fakes and the virtual clock

```js
const clock = new VirtualClock()
const port = new FakeSerialPort({ clock, rttMs: 20, rawPasteWindow: 128, files: { '/main.py': '...' } })
```

`FakeBoard` options: `machine`, `release`, `version`, `boardInfo` (`spotpear_board.info()`,
`null` = module missing), `rawPaste` (`true` | `false` | `'refused'`), `rawPasteWindow`,
`files`, `fsTotal` (writes past it raise `ENOSPC`), `renameOverwrites` (`false` makes
`os.rename` over an existing file raise `EEXIST`, like FAT). It echoes in the friendly REPL, handles Ctrl-A/B/C/D, implements raw-paste
flow control exactly like `pyexec.c`, knows `print()`, `import`, `raise`, `os.uname()`,
`json.dumps(spotpear_board.info())`, `machine.bootloader()` and the `_dl_*` helpers over an
in-memory filesystem (`readFile`, `readText`, `writeFile`, `exists`, `dirs`, `stats`,
`mainRuns`). `FakeSerialPort` adds the Web Serial surface, `rttMs` (each direction takes
half), `coalesce` (batch the output of one host chunk into one read chunk, like a USB or BLE
link), `maxChunk`, `bridgeInfo` for `getBridgeInfo()`, `writes` / `writtenText()`, `signals`,
`stats` and `simulateDisconnect()`.

`VirtualClock` auto-advances: whenever the microtask queue drains it fires the earliest timer
and jumps `now()` to it, so a test that uploads 30 KB at a 20 ms round trip finishes in a few
milliseconds of wall time while `durationMs` reports the simulated seconds.

## Development

```
source ../.tools/env.sh
npm install
npm run build      # tsc + vite (dist/index.js, dist/index.d.ts)
npm test           # vitest
npm run lint       # eslint + prettier
```

`@spotpear/web-serial-ble` is linked from `../web-serial-ble` (build it first). esptool-js,
`web-serial-polyfill` and `spark-md5` are runtime dependencies that the consumer's bundler
resolves; esptool-js is loaded lazily so the package imports cleanly under Node.
