# Design: board API, block packs and capability badges (decided 2026-09-08)

Decisions taken in discussion with the owner; this file is the reference for TODO items 36–43.

## 1. One API, ours

* Boards expose a snake_case function API in `spotpear.py`: numeric indices for pins, buttons,
  timers and shapes (`set_pin(n, level)`, `get_button(n)`), keyword arguments with defaults for
  options, plain return types. No micro:bit-style device objects; micro:bit ideas are borrowed only
  where they are good (a `radio` that sends and receives strings).
* The API is **append-only**: a function or parameter is never removed; a new parameter has a
  default; a removal is a shim that warns. Newer firmware runs older projects.
* `API_VERSION` (semver) lives in `spotpear.py`. Minor = additions, major = never in normal
  operation.
* `spotpear_board.info()` reports `api`; `spotpear_board.api_lines()` returns the frozen `api.json`
  as string pieces of at most 120 characters (`api()` is their join; API 1.1);
  `spotpear.require_api("1.2")` at the top of generated programs fails with a clear message on an
  older board.
* Wireless blocks use **ESP-NOW** on the Wi-Fi radio (`radio_on/off/send/receive/set_channel`).
  Proper Wi-Fi network blocks (TODO 42) and BLE board-to-board (TODO 43) come later.

## 2. The audit (CI gate)

* `board-firmware/tools/gen_api.py` walks the frozen modules with `ast` and writes `api.json`
  (functions, parameters, defaults, varargs, required count; constants). `make build-<BOARD>`
  regenerates and freezes it; `make stage-<BOARD>` copies it next to the board manifest.
* `@spotpear/boards` extracts every call from block templates and helper definitions and resolves
  them against the board's `api.json`: unknown name, unknown keyword, too many positionals or a
  missing required argument fails the test. Runs per board and per pack.
* `tools/check_api_compat.py old.json new.json` enforces append-only against the committed baseline.
* The OLD-generator fixture check keeps byte-identity except for the opcodes listed in
  `tools/legacy-python-generator/intentional-changes.json`, which are covered by our own golden
  strings (first entries: the C3 Pins, Sensor and Wireless blocks).

## 3. Connect policy (no legacy fallbacks)

| Board answers | State | Editor |
|---|---|---|
| No MicroPython REPL | no firmware | "No MicroPython found" + **Reflash** |
| REPL, no `spotpear_board.api_lines()` / `api()` | unknown build | "Python found but not a compatible API" + **Reflash** |
| API major behind the board manifest | incompatible | Upload blocked, **Reflash required** |
| API minor behind | older | Warning: "possible incompatibilities", **Reflash suggested**, upload allowed; blocks needing newer functions get ✗ |
| API equal or newer (same major) | compatible | nothing (an "update available" note if the manifest image is newer) |

## 4. Block packs

* A pack is a `blocks.json` category set plus `requires`, `peripherals` and an optional
  `driver.py`; bundled packs live in `openblocks/packages/spotpear-boards/packs/<id>/`; an index
  `{packsVersion, name, packs: [{id, url}]}` at a URL adds all its packs.
* The Extensions button (bottom left of the palette) opens the pack library in upload mode;
  Scratch's own extension library stays for realtime mode.
* `vm.addBlockPack(source)` validates, registers the categories, runs the capability check and
  emits `CAPABILITY_UPDATE`. Packs are remembered per session in IndexedDB and recorded in the
  project JSON (`spotpear.packs: [{id, url, hash}]`); a project registers its packs before the
  workspace renders. A pack that cannot be loaded leaves the project openable: its blocks render as
  placeholders with ✗ and a tooltip carrying the recorded URL, hash and the failure reason.
* Drivers are uploaded to `/lib/` with the program when missing or changed; nothing is frozen for
  packs. The first pack from a new origin asks once for confirmation.

## 5. Capability check and badges

* `vm.checkCapabilities({live})` merges: static (template calls vs the manifest's `api.json`,
  `requires.features` vs the board's features and buses), live API (`spotpear_board.api()` from
  the connected board), live probe (`spotpear_board.probe(request)`: I2C scan + ID registers,
  OneWire search, SD). Cached per board build; triggered on pack add, connect, firmware update,
  refresh button; block drop and project load are lookups.
* Badges: ✓ confirmed, ? cannot be determined (no board, bus without enumeration, address without
  an ID register), ✗ cannot run (function missing, feature absent, peripheral absent from a scanned
  bus). Upload is blocked only by ✗ blocks the project uses.
* Where: library cards, category headers, and the block itself (a leading image field defined in
  the block JSON, updated with the public Blockly field API). Requirement glyphs from a fixed
  vocabulary (`wifi ble i2c i3c spi uart onewire pwm adc dac i2s sd usb touch display audio-out
  audio-in battery`) render next to the badge. No changes to Scratch's libraries.
* Tooltips are computed on hover from the report: origin (bundled board / pack name, URL,
  version, hash), the functions the template calls and whether the board has them, each
  requirement with its reason, the probe outcome and time, one suggested action.
* Internal devices on a bus are declared in the board manifest and reported as board features.

## 6. First pack set

C3 header: GPIO, DS18B20 (OneWire, exact id), BMP280 and AHT20 (I2C with id registers), servo,
NeoPixel, buzzer (GPIO, always "?" until the user confirms).

## As implemented (part 2, 2026-09-08)

Interpretations made while implementing sections 3, 5 and 6; the code is the reference where they differ from
the prose above.

### Section 3, connect policy

* The serial link probes (`spotpear_board.info()`), then fetches `spotpear_board.api()` and classifies with
  `scratch-vm/src/devices/board-compatibility.js` (pure) into `no-firmware`, `unknown-build`, `incompatible`,
  `older`, `compatible`; the result travels as the `boardCompatibility` notification and the VM's
  `BOARD_COMPATIBILITY` event, with the board's `api.json` and `info().features` attached so the capability check
  can use them without a second round trip.
* A port that answers no REPL is still *discovered* (as "Unknown device (no MicroPython)") so the user can
  connect and press Reflash in the banner; nothing else is possible on it.
* `unknown-build` covers both a MicroPython without `spotpear_board` (uname only) and a `spotpear_board` without
  `api()`.
* A board API with a *newer major* is treated as compatible (the append-only rule promises nothing breaks); a
  manifest without `firmware.apiVersion` compares nothing and is compatible.
* The existing `firmwareUpdateRequired` notification stays as the "update available" note: the Upload button no
  longer refuses on it (the alert still shows). Uploads are refused only by `no-firmware`, `unknown-build`,
  `incompatible` (button disabled, reason in its tooltip) and by ✗ blocks in use (button enabled but the click
  shows the `uploadBlocked` alert; the offending blocks are in the tooltip).
* The banner lives in the hardware panel above the code editor (`components/board-banner`); its button calls
  the same `uploadFirmwareToPeripheral` flow the menu bar uses.

### Section 3, the image note and the flash (2026-09-10, session 8)

* The version strings are git hashes and order nothing, so the policy no longer calls a different
  image "newer". Each image's MicroPython build date travels with it: the board reports it
  (`info()["built"]`, or device-link reads it from `os.uname().version` on older images) and the
  stager records it (`firmware.built` in `firmware.json` and the manifest, from the banner string
  in `micropython.bin`). With both dates the note says "a newer … firmware is available" or "your
  board runs a newer … firmware than this editor ships" (no action); with one date missing or the
  same day it says "a different … firmware image is available" and offers it. Wording: "Your
  board's API 1.5.0 is compatible with the editor's API 1.5.0, but … (your image 78cb3d5bdb built
  2026-09-10, new image …)"; the detail line names both images.
* A flash from the editor re-probes the board once it is back on USB and republishes the
  compatibility (`_classifyBoard`, shared with the scan), so the banner never keeps a verdict about
  an image that is no longer on the board.

### Section 5, capability check and badges

* The merge is pure (`checkCapabilities` in `@spotpear/boards`), the VM's `runtime.capabilities` gathers the
  inputs, caches per `(board, compatibility, packs, probe time)` and emits `CAPABILITY_UPDATE`; it recomputes on
  pack add / remove, device load / unload, `BOARD_COMPATIBILITY`, disconnect and `checkCapabilities({live})`.
* Calls are resolved with the part-1 audit against the API in force: the live `api()` when a board is
  connected, else the manifest's `api.json`. A board without either yields `unknown`, an unresolved call
  `missing` (so an `older` board makes exactly the blocks that call its missing functions ✗).
* Feature checks use the union of the manifest's capability features and the live `info().features`. A board
  declaring no features at all gives `unknown`; a declared list missing the feature gives `missing`.
* A pack's peripherals apply to every block of the pack (no per-block peripheral mapping yet); a block's state
  is the worst of its own calls and its pack's state. GPIO / SPI / UART peripherals are always `?`.
* The feature vocabulary is `FEATURES` in the boards package (the design list plus `gpio`). Manifest `features`
  keep the firmware's informational descriptors verbatim (`display-128x128`, `buttons-2`, `pins-4`, `fat-vfs`,
  `led`, `espnow`, `ota`, `assets`); the C3 gained `gpio` (its `pins-4`), lost `touch` (the C3 has no touch
  peripheral) and the S3 gained `i2c` and `i2s` for its internal touch and codec devices, declared with their
  addresses under the new manifest `buses` section.
* The badge is a leading `field_image` (`SPOTPEAR_BADGE`) added to every device block's JSON by the VM
  (`withCapabilityFields`) and to hats by `toScratchBlockDefinitions`; requirement glyphs are one image field
  per feature of the pack's `requires.features` (board blocks carry none). The GUI swaps the badge image with
  `field.setValue(src)` on every report, on every block created (flyout, drop, load) and on toolbox
  re-renders (a MutationObserver on the toolbox); the category's colour bubble gets a `span.spotpear-category-badge` on its
  corner with the worst state of their blocks (the glyphs in the tooltip; `design-palette-search.md` decision 6); the pack-library and device-library cards show the badge and the
  glyphs.
* Tooltips are functions evaluated on hover (the part-1 passthrough), text from `blockTooltip`; placeholder
  packs keep their part-1 string tooltip (URL, hash, reason).

### Section 6, first pack set

* Six bundled packs `packs/c3-header-*` with pure-MicroPython drivers that import `PIN_MAP` from `spotpear.py`
  to map logical pins 1..4 to GPIOs. The I2C bus of the header is SDA GPIO6 / SCL GPIO7 (the firmware README's
  probe example); the OneWire search tries GPIO 1, 6, 21, 20.
* DS18B20 identity is the OneWire family code (`family: "0x28"`, a new peripheral key); BMP280 has the id
  register `0xD0` = `0x58` (a BME280's `0x60` reads as "not a BMP280"); AHT20 has no id register and stays `?`;
  GPIO, servo, NeoPixel and buzzer stay `?`.
* Driver upload compares the board's `/lib/<module>.py` bytes with the driver (one read) instead of a hash
  sidecar; `require_api("1.0")` is emitted because the C3's `api.json` has `require_api`.
* The hardware header (Upload button) sat under the menu bar (its wrapper's containing block is the page); it
  now starts below the menu bar. Found while writing the Playwright spec.

### Section 1, the API table on the wire (2026-09-09)

On the board `api()` failed with `MemoryError` as soon as a display program was resident (the C3
then has about 4 KB free): the frozen module rebuilt the whole table as a dict on the heap at
import (6.8 KB) and serialised it again (6.8 KB). API 1.1.0 freezes the table as string constants
only, in pieces of at most 120 characters, and adds `spotpear_board.api_lines()` returning them;
importing costs 272 bytes on the board and the editor prints the pieces one per line and joins
them (`device-link/src/api.ts`, falling back to the one-line `api()` on an API 1.0 board).

## Boards from a URL: their packs, a QR code, `?boardurl=` (decided 2026-09-10, session 9)

The device library's "Add a board from a URL" brought a board's blocks and firmware but not its
packs; the user wants one step, and two more ways to reach it. Decisions:

1. **A manifest may name its packs.** `packs: {"index": "<url>", "mode": "complement" | "replace"}`
   (a plain string is the index with mode `complement`); the index is the pack library's index
   format (`packsVersion`, `packs: [{id, url}]`), relative to the manifest. `complement` (default)
   lists the board's packs next to the bundled packs that apply to the board; `replace` hides the
   bundled packs for that board, so a vendor ships exactly the extensions it supports.
2. **The packs travel with the board.** Adding a board from a URL fetches the index and every
   pack, registers them with `source: "board"` and `boardId`, and caches them with the board; they
   come back with it at startup and leave with it when the board is removed. A pack the index
   cannot fetch does not fail the board: it is reported in the dialog and skipped. Bundled boards
   may use the same field (their bundled packs are already listed by the `boards` filter).
3. **A QR code fills the URL field.** A "Scan a QR code" button in the dialog opens the camera
   (`getUserMedia`, the rear camera when there is one) and decodes with the browser's
   `BarcodeDetector` when it supports `qr_code`, else with jsQR (a dependency of scratch-gui). The
   code may hold the manifest URL or an editor link carrying `?boardurl=`; both fill the field,
   nothing is added without pressing Add. No camera, or permission refused: the dialog says so and
   the field stays.
4. **`?boardurl=<manifest url>` at startup adds the board.** After the cached boards and packs are
   registered, the editor fetches, validates, caches and registers the board exactly as the dialog
   does, then selects it in the device library and removes the parameter from the address bar
   (`history.replaceState`). A board already in the library is selected, not re-added. A failure
   is logged and shown as the library's usual alert; nothing is flashed without the user.
5. **Not done here**: sharing a board *and* a project in one link, signing manifests, a vendor
   catalogue of boards (a "boards index" the library could browse).
