# SpotPear OpenBlock port onto scratch-editor — working notes

Started from `scratchfoundation/scratch-editor` `develop` at commit `d4eb487` (2026-09-05). The
upstream git history is not carried in this repository (4.7 GB); to bring in later upstream changes,
clone scratch-editor, `git diff d4eb487..develop`, and apply the patch under `openblocks/`. Goal: the
OpenBlock hardware device layer, as shipped on `https://spotpear-scratch.github.io/`, rebuilt on
`@scratch/scratch-gui` 15 / `@scratch/scratch-vm` 15 with scratch-blocks 2.1.19 (Blockly 12),
generating MicroPython for the SpotPear C3 board. This directory is part of the `nextgen-spotpear-scratch` repository,
not a separate git repository.

Toolchain: `source ../.tools/env.sh` (Node 24.20.0). `npm ci` at the root, then
`npm --workspace @scratch/scratch-gui run build:dev` (≈10 s) or `npm start`. The full verification
list is in `../README.md`.

## Functional-equivalence checklist (what the live site does today)

Each item must work on the new stack before the port is called equivalent. Source of truth is the old
fork: `openblock-gui@spotpear`, `openblock-vm@webserial`, `openblock-blocks@spotpear`.

### Device selection and modes
- [x] Device library modal lists "Unselect device" and "SpotPear C3-1.44" (icon, description, tags,
      help link to the Spotpear wiki). Hidden parent entries are not needed. The list is built from
      the board manifests (`@spotpear/boards`), plus "Add board from URL" and the boards cached in the browser.
- [x] Selecting SpotPear switches the GUI to **upload mode** (`programMode: ['upload']`): the stage is
      replaced by the hardware panel; realtime mode is unavailable for this device.
- [x] Unselecting returns to normal Scratch realtime mode with the stage (Playwright `unselect-device.spec.js`).
- [x] Toolbox for SpotPear shows the device categories from the VM `getInfo()` (Pins, Timers,
      Display, Sensor, Wireless, Console) plus the standard categories OpenBlock keeps in upload
      mode (Events with the three SpotPear hat blocks, Control, Operators, Variables, My Blocks).
- [x] Hat blocks `event_whenspotpearbegin`, `event_whenspotpearbuttonpressed`,
      `event_whenspotpeartimerexpires` exist with the same fields/menus.
- [x] `matrix` (5x5) and `matrix16x16` field blocks render and edit.

### Code generation
- [x] Every workspace change regenerates Python and shows it in the code editor pane
      (read-only CodeMirror 6; language "python").
- [x] Output is identical to the old generator for the golden fixtures in
      `tools/legacy-python-generator/fixtures` (byte-for-byte, except documented fixes); the C3 handlers
      now come from `boards/spotpear-c3-minitv-144/blocks.json` templates and match the hand-written
      reference on every fixture and on a synthetic every-block workspace.
- [ ] Switching the code-editor tab between "block" and "microPython" (programLanguage) works. Not ported: the code
      panel is read-only generated Python; writing MicroPython by hand would be a new mode (TODO 25, a UI decision).

### Connection (Web Serial)
- [ ] Connect button opens the peripheral connection modal for a serial device; "Scan" triggers
      `navigator.serial.requestPort()`; the discovered board appears as "Spotpear…" from the
      `os.uname().machine` probe; Connect succeeds and the header shows the connected name.
- [ ] Disconnect works; unplugging raises `peripheralUnplug` and the header reflects it.
- [ ] Firmware version mismatch emits `REQUIRES_FIRMWARE_UPDATE` → upload disabled + prompt to
      update firmware (old behaviour used `alert()`; new uses an alert bar).
- [ ] WebUSB polyfill path on Android (web-serial-polyfill) still selected when native serial is absent.
- [ ] Unsupported browsers (Firefox/Safari) get a clear message instead of a crash.

### Upload and firmware
- [ ] Upload sends the code-editor contents to the board as `main.py` and soft-resets; progress
      modal shows stdout; success/error alerts.
- [ ] Upload firmware flashes bootloader/partition table/MicroPython with esptool-js (progress
      shown), then reconnects. Firmware images come from the board manifest (`firmware.images`, URLs
      resolved against the manifest; bundled boards under `static/boards/<id>/firmware/`).
- [ ] Hardware console shows serial output and accepts input.
- [ ] Baud rate default 115200; `updateBaudrate` supported.

### File manager and asset store (goals 5 and 6, WS9)
- [x] "Files on device…" in the menu bar (enabled once a board is connected) opens a modal with the
      board's files: list with sizes, breadcrumb, upload (file picker), download, delete, rename, new
      folder, free-space bar (`statvfs`), read-only `main.py` viewer (CodeMirror), factory reset with
      confirmation. VM methods `fsList/fsStat/fsRead/fsWrite/fsRemove/fsMkdir/fsRename/fsStatvfs/readMainPy/factoryReset`
      on the device peripheral, over device-link on the same serial session as uploads (one queue;
      refused while a firmware flash runs); `fsProgress` → `PERIPHERAL_FS_PROGRESS`.
- [x] "Assets" tab: the store index (`/assets/index.json`), "Add from project" (costume → LVGL v9
      RGB565 binary sized to the board's display, sound → 16 kHz 16-bit mono WAV, preview and size
      before upload), progress, remove. VM methods `assetList/assetPut/assetRemove`; the device caches
      the index for its `assetMenuAll/Images/Sounds` dynamic menus (a catalogue menu named
      `assets`, `assetImages` or `assetSounds` with empty `items`, or carrying `"dynamic": "assets[:image|:sound]"`
      once the block validator accepts that key).
- [x] Verified in the browser against device-link's `FakeSerialPort` (`test/playwright/file-manager.spec.js`).
- [ ] Verified against a real C3 / AMOLED board (FAT rename semantics, `/assets` partition, LVGL display of a
      stored `.bin`, WAV playback).

### Project handling
- [x] Project save/load keeps the selected device id and program mode (OpenBlock stored
      `deviceId`/`extensions` in the project JSON); loading a project with `spotpear` re-selects it.
- [ ] Localisation: the OpenBlock strings (device library, hardware header, alerts) exist at least in
      `en`; the l10n pipeline can take the old `openblock-l10n` editor JSON.

### Deployment
- [ ] `build` produces a static site deployable with `gh-pages` to
      `git@github.com:Spotpear-Scratch/spotpear-scratch.github.io.git` (and the test site).

### Boards (WS8)
- [x] `boards/common` shared block set (Pins, Timers, Display basics, Console) spliced into boards
      through `{"include": "<set>:<category>"}` references resolved by `validateBlocks`; the C3 keeps
      its catalogue byte-identical (`test/fixtures/spotpear-c3-blocks.resolved.json`).
- [x] SpotPear S3-1.43 AMOLED board `spotpear-s3-amoled-143` (device id `spotpears3amoled`): Display
      extras, Animation, Touch, Sound, Microphone, Power, Board categories and five hats, every block
      templated on WS7's `spotpear.py`; 52 board blocks with golden Python and firmware-name checks
      (`spotpear-python-generator/test/amoled-blocks.test.js`), ten demo projects under `demos/`
      with their generated Python, `test/playwright/amoled-device.spec.js`.
- [ ] Firmware images for the AMOLED under `static/firmware/spotpear-s3-amoled-143/` (staged by
      `board-firmware`'s `make stage-SPOTPEARS3AMOLED143`; the manifest expects version `275f29f5c6`).
- [ ] Demos run on a board (touch hat polling, LVGL animations, audio paths are untested on hardware).
- [ ] `when BLE connected` hat: needs a connect callback in `ble_serial.py`.

## Layout of the port

```
packages/spotpear-boards/                @spotpear/boards: board folders (boards/<id>/{manifest.json,blocks.json,icon.svg,firmware/,demos/}),
                                         shared block sets (boards/common), validators, toDeviceInfo / toFirmwareDescriptor /
                                         toScratchBlockDefinitions, bundled index (TypeScript + Vite + Vitest; build first: the
                                         generator, the VM and the GUI consume dist/)
packages/scratch-gui/src/...             OpenBlock device layer (containers/components/reducers/lib); lib/boards/* = catalogue from the
                                         VM's board registry, IndexedDB board cache, "Add board from URL", hats/shadows from board data
packages/scratch-vm/src/devices/...      common-peripheral, manifest-device (generic device built from a manifest), board-registry
packages/scratch-vm/src/io/serialport.js
packages/spotpear-python-generator/      @spotpear/python-generator (TypeScript + Vite + Vitest, Blockly 12 API; build to dist/ before the GUI);
                                         board blocks are installed from blocks.json templates (defineBoardBlocks)
packages/scratch-vm/src/util/web-serial-link-socket.js   transport: native Web Serial, WebUSB polyfill, BLE polyfill (web-serial-ble/)
tools/legacy-python-generator/           golden reference: OLD generator run headlessly under Node 20 (reads ../Web-Polyfill-Serial/openblock-vm)
```

Boards (WS5): the C3 is `packages/spotpear-boards/boards/spotpear-c3-minitv-144/` (VM device id `spotpear`, opcodes
unchanged, so existing projects load); `example-blink` is a second bundled board that proves a new folder shows up
after a rebuild. The GUI copies `boards/` to `static/boards/` (firmware images included). A board hosted elsewhere is
added from its `manifest.json` URL in the device library, cached in IndexedDB and re-registered at startup
(`vm.addBoardFromManifest`, `runtime.registerBoard`). Browser test: `test/playwright/board-manifest.spec.js`.

## State (2026-09-07)

Done and verified: `build:dev`; `test/playwright/spotpear-device.spec.js` on Chromium (select the
board from the device library → hardware panel + device toolbox; golden fixtures 02 and 04 injected
into the live workspace produce generator output and code-editor text byte-identical to the OLD
generator); VM tap suites 57 unit / 69 integration; lint 0 errors; `@spotpear/python-generator`
42 vitest tests and all 10 fixtures byte-identical (legacy variant fb562ce6 default, ff3a7402
selectable). Firmware images staged under `static/firmware/spotpear/` (version 51c793e3bd, fetched
at runtime). Code editor is CodeMirror 6 (container isolates it behind
`editorDidMount`/`onChange`/`onReadOnlyEditAttempt`); `crypto-js` replaced by `spark-md5` for the
esptool MD5 check. Toolbox takes a trailing `{device, isRealtimeMode}` options argument;
`EXTENSION_ADDED` keeps upstream's payload, devices use `DEVICE_EXTENSION_ADDED`. OpenBlock's bounded
number shadows (`math_uint8_number` etc.) live in `lib/spotpear-blocks.js`;
`lib/fields/field-matrix-nxn.js` is the parameterised matrix field (scratch-blocks 2's own is fixed 5x5).

Transport (`packages/scratch-vm/src/util/web-serial-link-socket.js`): `selectTransport` picks native
Web Serial, the WebUSB polyfill (Android) or `@spotpear/web-serial-ble` (Web Bluetooth, linked from
`../web-serial-ble` with a `file:` dependency) from the browser's capabilities; `?transport=ble|usb|serial`
or `localStorage['spotpear.transport']` overrides it. `chooseFlashStrategy` reads the bridge INFO:
EN+BOOT wired → esptool classic reset and hard reset; otherwise the raw-REPL `machine.bootloader()`
script, `main('no_reset')`, and a stub FLASH_END reboot after flashing, with a manual BOOT+RESET
fallback. Unit test: `test/unit/util_web-serial-link-socket.js`.

Not verified (needs hardware or a browser with Web Serial / Web Bluetooth): connect/scan, upload
of `main.py`, firmware flashing, hardware console, WebUSB polyfill path on Android, the BLE
transport end to end (next step: Chrome against the `bless` mock peripheral, then a bridge).

Deferred: deploy script to the Spotpear gh-pages repo; `openblock-l10n` import for non-English
strings; unsupported-browser message for Firefox/Safari.

## Structural note

The device layer lives in a fork because it hooks a few GUI internals (blocks container, menu bar,
toolbox builder, alert and connection modals, reducer index); every hook is marked
`OpenBlock / SpotPear` in the source. The long-term shape is a plugin on `@scratch/scratch-gui` from
npm; until then keep new device code in its own files under `lib/`, `containers/`, `components/`,
`reducers/` so the fork diff stays small. Full note in `../README.md`.
