# @spotpear/boards

Board manifests for the SpotPear Scratch editor. A **board** is a folder:

```text
boards/<board-id>/
  manifest.json     identity, connection, firmware images, Python module
  blocks.json       block categories with Python templates, hat blocks
  icon.svg          the card in the device library (300x186; a photo is fine: wrap a downscaled
                    JPEG/PNG in an <svg><image> like the C3 and AMOLED icons, ~15-65 KB)
  connection.svg    optional: the connection-modal illustration, a cut-out with a transparent
                    background ("connectionIcon": "connection.svg" in the manifest); the card icon
                    is used when absent
  firmware/*.bin    optional: the images manifest.json points at
```

Everything the editor needs for a board comes from these files. The VM builds its device
from them (`getInfo()`, firmware descriptor, serial settings), the GUI builds the device
library card, the Events hat blocks and the toolbox from them, and the Python generator
installs one handler per block from the templates. The SpotPear C3 (`spotpear-c3-minitv-144`)
is defined this way and produces exactly the code the old hand-written generator did (see
[What the C3 migration proved](#what-the-c3-migration-proved)).

A folder under `boards/` with a `blocks.json` but no manifest is a **shared block set** (`common`):
boards splice its categories or blocks into their own `blocks.json` with `include` references, so a
block that behaves the same on every board is written once (see [Shared block sets](#shared-block-sets)).

Boards reach the editor two ways:

- **Bundled**: a folder under `boards/` of this package. `loadBundledBoards()` globs the
  folders at build time, so adding a folder and rebuilding is enough for the board to show up
  (`example-blink` is the proof: a second board with only LED, button and wait blocks).
- **From a URL**: the device library's "Add board from URL" card takes the address of a
  `manifest.json`, fetches it and the `blocks.json` and `icon.svg` it points at, validates
  them, stores the board in the browser (IndexedDB) and registers it in the VM. Cached boards
  are registered again at every start; a "Remove" control on the card forgets them.

## manifest.json

```jsonc
{
  "manifestVersion": 1, // the only version this package understands
  "id": "spotpear-c3-minitv-144", // folder id, kebab-case; the "board id"
  "deviceId": "spotpear", // [a-z][a-z0-9]*; VM device id, opcode prefix, saved in projects
  "name": "SpotPear C3-1.44",
  "vendor": "spotpear.com", // optional, shown as "Manufactor"
  "description": "...", // optional
  "mcu": "ESP32-C3", // optional, documentation
  "icon": "icon.svg", // relative to the manifest unless absolute
  "status": "wip", // optional: a draft board, see "Work-in-progress boards" below; absent = released
  "tags": ["microPython"], // optional, device library filter tags
  "helpUrl": "https://...", // optional, "Help" link
  "learnMoreUrl": "https://...", // optional, "Learn more" link
  "programMode": ["upload"], // upload | realtime (only upload is implemented)
  "connection": {
    "transport": "serial", // only serial today
    "baudRate": 115200,
    "pnpIds": ["USB\\VID_303A&PID_1001"], // optional, pre-filters the port picker
    "probe": { "bannerPrefix": "Spot" }, // optional, documents the os.uname().machine banner
    // optional, for a board on its maker's own MicroPython (the micro:bit):
    //   "probe": { "bannerPrefix": "micro:bit", "identity": "uname" }  the banner is the board's identity
    //   "filesystem": "flat"  no folders, no rename, no binascii: the program is written into main.py
  },
  "firmware": {
    // optional: boards that can be flashed
    "version": "51c793e3bd", // what the running firmware reports; mismatch prompts an update
    "chip": "esp32c3", // optional
    "flashSize": "16MB",
    "flashMode": "dio",
    "flashFreq": "40m", // optional; omitted = "keep"
    "images": [
      // urls relative to the manifest unless absolute
      { "name": "bootloader", "addr": "0x0", "url": "firmware/bootloader.bin" },
      { "name": "partitionTable", "addr": "0x8000", "url": "firmware/partition-table.bin" },
      { "name": "app", "addr": "0x10000", "url": "firmware/micropython.bin" },
    ],
    // the older shape {"bootloader": {addr, url}, "partitionTable": {...}, "app": {...}} is accepted too
    //
    // a board that takes a .hex through its DAPLink interface chip (the micro:bit) has instead:
    //   "flasher": "daplink",
    //   "images": [{ "name": "v2", "url": "firmware/<version>/<file>.hex", "size": 1239726, "sha256": "...",
    //                "usbBoardIds": ["9903", "9904"] }],   which interface (first 4 characters of its USB
    //                                                       serial number) gets this image; no "addr"
    //   "universal": { "url": "...", "size": ..., "sha256": "..." }   one file for every version, to copy
    //                                                                  onto the board's drive by hand
  },
  "blocks": "blocks.json", // relative to the manifest unless absolute
  "python": {
    "module": "spotpear", // the MicroPython module behind the blocks (documentation)
    "imports": ["from spotpear import *"], // lines every hat block adds to the program
    "setup": "import random\n...\ninit_display()\n\n", // emitted verbatim by the `begin` hat
  },
  // optional; `function` is what the board itself uses the pin for, shown in pin menus as "P3 (LED Col 3)".
  // `"usedByBoard": true` beside it says the board has something of its own on the pin (a column of its LED
  // display, a button), not merely a bus's usual place: the Wiring tab warns when a part is wired to it
  "pins": [{ "name": "P0", "capabilities": ["digital", "pwm"], "description": "...", "function": "..." }],
  // optional: capability features (FEATURES, below) plus the informational descriptors the firmware's
  // spotpear_board.info() reports (display-128x128, buttons-2, pins-5, fat-vfs, led, espnow, ota, assets)
  "features": ["display-128x128", "buttons-2", "gpio", "pwm", "adc", "i2c", "onewire", "wifi", "ble"],
  // optional: the buses the live peripheral probe scans (docs section 5); an `internal` bus lists the
  // devices soldered on it, which count as board features (the S3 declares i2c and i2s this way)
  "buses": {
    "i2c": [{ "bus": 0, "sda": 6, "scl": 7, "freq": 100000, "name": "header" }],
    "onewire": { "pins": [1, 6, 21, 20] }, // GPIO numbers the OneWire search tries
  },
  // optional: the display. Its size (else a display-WxH feature, else 128x128), the box sprite costumes are scaled
  // into (default half the display), whether the panel shows green and blue exchanged, and whether it shows one
  // colour only: `monochrome` makes the editor dither costumes and backdrops to black and white (the AI Dog's OLED)
  "display": {
    "width": 128,
    "height": 64,
    "spriteBox": { "width": 40, "height": 40 },
    "swapGB": false,
    "monochrome": true,
  },
  // optional: the versions of one board that differ in a few pins or parts (the micro:bit V1 and V2), below
  "variants": [
    { "id": "v2", "name": "V2" },
    { "id": "v1", "name": "V1", "mcu": "nRF51822" },
  ],
  // optional: choices a project makes for the board, stored on it at every upload (the micro:bit's Bluetooth
  // security), below
  "settings": [
    { "id": "ble-security", "type": "choice", "label": "Bluetooth security", "default": "just-works", "options": [] },
  ],
}
```

### Work-in-progress boards (`status: "wip"`)

A board written before it could be tried on the hardware (the SpotPear S3 AI Dog) carries `"status": "wip"`, the
only status there is (`BOARD_STATUSES`; absent means released). The device library shows such a board with a
"Work in progress" label on its card and a note under its description ("Draft: not yet tested on the real board.
There is no firmware to install for it yet."); it can still be chosen, so its blocks and the Python they make can be
tried and reviewed. A bundled WIP board has no `firmware` block and no `firmware/` folder
(`test/board-status.test.js`): the connect dialog offers no Flash button, and when the board does not answer like
a SpotPear firmware the banner says "This editor has no firmware for this board yet." instead of offering a
Reflash with no image. Its `api.json` is committed anyway (generated from the draft firmware by
`board-firmware/Makefile check-api`), so `test/boards-audit.test.js` still checks every block against it; the
firmware's `make stage-<BOARD>` and `make release-<BOARD>` refuse a WIP board (`WIP_BOARDS` in
`board-firmware/Makefile`) until it has been tried. To release the board: test it, remove `status`, stage and
release the firmware as for any board, and add the `firmware` block.

### Variants: one board in several versions

A board sold in versions that run the same blocks lists them in `variants`; the first is the one in force until
the person chooses another. A variant is `{id, name, description?, looks?, mcu?, bannerPrefix?, features?, pins?,
without?, facts?}`: `id` is kebab-case and unique, `looks` says how to tell the version apart by looking at it
(shown under its picture), `mcu` replaces the board's, `features` are added to the board's,
`pins` overlays the board's pins by `name` (each entry must name a pin of the board, once; its `function`,
`usedByBoard`, `remedy`, `description` and `capabilities` replace the board's), `without` lists what this version's firmware lacks from
`api.json` as `module` or `module.function`, `facts` states its memory (`ram`, `flash`, in bytes) and
`bannerPrefix` is the start of `os.uname().machine` on this version. A pin's `remedy` is an English sentence
saying how to free a pin the board uses itself (the micro:bit's LED columns: "Turn the LED display off with
display.off() to use this pin.").

`compareVariants(subject, uses, {variants?})` (`compare-variants.ts`) says what differs between the versions of
a board (its manifest as written) or of a part with versions, for what a kit uses of it (`uses: {pins: [{pin,
what}], calls: [module or module.function], notes: {versionId: text}}`). It returns the versions, the rows
where they differ (`pin`: a used pin a version uses itself, `warn` with the pin's `remedy`; `feature`: what a
version is `without`, `missing` when the kit calls it, else `info`; `fact`: `ram` and `flash` side by side;
`note`: the kit's) and `same`, the used pins no version uses itself. Its English texts are
`COMPARE_SENTENCES`, for the language packs.

`boardVariants(manifest)`, `boardVariant(manifest, id)` (the first when the id is unknown),
`withVariant(manifest, id)` (the manifest of that version; give it the manifest as written),
`withVariantApi(api, manifest, id)` (the API without what the version lacks), `variantOfBanner(manifest,
machine)` (the id whose `bannerPrefix` starts the banner, or null), `bundledPartsFor(manifest)` (the wiring
catalogue with the board's own part completed from that manifest, so a pad's note follows the version) and
`pinMenuText(pin)`. The VM keeps both manifests per board (`manifest` in force, `written`) and changes version
with `vm.setBoardVariant(deviceId, variantId)`; the editor's switch and where the choice is kept are in
`docs/design-microbit.md`.

`checkCapabilities` takes `board.variant: {name, fullApi}`: a block that the version's API cannot run but the
whole `api.json` could gets a first reason of kind `variant` ("BBC micro:bit V1 does not have this"), which the
editor shows as ✗ even with no board connected.

`deviceId` must not contain `_` or `-`: the VM strips vendor prefixes at the first underscore
and category ids must be letters and digits. A board's opcodes are
`<deviceId>_<categoryId>_<opcode>`; keeping a `deviceId` keeps old projects loading.

### Settings: choices a project makes for its board

A board may declare **settings** (`settings`): choices a project makes for the board that the editor stores on
the board at every upload, shown in the editor's Board settings dialog (Settings menu) when the selected board
has any. The micro:bit declares its Bluetooth security:

```jsonc
"settings": [
  {
    "id": "ble-security", // kebab-case, saved in projects
    "type": "choice", // the only type: one of the options
    "label": "Bluetooth security",
    "description": "How phones and tablets may connect to the micro:bit over Bluetooth. ...", // optional
    "default": "just-works", // what the board does by itself; a project saves only other values
    "requires": { "module": "spotpear_ble" }, // optional: the firmware module the statements need
    "options": [
      // from the most permissive to the strictest: extensions that disagree get the last one listed
      {
        "value": "open", // kebab-case, saved in projects
        "label": "No pairing required",
        "description": "Anyone nearby can connect without pairing. Nothing is encrypted.", // optional
        "python": "import spotpear_ble\nspotpear_ble.set_security(1)", // run after the program is written
        "raw": [
          // optional: the option in other systems' terms, read-only in the dialog's advanced view
          { "system": "CODAL", "name": "MICROBIT_BLE_OPEN", "value": 1 },
          { "system": "MakeCode", "name": "microbit-dal.bluetooth.open", "value": 1 },
        ],
      },
    ],
  },
]
```

The texts are English, translated by the editor's language packs like the board's description
(`settingTexts(manifest)` lists them). Every upload runs the `python` of the option in force on the board, the
default's too (the board keeps the last value stored), once the program is written and before the board restarts
with it. When the firmware has no `requires.module`, the upload still succeeds and says that the setting needs a
newer firmware (not for a default value: the board behaves that way already). The connect probe imports the modules
of `settingModules(manifest)` (`toLinkDescriptor` lists them as `modules`), so the dialog can say before an upload
that the connected board cannot apply a setting.

A project saves its values in `spotpear.settings`: setting id -> `{value, source}`, only values that are not the
default, `source` being `user` or `extension:<pack id>`. A pack asks for values in `targets.<board id>.settings`
(setting id -> option value); the MakeCode importer fills it from the extension's `pxt.json` `yotta.config` by the
options' `MakeCode` names (`makeCodeSettingValues`). `resolveBoardSettings(settings, stored, requests)` gives the
value in force and its source: the person's choice first, else what the loaded extensions ask (the option listed
last when they disagree), else a saved `extension:` value whose pack is not loaded, else the default; with notices
for the dialog (`conflict`, `overridden`, `unknown-value`). `settingsToStore` and `settingsToApply` give what the
project saves and what an upload runs.

## blocks.json

```jsonc
{
  "categories": [
    { "include": "common:pin" }, // a whole category of the `common` block set, verbatim
    {
      "id": "pin",
      "name": "Pins",
      "color1": "#4C97FF",
      "color2": "#3373CC",
      "color3": "#3373CC",
      "blocks": [
        {
          "opcode": "setDigitalOutput",
          "blockType": "command", // command | reporter | boolean
          "text": "set digital pin [PIN] out [LEVEL]", // [NAME] per argument, every argument once
          "arguments": {
            "PIN": { "type": "string", "menu": "pins", "default": "0" },
            "LEVEL": { "type": "string", "menu": "level", "default": "1" },
          },
          "python": { "code": "pin${PIN:field}.write_digital(${LEVEL=LOW})\n" },
        },
        "---", // separator in the palette
        { "include": "common:display", "blocks": ["drawPixel", "drawLine"] }, // those blocks of the set, spliced in here
        {
          "opcode": "readDigitalPin",
          "blockType": "boolean",
          "text": "read digital pin [PIN]",
          "arguments": { "PIN": { "type": "string", "menu": "pins", "default": "0" } },
          "python": { "code": "pin${PIN:field=0}.read_digital()", "order": "ATOMIC" },
        },
      ],
      "menus": {
        "pins": {
          "items": [
            { "text": "P0", "value": "0" },
            { "text": "P1", "value": "1" },
          ],
        },
        "level": {
          "acceptReporters": true,
          "items": [
            { "text": "high", "value": "1" },
            { "text": "low", "value": "0" },
          ],
        },
      },
    },
  ],
  "hats": [
    {
      "opcode": "event_whenspotpearbegin",
      "blockType": "hat",
      "text": "when spotpear begin",
      "python": { "hat": { "kind": "begin" } },
    },
    {
      "opcode": "event_whenspotpearbuttonpressed",
      "blockType": "hat",
      "text": "when button [KEY_OPTION] pressed",
      "arguments": {
        "KEY_OPTION": {
          "type": "menu",
          "options": [
            { "text": "A", "value": "a" },
            { "text": "B", "value": "b" },
          ],
        },
      },
      "python": {
        "hat": {
          "kind": "poll",
          "name": "on_button_${KEY_OPTION:field}",
          "condition": "button_${KEY_OPTION:field}.is_pressed()",
        },
      },
    },
  ],
}
```

### Arguments

| `type`        | palette                                 | notes                                                                                             |
| ------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `number`      | number shadow                           | with `min`/`max` a bounded shadow: `0..255` (uint8) or `0..1023` (uint10), the ranges the VM maps |
| `string`      | text shadow                             |                                                                                                   |
| `menu`        | dropdown                                | needs `menu` (a category menu) or, on hats, inline `options`                                      |
| `matrix`      | 5x5 LED matrix field                    | value is 25 `0`/`1` characters                                                                    |
| `matrix16x16` | 16x16 matrix field (`field_matrix_nxn`) | 256 characters                                                                                    |
| `color`       | colour picker                           | `#rrggbb`                                                                                         |
| `angle`       | angle picker                            |                                                                                                   |
| `boolean`     | hexagonal slot                          |                                                                                                   |

`string`/`number` arguments may also carry `menu`: a menu without `acceptReporters` becomes a
dropdown field on the block itself (read with `${NAME:field}`); a menu with `acceptReporters`
becomes a value input holding a menu shadow block (`<deviceId>_<category>_menu_<menu>`), read
with `${NAME}`. `default` is the value the palette pre-fills. Reporter blocks may set
`disableMonitor: true`. A block may carry `notes` (free text).

### Python (`python`)

| key           | meaning                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| `code`        | the template (below); commands end with `\n`, reporters/booleans are an expression                   |
| `order`       | precedence of a reporter's result, a `PyOrder` name (default `ATOMIC`)                               |
| `argOrder`    | precedence asked for `${NAME}` value inputs (default `FUNCTION_CALL`)                                |
| `imports`     | lines added to the program's import block when the block is used                                     |
| `definitions` | `{ "name": "def helper(): ..." }` printed after the imports, shared by name                          |
| `builtin`     | a generator built-in instead of a template (`legacyRgb`), for output that is computed, not templated |
| `hat`         | hats only, see below                                                                                 |

### Template syntax

| placeholder        | inserts                                                                |
| ------------------ | ---------------------------------------------------------------------- |
| `${NAME}`          | generated Python of value input NAME (at `argOrder`)                   |
| `${NAME:field}`    | the field NAME verbatim (`:menu` is an alias)                          |
| `${NAME:matrix}`   | the matrix input's digits (ATOMIC precedence)                          |
| `${INDENT}`        | the generator's indentation unit                                       |
| `${NAME=fallback}` | `fallback` when the input/field is empty; combine: `${VALUE:matrix=0}` |
| `${NAME\|hex}`     | `#rrggbb` → `0xrrggbb`                                                 |
| `${NAME\|strip}`   | remove one outer pair of parentheses                                   |
| `${NAME\|rows(N)}` | split into N rows of N characters joined by `:`                        |
| `${NAME\|quote}`   | Python string literal                                                  |

`python.definitions` (name → code, emitted once before the hats) are templates too, so a block can define
a default per field value: the Timers block's `on_timer_trigger_timer${TIMER:field} = None` keeps `set_timer`
valid when no "when timer expires" hat defines the callback, and a hat's `def` replaces it.

Fallback applies first, then the filters left to right: `${COLOR|hex|strip}`,
`${VALUE:matrix=0|rows(5)}`. `${NAME:statement}` is reserved (no C-block types yet); the
validator rejects it.

### Hats (`python.hat`)

| `kind`     | emits                                                                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `begin`    | the manifest's `python.setup` (or the hat's `preamble`) followed by the stack; `pass` when empty. `control_forever` directly under a begin hat becomes the main loop with `repeat()` |
| `poll`     | `def <name>():` in the libraries block plus `if <condition>: <name>()` in `repeat()`                                                                                                 |
| `function` | `def <name>(<params>):` in the libraries block (a callback the firmware calls, e.g. a timer)                                                                                         |

`name`, `condition` and `suffixKey` are templates over the hat's fields (`:field` only). Two
hats with the same fields are numbered (`on_button_a`, `on_button_a1`); `suffixKey` chooses the
numbering key (the C3 shares one key between its button and timer hats to keep its historic
output). Every hat adds the manifest's `python.imports`, or its own `imports`.

## Shared block sets

`boards/common/blocks.json` holds the categories both SpotPear boards share: **Pins** (`set_pin`, `set_pwm`,
`read_pin`, `read_analog`, `pin_touched` on the manifest's pins; C3 only), **Timers** (`set_timer`), **Display** basics (`draw_pixel`,
`draw_line`, `draw_circle`, `draw_rectangle`, `clear_screen`, `set_screen_background_color`) and
**Console** (`print`). A set is a folder with only a `blocks.json`; it has no manifest, no icon, no hats
(hat opcodes carry a device id) and may not include other sets. `loadBundledBlockSets()` lists the
bundled ones.

A board references a set from its `blocks.json` in two ways:

| entry                                                                               | effect                                                                                                                                            |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ "include": "common:timer" }` in `categories`                                     | the whole category (id, name, colours, blocks, menus) is copied                                                                                   |
| `{ "include": "common:display" }` in a category's `blocks`                          | every block of that set category is spliced in at this position (separators included) and the menus those blocks use are copied into the category |
| `{ "include": "common:display", "blocks": ["clearDisplay", "setBackgroundColor"] }` | only the listed blocks, in the listed order                                                                                                       |

`validateBlocks(input, {sets})` checks the references (unknown set, category or block; duplicate
opcodes or category ids after resolution; a menu the category already defines differently) and
returns the **resolved** catalogue, so the VM registry, the GUI board loader and the generator never
see an include. `sets` defaults to the bundled ones; a board added from a URL can therefore reference
`common:*` too. The order in the board's file is the order in the palette: the C3 keeps its own
`setLED` first, then the shared drawing blocks, then its `show*` blocks, and resolves to exactly the
catalogue it had before the set existed (`test/fixtures/spotpear-c3-blocks.resolved.json`, checked by
`test/bundled.test.js`). The C3's `show` and `rgb` blocks stay board-local because their legacy shapes
(the `font` dropdown with its `size, 'Family'` items, the `legacyRgb` built-in) must not reach other boards; `Sensor` and `Wireless` are C3
hardware.

## The SpotPear S3-1.43 AMOLED (`spotpear-s3-amoled-143`)

Device id `spotpears3amoled` (device ids cannot contain `_`), ESP32-S3, 466x466 round AMOLED with a
CST820 touch controller, ES8311/ES7210 audio, battery. The firmware images are fetched from
`static/firmware/spotpear-s3-amoled-143/` (staged by `board-firmware/Makefile stage-SPOTPEARS3AMOLED143`,
which also writes a `firmware.json` there; the manifest lists the same three images, version
`275f29f5c6`). Every block template calls the board's `spotpear.py` (WS7) or one of its frozen modules
(`power`, `cst820`, `ble_serial`); drawing helpers the firmware does not have (`draw_arc`,
`draw_rounded_rectangle`, outlines, `rgb`) and the named-shape animation layer are emitted into the
program as `python.definitions` on top of the firmware's LVGL objects.

| category   | blocks (Python)                                                                                                                                                                                                                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Display    | `common:display` pixel/line/circle/rectangle; rectangle and circle outlines, rounded rectangle, arc (definitions); `show` text with a real size (`display_text_at_position`); `showImage16x16` in a colour (`draw_grid`); `common:display` clear/background; `set_brightness`; `rgb` reporter; `SCREEN_WIDTH` / `SCREEN_HEIGHT` |
| Animation  | named LVGL objects: `create_shape` (circle/rectangle), `create_text`, `move_shape`, `glide_shape` (tween over `lv.anim_t`, waits for its duration), `show_shape`, `fade_shape`, `remove_shape`, `shape_x` / `shape_y`                                                                                                           |
| Touch      | `touch_get()[0..3]`: touched?, touch x/y, `gesture is [...]?`, gesture name (`cst820.gesture_name`), `touch_in(x, y, w, h)`                                                                                                                                                                                                     |
| Sound      | `play_tone` (Hz, or a note menu with reporters), `play_wav`, `set_volume` (menu with reporters), `audio_off`                                                                                                                                                                                                                    |
| Microphone | `mic_level()`, `record_wav(path, ms)`                                                                                                                                                                                                                                                                                           |
| Power      | `battery_voltage()`, `battery_percent()`, `is_charging()`, `power.lightsleep`, `power.deepsleep`, `power.reset`                                                                                                                                                                                                                 |
| Board      | `set_led`, `get_button(1..3)` (click, long press, double click), `BOARD`, `board_info()`, `gc.mem_free()`, BLE connected? (`ble_serial.serial().conn`)                                                                                                                                                                          |
| Timers     | `common:timer` (`set_timer`)                                                                                                                                                                                                                                                                                                    |
| Console    | `common:console` (`print`)                                                                                                                                                                                                                                                                                                      |
| Events     | `when board starts` (begin), `when button [click/long press/double click]` (poll `get_button`), `when timer [A..E] expires` (function `on_timer_trigger_timerN`), `when screen touched` (poll `touch_get()[0]`), `when [gesture] on screen` (poll `touch_get()[3] == id`)                                                       |

There is no `when BLE connected` hat: `ble_serial.py` exposes the connection only as the `conn`
attribute (plus DTR/RTS callbacks), and a polled hat would fire on every loop while connected; the
`BLE connected?` boolean covers the use case until the firmware offers a connect callback.

`demos/` holds one Scratch project per category (`demos/README.md` says what each shows on the
board) with the Python it generates next to it; `scripts/build-demos.mjs` rebuilds the projects from
`scripts/demos/amoled.mjs`, `test/demos.test.js` checks they only use the board's and the core
opcodes and together cover every block, and the generator's `test/amoled-blocks.test.js` holds the
golden Python of every block and of every demo.

## The SpotPear S3 AI Dog (`spotpear-s3-ai-dog`, work in progress)

Device id `spotpears3aidog`, ESP32-S3, a 128x64 monochrome I2C OLED (SSD1306 or SH1106, not yet known), four leg
servos, an NS4168 I2S amplifier and speaker, a battery and the BOOT button. Written before the dog arrived:
`"status": "wip"`, no firmware block, no pins (which GPIOs the dog exposes, if any, is not known yet). The pin table, what is known and what is to
be verified, and the checklist for the day it arrives are in `README.ESP32-S3-AI-Dog.md` at the repository root.
The blocks reuse the BOX's (display, animation, sound, power, board, timers, console) and add a **Legs** category:

| block                                                                 | Python                       |
| --------------------------------------------------------------------- | ---------------------------- |
| pose [stand / sit / lie down / bow]                                   | `dog_pose("stand")`          |
| walk [forward / backward / turn left / turn right] N steps at speed S | `dog_walk("forward", 2, 50)` |
| wave a paw N times                                                    | `dog_wave(3)`                |
| set [leg] leg to A degrees                                            | `set_leg(1, 90)`             |
| move [leg] leg to A degrees in T ms                                   | `move_leg(1, 90, 300)`       |
| angle of [leg] leg                                                    | `leg_angle(1)`               |
| relax [all legs / leg]                                                | `relax_legs(0)`              |
| trim [leg] leg by D degrees                                           | `set_leg_trim(1, 0)`         |

Legs are numbered 1 front left, 2 front right, 3 back left, 4 back right. Its manifest's `display` says
`monochrome: true`: sprite costumes and backdrops are dithered to black and white in the editor (Floyd-Steinberg,
`scratch-gui/src/lib/dither.js`) and the firmware lights every pixel whose colour has a channel at half or more.

## Block packs

A **pack** is a `blocks.json` category set that attaches to one or more boards (TODO 39): a folder with a
`pack.json`, a `blocks.json` (the same shape as a board's, `include` references allowed), an optional icon and
an optional MicroPython driver. Bundled packs live under `packs/<id>/` (`example-led-strip` is the proof that a
folder shows up: a WS2812 strip over the `neopixel` module); the editor's Extensions button in upload mode opens
the pack library, and "Add from URL" takes a `pack.json` or an **index** that lists packs.

```jsonc
{
  "packVersion": 2, // 1 and 2 are understood; 2 adds engines (below) and "provides"
  "id": "example-led-strip", // kebab-case, unique across packs
  "name": "LED strip",
  "description": "...", // optional
  "version": "1.0.0", // optional, semver
  "icon": "icon.svg", // optional, relative to pack.json unless absolute
  "boards": ["spotpear-c3-minitv-144", "*"], // board ids, or "*" for any board
  "requires": {
    "api": ">=1.5", // optional: matched against the board's firmware.apiVersion (same major, at least this)
    "features": ["gpio"], // optional: from PACK_FEATURES (gpio wifi ble i2c i3c spi uart onewire pwm adc dac
    // i2s sd usb touch display audio-out audio-in battery), checked against the board manifest's features
  },
  "peripherals": [
    // optional: what the capability probe (TODO 41) looks for
    {
      "id": "bmp280",
      "name": "BMP280",
      "bus": "i2c",
      "addresses": ["0x76", "0x77"],
      "idRegister": { "reg": "0xD0", "len": 1, "expect": ["0x58"] },
    },
    { "id": "ds18b20", "name": "DS18B20", "bus": "onewire", "family": "0x28" }, // OneWire family code (first ROM byte)
    { "id": "ws2812", "name": "WS2812 strip", "bus": "gpio" }, // bus: i2c | onewire | gpio | spi | uart
  ],
  "driver": "ledstrip.py", // optional: uploaded to /lib/ (the top level without folders); blocks `import ledstrip`
  "blocks": "blocks.json", // relative to pack.json unless absolute
  "provides": {
    // optional (format 2): engines the pack adds to the board, see "Engines" below
    "engines": [
      {
        "protocol": "audio",
        "id": "pcm5102",
        "name": "PCM5102 DAC",
        "pins": [{ "role": "BCLK" }, { "role": "LRCLK" }, { "role": "DATA" }],
        "sampled": true,
        "tones": false,
        "rates": [16000, 22050],
      },
    ],
  },
}
```

An index: `{ "packsVersion": 1, "name": "C3 header packs", "packs": [{ "id": "...", "url": "bmp280/pack.json" }] }`
(URLs relative to the index unless absolute).

Pack categories are appended to the selected board's categories, so their opcodes are
`<deviceId>_<categoryId>_<opcode>`; a category id the board (or another pack for that board) already has is
rejected. Pack menus may use `"source": "pins"` like board menus (the items are the board's pins). The VM keeps a
`PackRegistry` (`runtime.packs`), `vm.addBlockPack(pack, blocks, {baseUrl, url, hash, source, icon, driver})`
registers a pack, and a project records its packs as `spotpear.packs: [{id, name, url, hash, boards,
categories: [{id, name, blocks: [{opcode, blockType}]}], hats}]`; on load the packs are registered before the
device (through `runtime.packResolver`, the GUI's IndexedDB store), and a pack that cannot be resolved becomes
grey placeholder blocks (`✗ <pack name>: <opcode>`, tooltip with the URL, hash and reason) so the project still
opens. The audit (below) runs for packs too, with the driver's functions described by `moduleFromPython`.

`validatePack`, `assertPack`, `validatePackIndex`, `assertPackIndex`, `packAppliesToBoard`, `apiSatisfies`,
`clashingCategoryIds`, `driverModuleName`, `loadBundledPacks`, `getBundledPack`; schemas in
`schema/pack.schema.json` and `schema/pack-index.schema.json`.

### The C3 header packs (design section 6)

Six bundled packs (format 2) for the MiniTV's header (IO1, IO6, IO7, IO20, IO21 and GND; the pin packs translate a
pad through `spotpear.pin_gpio`, the I2C pack takes the engine object of `enable I2C #n`), each with a pure-MicroPython driver on the frozen `machine`,
`onewire`, `ds18x20`, `neopixel`, `time` and `struct` modules:

| pack                     | driver                                                                                                                                            | peripherals (probe outcome)                                                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `c3-header-gpio`         | `c3gpio.py`: toggle, pulse, read with pull-up, pulse length                                                                                       | header wiring: GPIO, always `?`                                                                                                                |
| `c3-header-ds18b20`      | `ds18b20.py`: count, temperature °C / °F, re-scan                                                                                                 | DS18B20: OneWire family `0x28`, `✓` when a ROM of that family answers on a header pin                                                          |
| `c3-header-bmp280-aht20` | `envsensor.py`: `EnvSensor(i2c)` — BMP280 temperature / pressure / altitude, AHT20 temperature / humidity, device list; one object per I2C engine | BMP280 at `0x76`/`0x77` with id register `0xD0` = `0x58` (`✓`, `✗` on a BME280's `0x60`); AHT20 at `0x38` without an id register (`?` at best) |
| `c3-header-servo`        | `servo.py`: angle, pulse width, release (50 Hz PWM)                                                                                               | servo: GPIO, `?`                                                                                                                               |
| `c3-header-neopixel`     | `pixels.py`: init, pixel, fill, show, clear, brightness, rainbow, shift, wheel, count                                                             | NeoPixel chain: GPIO, `?`                                                                                                                      |
| `c3-header-buzzer`       | `buzzer.py`: tone, note, melody (`C4:1 E4:1 R:2`), start / stop, note frequency (PWM square wave)                                                 | passive buzzer: GPIO, `?`                                                                                                                      |

`test/boards-audit.test.js` audits every one of them against the C3's `api.json`; the generator's
`test/packs.test.js` keeps a golden program per pack (`test/fixtures/packs/`).

### The Pybit pack (docs/design-kits.md)

`packs/pybit` drives Siyeenove's Pybit robot car on the micro:bit, written by hand from Siyeenove's MIT-licensed
MakeCode extension `pxt_pybit` (its register map and its block wording). Four categories: **Pybit car** (go, turn,
turn in place, stop; each wheel, brake or coast, speed offset), **Pybit lights** (the two RGB headlights; the two
NeoPixels on P8), **Pybit sensors** (the three line sensors on P14 to P16, the sonar on P13/P12, battery level and
voltage, the helper chip's firmware version) and **Pybit servos** (S1 to S3). `pybit.py` talks to the helper chip
at I2C `0x2A` and is written next to `main.py`. MakeCode's IR blocks and Bluetooth app commands are not in it:
"on IR receiving" needs a decoder in the background, and decoding a real remote by polling is not proven yet.
The driver takes about 4.4 KB of heap once imported but needs about 18 KB free to compile, so it runs on a
micro:bit V2, not a V1. The generator's `test/pybit-pack.test.js` holds every block's Python.

**The guided hardware check** (`packs/pybit/hw-check/pybit_check.py`) is for a person with the car in hand. It
lives with the pack rather than in `board-firmware/hw-tests`, whose suites run unattended and never move anything,
and in a subfolder so the editor does not bundle it with the pack's drivers. With the micro:bit V2 in the Pybit and
`pybit.py` on the board, from this package's folder:

    mpremote connect /dev/ttyACM1 resume exec "MODE = 'line'" run packs/pybit/hw-check/pybit_check.py

`MODE` is `line` (white paper, a black line under the middle sensor, lifted), `sonar` (a hand at 10, 20 and 30 cm,
then nothing), `motors`, `all` (the three in turn, the default) or `info` (the version and battery voltage only).
The display shows each step's number: button A runs it, B skips it, and a step left for 10 minutes is skipped.
Results go to the serial console. **`motors` turns the wheels:** hold the car in the air. Each wheel runs forward at
40% for 1.5 s, with an arrow towards it (the display faces the car's front, the sonar side, so the left wheel's
arrow points east), the micro:bit's microphone and accelerometer as witnesses and the battery read during the run;
the wheels are stopped at the end whatever happens.

What it found on 2026-12-19:

- With no battery the wheels did not move and the battery read 0 mV. With 4.9 V both wheels ran forward, towards
  the sonar, and stopped (seen by eye).
- While a motor ran, the microphone's mean level rose from 0 to 2-9, the accelerometer's wobble rose about 5x over
  the still baseline, and the battery sagged 50-100 mV. The right motor was the louder one in all 3 runs.
- The sonar gave about 5, 14 and 55 cm for a hand at roughly 10, 20 and 30 cm (rough hand placement), with
  `pybit.sonar()`, which follows Siyeenove's code.
- The line sensors are not checked over a real line yet.

### Driver upload and `require_api`

When a program imports a pack's driver module (`import ds18b20`), the VM sends the driver along with the upload and
the serial link writes it to `/lib/<module>.py` before `main.py`, skipping the write when the board already holds
the same bytes (one read per driver; no hash sidecar). A board without folders (the micro:bit) gets it next to
`main.py` as `<module>.py`. Generated programs open with
`require_api("<major.minor>")` of the manifest's `firmware.apiVersion` only when the board's `api.json` lists
`require_api` in its main module (`requireApiVersion` in the generator); a board API without it gets no such line.

### Fetched drivers (`fetch`) and the compatibility layer

A format-2 pack may name a driver that lives in its own repository instead of shipping one
(docs/design-driver-import.md): `fetch: {module, sources: [{name, repo, version, licence, files: [{url, sha256,
as}]}], compat}`. The editor fetches every file when the pack is added, refuses one whose sha256 differs, and the
VM uploads them to `/lib/<as>` (folders made as needed) when the program imports `module` (or another of the
fetched top-level modules), together with the named modules of the compatibility layer. `version` is a tag or a
commit and a `raw.githubusercontent.com` URL must be at it; `as` paths are unique. None of the fetched code is in
this package. `fetchedModuleNames(pack)` lists the top-level modules a fetch list provides.

The compatibility layer is ours, in `compat/` (`compatModules()`, `COMPAT_MODULES`): `busio` (I2C and SPI over
`machine.I2C` / `machine.SPI`), `digitalio` (over `machine.Pin`), `board` (engine #1 buses, pin names),
`spotpear_time` (`time` plus `monotonic()`) and `spotpear_parts` (installs `spotpear_time` as `time` when the
built-in has no `monotonic`, finds an I2C address with a clear error, throttles `measure()`), and
`spotpear_screens` (an attached display as an LVGL screen of its own, for the drawing blocks or beside the board's
screen). A pack that lists one module lists the modules it imports too (`COMPAT_NEEDS`: `spotpear_parts` needs
`spotpear_time` and `busio`). Its host tests are `board-firmware/tests/compat_layer.py` and `compat_screens.py`;
`tools/driver-import/boardcheck` runs the curated packs on a board against fake devices.

### Engines: how a pack borrows a bus, and how it adds a sound output (format 2)

`docs/design-engines-and-packs.md`. A program creates numbered **engines** with the common Engines
blocks (`enable I2C #1 SDA [IO6] SCL [IO7]`, `enable UART #1 …`, `enable SPI #1 …`, `enable PWM #1 on
[IO21]`, `buzzer #1 on [IO1]`); the firmware keeps one `machine.*` object per engine
(`spotpear.i2c(1)`, `uart(1)`, `spi(1)`, `pwm(1)`) and a pin belongs to one engine at a time. The board
manifest lists what exists (`engines: {i2c: {count: 3, implicit: [1], soft: 2}, …}`, `pins: [{name:
"IO6", id: 2, gpio: 6, capabilities: [...]}]`), and the editor's **pin plan** (`planMeta`,
`computePinPlan`) flags conflicts on the blocks (✗ badge, the reason as tooltip, Upload refused).

A pack that needs a bus never constructs one. Its driver is a class that takes the engine object:

```python
# envsensor.py, uploaded to /lib/
class EnvSensor:
    def __init__(self, i2c):        # the machine.I2C of "enable I2C #n" (spotpear.i2c(n))
        self.i2c = i2c
    def bmp_temperature(self): ...
```

and its blocks carry an engine dropdown plus an `instance` that constructs the object once, in the
program's setup, per engine number:

```jsonc
{
  "opcode": "bmpTemperature",
  "blockType": "reporter",
  "text": "BMP280 on I2C [ENGINE] temperature (°C)",
  "arguments": { "ENGINE": { "type": "string", "menu": "i2c", "default": "1" } },
  "python": {
    "code": "${INSTANCE}.bmp_temperature()",
    "instance": { "name": "env", "code": "envsensor.EnvSensor(i2c(${ENGINE:field}))" },
    "imports": ["import envsensor"],
  },
}
// menus: { "i2c": { "source": "engines:i2c:enabled" } }   ->  the I2C engines the workspace enabled
```

generates `_env_1 = envsensor.EnvSensor(i2c(1))` in setup and `_env_1.bmp_temperature()` in the block.
Two blocks with the same instance `name` and engine number share the object; a block with `instance:
{ "name": "env" }` (no code) only refers to it. Pin-owning packs (servo, NeoPixel, buzzer, DS18B20)
keep a pin argument (`"menu": "pins"`, `"source": "pins"` lists the board's pads by silk name, the
value is the pad's id) and translate it with `spotpear.pin_gpio(pin)`; the plan still sees the claim.
Menu sources: `pins`, `pins:<capability>`, `engines:<protocol>` (every instance of the manifest, for
enable blocks), `engines:<protocol>:enabled` (only the instances the workspace enabled, for blocks that
use one: the editor lists them from the enable blocks when the dropdown opens, and offers "enable
I2C #n first" with an empty value until one exists, which the pin plan flags), `engines:audio` /
`engines:audio:enabled` (the sound outputs, value `kind:n`), `project:sprites`, `project:costumes`,
`project:sounds` (the names in the project, filled when the dropdown opens; with `acceptReporters`
a variable can be dropped on the menu, and the generator quotes the value). Block-level `engine: { "provides": "i2c", "number": "N" }` marks an enable block
(`python.hoist: "engines"` sends its line to the program's setup); `engine: { "needs": "audio" }`
marks a block that needs a sound output in the workspace.

A pack that **adds a sound output** declares it under `provides.engines` (`protocol: "audio"`; `id` is
the kind), ships a driver object with the backend interface (`tone(freq, ms)`, `set_volume(percent)`,
optional `tone_start(freq)` / `tone_stop()`, and for sampled sound `start(rate, channels)` /
`write(buf)` → bytes taken / `stop()`), and gives its enable block `engine: { "provides": "<id>",
"number": "N" }` with a hoisted template that registers it:
`spotpear.register_sound_output("pcm5102", ${N:field}, pcm5102.Dac(spi(${SPI:field})))`. The common
Sound blocks (`play note`, `play tone`, `set volume`, `stop all sounds`) then play through it once a
`sound output is …` block of the pack selects it (`set_sound_output("pcm5102", 1)`), or from the start
when it is the only output. `sampled: false` outputs (a buzzer) get tones only.

#### Sampled sound on the MiniTV: the PDM output and the play-sound blocks (2026-09-10)

The C3 has no DAC and the MiniTV no amplifier, but the C3's I2S controller has a **PDM
transmitter**: 16-bit mono PCM goes by DMA into a hardware sigma-delta modulator and one header pin
carries a 1-bit stream at a few MHz whose pulse density is the waveform. No decoder chip is
involved: anything that low-passes the stream turns it back into audio. The Engines block

```
PDM output #[1] on [IO1]  CLK [none ▾ | pin]
```

(`enablePdm`, `engine.provides: "pdm"`, manifest `engines.pdm: {count: 1, audio: true, sampled:
true}`) claims the DATA pad, and the CLK pad only when one is chosen; the plan reports a second
instance ("this board has pdm #1..1") since the chip has one I2S controller. Without a clock pin
the firmware runs the DAC line mode (PDM clock 6.144 MHz whatever the sample rate); with one, the
codec line mode (PDM clock = 128 × rate, 2.048 MHz at 16 kHz). Three ways to wire it:

1. **A passive piezo between the pin and GND** (CLK none). Nothing else needed: the disc's
   capacitance and its mechanical response are the filter. Quiet, because a piezo gets only the
   3.3 V swing of a GPIO, and a disc favours 2–4 kHz, so speech and effects come through while low
   notes barely do. Measured on the MiniTV with a bare disc on IO1: the Scratch "Meow" sample is
   recognisable, a full-scale 440 Hz tone is not audible, and the GPIO drive strength setting
   makes no difference (a capacitive load is limited by voltage, not current).
2. **An RC low-pass into an analogue amplifier and a speaker** (CLK none). About 1 kΩ in series
   and 10 nF to GND from the pin, into a small class-D module such as a PAM8302 (3.3 V, or the 5 V
   charge pad on the back of the MiniTV), into a speaker. This is the loud option; a GPIO cannot
   drive a speaker coil itself, and the 6 MHz PDM clock is far above what the RC passes.
3. **A PDM-input amplifier** (CLK = a second pin). MAX98358-style chips take the data and clock
   lines directly, no filter; the firmware uses the codec line mode for them. Two header pins.
   Untested here (no such module on hand).

The common Sound category gained `play sound [Meow] until done` and `start sound [Meow]`
(`sound_play(name, wait)`; `engine.needs: "sampled-audio"`, so the plan says "no output for
sounds: add a PDM output block" while only a buzzer is enabled; the AMOLED codec is `sampled`
too). The name is the sound's name in the project (a `project:sounds` dropdown that accepts a
reporter; projects saved with the earlier text input still generate the same call): at Upload the editor encodes every sound the program plays as mono IMA ADPCM WAV (256-byte
blocks) at the rate chosen in the Sounds tab (8 / 16 / 22.05 / 32 kHz, default 16), the editing
sprite's sound first, and writes it to `/assets/sounds/<name>.wav` next to an `index.json`
mapping names to files, skipping files the board already has (device-link `sounds.ts`, the
firmware `spotpear_sound`). One voice per board: a new sound or a note replaces what plays. The
PDM output's tones are sine waves generated in C; the buzzer keeps its square wave.

## The BBC micro:bit (`bbc-microbit`)

Device id `bbcmicrobit`, variants `v2` (nRF52833) and `v1` (nRF51822). The blocks generate stock micro:bit
MicroPython (`from microbit import *`, `music`, `radio`), not the SpotPear API; pin blocks call the helper
`_pin(n)`, which returns `pin0` … `pin20` by number. Its `api.json` is written by hand from the micro:bit
MicroPython documentation (no firmware is built here; `test/boards-audit.test.js` lists the boards whose API is
hand-written). Its `firmware` block has `flasher: "daplink"`: the images are the official MicroPython .hex
files (v1.1.1 for V1, v2.1.2 for V2), chosen by `usbBoardIds`, and `universal` is both in one file; the block
is written by `board-firmware/tools/stage_microbit.py` from `board-firmware/microbit/sources.json`, and
`toFirmwareDescriptor` gives the VM `{flasher, images, universal}` for it. It has no `apiVersion`. The board is
connected to and uploaded to as it is: `connection.probe.identity: "uname"` makes a banner that starts with
`probe.bannerPrefix` the board's identity (there is no `spotpear_board` to ask), and `connection.filesystem:
"flat"` makes the upload write `main.py` in place. `toLinkDescriptor(manifest)` gives the VM's link these two
facts (`{board, name, identity, bannerPrefix, filesystem}`, or null for a board that needs neither).
`docs/design-microbit.md` has the pin table of both versions and what was measured on a real board.

## Features, badges and the capability check (design section 5)

`FEATURES` is the capability vocabulary: `gpio pwm adc dac touch i2c i3c spi uart onewire i2s sd usb wifi ble
display audio-out audio-in battery`. A pack's `requires.features` must come from it; a manifest's `features` may
also carry the informational descriptors the firmware reports (`display-128x128`, `buttons-2`, `pins-5`,
`fat-vfs`, `led`, `espnow`, `ota`, `assets`), which never satisfy a requirement. Every capability feature has a
16x16 monochrome glyph (`featureGlyph`, `featureGlyphDataUrl`) rendered next to badges and on library cards.

Badges are `ok` (✓), `unknown` (?) and `missing` (✗): `badgeSvg`, `badgeDataUrl`, `badgeStateOf`, and
`withCapabilityFields(json, state, features)` puts the badge (a `field_image` named `BADGE_FIELD`) and the
requirement glyphs at the head of a scratch-blocks definition; `toScratchBlockDefinitions` does this for hats,
the VM's runtime for every other device block, and the GUI swaps the image through the field API as reports
arrive.

`checkCapabilities({board, packs, live})` is the pure merge behind `vm.checkCapabilities()`: every block's
template calls against the API in force (the connected board's `api()` when there is one, else the manifest's
`api.json`; `unknown` without either), a pack's `requires.api` / `requires.features` against the board's API
version and features (manifest plus the live `info()` list; a board that declares no features at all yields
`unknown`, an absent feature `missing`), and the pack's `peripherals` against the last probe (`peripheralState`:
found with a matching id register `ok`; found without one, bus not scanned or GPIO-only `unknown`; absent from a
scanned bus or id mismatch `missing`). A block is the worst of its own calls and its pack; `blockTooltip` renders
origin, calls, requirements, probe outcome and one action; `missingOpcodes` is the upload gate.

## The board API and the audit

Boards expose a snake_case function API in their `spotpear.py` (`set_pin(n, level)`, `get_button(n)`,
`radio_send(text)`, ...; see `docs/design-packs-and-capabilities.md`). The firmware build writes
`boards/<id>/api.json` (`{apiVersion, board, modules: {<module>: {functions: {<name>: {params, required, varargs,
kwargs}}, constants, classes}}}`, `schema/api.schema.json`), and the manifest's `firmware.apiVersion` says which
version the image freezes. `loadBundledBoards()` exposes it as `board.api`.

`auditBlocks(blocks, apiJson, {module, externalModules, modules, extra})` extracts every call of every block
(`extractCalls`: `python.code`, hat conditions, the `python` of menu items read with `${NAME:item}`, helper
`definitions`) and resolves it: Python built-ins, the block's own helpers (a shared helper must be declared by
every block that calls it; calls to it are checked against its `def` line), the board's main module and its
classes, dotted calls against their `api.json` module; MicroPython's own modules (`machine`, `gc`, `lv`, ...)
are skipped. Problems are `{opcode, call, kind: missing | too-many-positional | unknown-keyword |
missing-required, detail}`; `test/boards-audit.test.js` expects none for every bundled board (and every bundled
pack on every board it applies to), so CI fails on a template call the firmware lacks (TODO 36).

### Template additions for the own API

- `${NAME:item}` inserts the `python` text of the selected menu item (its value when the item has none): the C3's
  button menu keeps its saved values `a`/`b` while the palette says K1/K2 (the silk names of the buttons on IO8
  and IO10) and the code says `get_button(1, 'pressed')`; the block's second dropdown (`pressed` | `released`,
  `${EVENT:field=pressed}` so a project saved before it defaults to pressed) is a debounced change of state
  (API 1.7.0); the button hat's options carry `get_button(1) and get_button(2)` for K1+K2.
- A menu with `"source": "pins"` (or `"pins:<capability>"`) lists the manifest's pins (value = index) and may omit
  `items`; `toDeviceInfo(manifest, blocks)` resolves it. The C3's pin blocks take a numeric input holding that menu
  shadow, so a pin can also be a number or a reporter; projects saved with the older dropdown field are upgraded
  on load (the C3's `upgrades.json`, step 1 → 2). A pin menu whose declared default is no pin of the board (the
  common blocks say `0`) opens on the board's first pin, and the pin plan marks a block naming a pin the board
  does not have.

## Upgrading saved projects (`blocksVersion`, `upgrades.json`)

A saved project records the board's `blocksVersion` (`device.blocksVersion`) and the editor format
(`spotpear.format`). When a board's blocks change shape in a way saved projects notice (an argument moves from a
field to an input, an opcode or a menu value changes), bump `blocksVersion` in the manifest and add a step to the
board's `upgrades.json` (named by `"upgrades"`); the steps must run without gaps up to `blocksVersion`. Before
bumping, save a project at the old version into the fixtures. Steps are data, applied to the saved JSON:

```json
{
  "upgradesVersion": 1,
  "steps": [
    {
      "from": 1,
      "to": 2,
      "description": "why",
      "rules": [
        {
          "rule": "fieldToInput",
          "opcode": "spotpear_pin_readDigitalPin",
          "field": "PIN",
          "input": "PIN",
          "shadow": { "opcode": "spotpear_pin_menu_pins", "field": "pins" }
        }
      ]
    }
  ]
}
```

Rules: `renameOpcode`, `fieldToInput`, `inputToField` (with `map`), `renameField` (with `map`/`otherwise`, applied
to the values it moves), `mapField`. All but `mapField` act only where the old shape is present. The engine is
`upgradeProject` / `upgradeSprite` (stamping: `stampProject` / `stampSprite`); the editor's own steps (Scratch and
OpenBlock opcodes) are `src/editor-upgrades.json`. Design and history: `docs/design-project-upgrades.md`.

## Kits

A kit (docs/design-kits.md) is `kits/<id>/kit.yaml` with an `icon.svg` beside it (300 x 186, as a board's),
in the restricted YAML of the wiring files and described by `schema/kit.schema.json`:

```yaml
# yaml-language-server: $schema=../../schema/kit.schema.json
kit: 1
id: microbit-pybit
name: micro:bit Pybit robot car
description: ...
vendor: Siyeenove
icon: icon.svg
learnMoreUrl: https://github.com/siyeenove/M1C0001
board: { id: bbc-microbit, variants: [v2, v1], recommended: v2 }
parts:
  - { id: pybit, part: siyeenove-pybit, name: Pybit, plug: { header: socket, into: edge } }
packs: [pybit]
notes: { v1: '...' } # by the board's version id
i18n: { de: { name: ..., description: ..., notes: { v1: ... } } } # and es, ja, ko, zh-cn, zh-tw
```

A part's `plug` joins its header to the board's pin for pin by position. `validateKit` / `assertKit` check
the file; `kitReferenceProblems(kit, {manifest, parts, packs})` what it names; `loadBundledKits()` /
`getBundledKit(id)` load the bundled ones; `localizeKit(kit, locale)` gives its texts in a language.
`kitUses(kit, parts, packs, manifest)` works out what the kit uses of its board for `compareVariants`: the
board pins its plugged parts' pins reach, where the part's pin has a `note` (what the pin is for), and the
names in the board's versions' `without` that the kit's packs (block templates and driver) use.

## Wiring: parts, rules and diagrams

The Wiring tab draws the board and the parts connected to it, checks every wire as it is drawn and tells the
Code tab which board pin a part is on (design: `docs/design-wiring.md`). It works from four kinds of files, all
plain data:

| file                                            | what it holds                                              | checked by               | schema                               |
| ----------------------------------------------- | ---------------------------------------------------------- | ------------------------ | ------------------------------------ |
| `parts/<id>/part.yaml`, `boards/<id>/part.yaml` | a part: a module, a passive part, or a board with its pads | `validatePart`           | `schema/part.schema.json`            |
| `rules/<id>.yaml`                               | a rule set: which joins are a problem and what to say      | `validateRules`          | `schema/wiring-rules.schema.json`    |
| `spotpear.wiring` in a project                  | the saved diagram: placed parts and wires                  | `validateDiagram`        | `schema/wiring-diagram.schema.json`  |
| `index.yaml`                                    | a catalogue: the parts a site offers                       | `validateCatalogueIndex` | `schema/catalogue-index.schema.json` |

The YAML files are the JSON-compatible subset of YAML 1.2. `parseYaml(text, what)` refuses anchors, aliases,
merge keys, custom tags and duplicate keys, so a file is plain data that a form can rewrite. The validators
work like the others of this package: every problem with its path (`part.pins.SIG.type: expected one of ...`),
unknown properties are errors.

### part.yaml

A part states what its pins are electrically and where its pads sit. It rarely states a rule: the checker
derives the findings from these facts. A fact that is not stated (no `tolerates`, no `current`) yields no
finding. A made-up two-pin part:

```yaml
# yaml-language-server: $schema=../../schema/part.schema.json
part: 1
id: acme-thermistor
name: Thermistor
kind: passive
category: basics
description: A resistor that changes with temperature.
element: resistor
outline: { shape: rect, width: 5, height: 2 }
params:
  resistance:
    type: number
    label: Resistance at 25 °C
    default: 10000
    min: 0
    units: { Ω: 1, kΩ: 1000 }
    presets: [10000, 100000]
headers:
  - { id: a, side: left, unlabelled: true, pins: [A] }
  - { id: b, side: right, unlabelled: true, pins: [B] }
pins:
  A: { type: passive }
  B: { type: passive }
```

A made-up module with a signal pin:

```yaml
part: 1
id: acme-motion
name: Motion sensor
kind: module
category: rover
description: Its output is high while something moves in front of it.
version: '1.2'
headers:
  - { id: J1, side: left, pins: [VCC, OUT, GND] }
pins:
  VCC: { type: power-in, needs: [4.5, 12], current: 1 }
  OUT: { type: out, role: digital.out, volts: 3.3 }
  GND: { type: ground }
i18n:
  de:
    name: Bewegungsmelder
    description: Der Ausgang ist an, solange sich davor etwas bewegt.
  zh-cn: { name: 人体感应模块 }
```

`part` (always 1), `id` (kebab-case), `name`, `kind`, `headers` and `pins` are required.

- `kind`: `board` (the programmable board; bundled only), `module` (its power and ground pins must be wired,
  and it is reported while nothing is wired to it) or `passive` (resistor, breadboard, junction).
- `category`, `description`, `version` (saved with every placed instance; `"1"` when absent) and `art` (an SVG
  file beside `part.yaml`, drawn on the body as an image) describe the part in the parts list and on the canvas.
  A version that is not a whole number goes in quotes (`'1.10'`): YAML reads a bare `1.10` as 1.1.
- `pack` names the block pack the part loads in the Code tab.
- `pins` maps a pin id (letters, digits, `_ + - .`; what a wire names after the colon in `servo1:SIG`) to its
  facts. `type` is required and one of `PIN_TYPES`: `power-out`, `power-in`, `ground`, `out`, `in`, `io`,
  `open-drain`, `analog`, `passive`, `nc`. The other facts: `volts` (the level a pin supplies or drives),
  `tolerates` (the highest voltage it withstands), `needs` (`[min, max]` volts of a `power-in`), `current` (mA
  a `power-out` supplies or a `power-in` draws), `role` (a module pin's signal: `i2c.sda`, `uart.tx`, `pwm.in`,
  `digital.out`), `caps` (a board pin's capabilities), `gpio`, `firmwareId`, `tags` (`strapping`, `console`,
  `caution`; a board pin whose manifest entry says `usedByBoard` gets `board-use` by itself),
  `mustConnect`, `label`, `silk` and `note`. A pin id that is a number is written in quotes (`"34"`).
- `pinDefaults` gives every pin of a type the same facts (`io: { volts: 3.3, tolerates: 3.6 }`): any fact of a
  pin but its `type`.
- `internal` lists groups of pins joined inside the part (`[GND, GND2]`, a breadboard column).
- `element` (`resistor`, `capacitor`, `diode`, `switch`) and `polarity` (`plus`, `minus`, optional `when` and
  `seriesResistor`) say what a two-pin part is where a check depends on it.
- `i2c` lists the addresses of an I2C part (`addresses`, the first is the default, and `fixed`); `onboard` says
  what a module carries (`i2c-pullups`; `pullup` on its open-drain pins; `supply-level`: its `out` pins that
  state no `volts` follow its supply, as a sensor module's analog output does).
- `controls` lists keys and lamps that cannot be wired (`kind`: `button`, `switch`, `led`, `knob`; `at`;
  optional `label`, `gpio`, `note`).
- `profiles` names bundled rule sets the part asks for besides the default one.
- `layoutVerified: false` marks pad positions nobody checked against the hardware.
- `variants` lists the part's versions by id. A board's say only what a version draws differently, by the id
  of the manifest's variant: `variants: { v1: { art: art-v1.svg, outline: { ... } } }` (the rest of a board's
  version is its manifest's). Any other part writes each version in full: `name` (required), `description`,
  `looks`, `art`, `outline`, `facts` (`ram`, `flash` in bytes), `pins` (by pin id: `note`, `tags`, `volts`,
  `tolerates`, `current` replacing the part's; the tag `board-use` marks a pin the version uses itself),
  `features` and `without` (`module` or `module.function` its pack's driver lacks). The outline is the same
  kind of shape as the part's and fills the same box, so no pad moves. `withPartVariant(part, id)` gives the
  part as that version is, and `bundledPartsFor(manifest, id)` the catalogue with a board's. A board's
  pictures are the SVG files in its folder whose names start with `art`.

A board's `part.yaml` sits beside its `manifest.json` and has `kind: board`. A pin named like a manifest pin
takes `gpio`, `firmwareId`, `caps` and `note` from the manifest (`withManifestPins`), so the file only adds the
electrical facts, the pads and the keys.

**Pads.** Lengths are in pin pitches: one unit is the distance between two pads. `outline` is the body: `rect`
(`width`, `height`; sized from the pads when absent), `circle` (`diameter`) or `polygon` (`points`, at least
three). `headers` lists the rows of pads; every pin is on exactly one. A header has an `id`, its `pins` in
physical order and exactly one placement:

| placement                     | outline        | where the row sits                                                                  | also takes                  |
| ----------------------------- | -------------- | ----------------------------------------------------------------------------------- | --------------------------- |
| `side: left`                  | `rect` or none | on that side (`left`, `right`, `top`, `bottom`); rows on one side follow each other | `offset`, `step`, `inset`   |
| `edge: 0`                     | `polygon`      | on that edge; edge 0 runs from the first point to the second                        | `offset`, `step`, `inset`   |
| `arc: { from: 240, to: 120 }` | `circle`       | on the rim, spread evenly from `from` to `to`, in degrees clockwise from the top    | `step`, `inset`             |
| `at: [5, 14]`                 | any            | the first pad at that point, counted from the top left corner of the outline's box  | `direction`, `exit`, `step` |

`step` is the distance between two pads (default 1, at least 0.5), `inset` how far inside the outline the pads
sit, `offset` the pitches to skip before the first pad. `direction` is the way an `at` row runs (`right`,
`down`, `left`, `up`), `exit` the way wires leave its pads (those four, or `any` for a junction).
`unlabelled: true` leaves the pad names off the drawing. `layoutPart(part)` computes the pad positions.

**`params`.** Values the user sets on a placed part, by camelCase id. `type` is `number` (with optional `min`,
`max`, `units` such as `{ Ω: 1, kΩ: 1000 }` and `presets`), `choice` (with `options`) or `boolean`; `label`
and `default` are required. A property of another type is refused, and so is a number's default outside
`min` and `max`. A pin's `volts`, `tolerates` or `current` may name a number parameter
(`volts: $voltage`, as the bundled `power-supply` does). The values are saved in the instance's `config` in
the base unit; `resolvePart(part, config)` gives the part as the checker reads it for one instance.

**`i18n`.** The part's texts in other languages, by lower-case locale: `name`, `description` and `params`
(labels by parameter id). `localizePart(part, locale)` picks the locale, else its language (`zh` for `zh-cn`),
else leaves the English texts. Pin labels and notes have no translations.

### Rule sets

A rule set says which joins are a problem. The bundled one is `rules/electrical.yaml` (`DEFAULT_RULES`);
`bundledRules(profiles)` lays the bundled sets that the placed parts name in `profiles` over it
(`mergeRuleSets`: a later set replaces a matrix cell, a signal, a check level or a tag). A catalogue from a
site brings no rule sets.

```yaml
rules: 1
id: classroom
matrix:
  - { a: io, b: io, level: refuse, code: PINS-JOINED, message: '{a} and {b} are two processor pins.' }
signals:
  pwm.in: { needs: pwm }
  uart.tx: { joins: [uart.rx], shared: false, needs: uart, hint: "TX goes to the other part's RX." }
checks:
  undervoltage: error
  i2c-pullup: 'off'
tags:
  strapping: { level: refuse, code: BOOT-PIN, message: '{a} decides how the board starts. {a.note}' }
```

- `matrix`: pin type against pin type (`a`, `b`), with a `level`, an upper-case `code` and a `message`. A pair
  that is not listed is fine.
- `signals`: per `role`, the roles it may share a wire with (`joins`), whether several pins of the same role
  may share one (`shared`), the capability a board pin needs to carry it (`needs`) and a `hint` for the
  message.
- `checks`: the level of each named check (`CHECKS`), or `off`. A check left out keeps its built-in level.
- `tags`: what a wire from a pin with that tag says.
- In a message `{a}` and `{b}` name the two pins; `{a.part}`, `{a.volts}`, `{a.role}` and `{a.note}` read
  their facts.

A **level** is one of `LEVELS`. `refuse`: the wire is rejected as it is drawn (`checkConnection` returns
`allowed: false`). `error`: the wire is drawn, and the finding blocks an upload. `warning` and `info` are
shown and block nothing. Three protections are built into the checker and no rule set changes them: a supply
joined to ground, a supply joined to another supply, and a voltage above what a pin tolerates.

### The saved diagram

A project keeps its diagram as JSON under `spotpear.wiring`:

```json
{
  "version": 1,
  "parts": [
    {
      "id": "board",
      "part": "spotpear-c3-minitv-144",
      "version": "1",
      "name": "SpotPear C3-1.44",
      "x": 0,
      "y": 0,
      "functions": { "IO6": "digital" }
    },
    { "id": "motion1", "part": "acme-motion", "version": "1.2", "name": "Motion sensor 1", "x": 26, "y": 2 },
    {
      "id": "psu1",
      "part": "power-supply",
      "name": "Power supply 1",
      "x": 26,
      "y": 10,
      "rotation": 180,
      "config": { "voltage": 9 }
    }
  ],
  "wires": [
    { "id": "w1", "from": "psu1:V+", "to": "motion1:VCC", "color": "#d32f2f" },
    { "id": "w2", "from": "psu1:GND", "to": "board:GND" },
    { "id": "w3", "from": "motion1:GND", "to": "board:GND" },
    { "id": "w4", "from": "motion1:OUT", "to": "board:IO6", "via": [[22, 4.5]] }
  ],
  "definitions": {
    "acme-motion": { "yaml": "(the text of its part.yaml)", "source": "https://parts.example/index.yaml" }
  }
}
```

- `parts`: each placed part has an `id` unique in the diagram (letters, digits, `_`, `-`), the `part` it is, a
  `name`, and `x` and `y` in pin pitches. Optional: `version`, `rotation` (0, 90, 180 or 270 degrees
  clockwise), `flip` (mirrored before it is turned), `config` (the values of its `params`, and `address` for an
  I2C part) and, on a board, `functions` (pin id to the one capability the pin is kept for).
- `wires`: `from` and `to` are pin references `<instance>:<pin>`. Optional: `color` (`#rrggbb`) and `via`
  (points the wire is pinned to on its way).
- `definitions`: the text of `part.yaml` (`yaml`), of its picture (`art`) and the address it came from
  (`source`) for every placed part that does not come with the editor, so the project opens without the site.
  `diagramCatalogue(diagram, loadBundledParts())` gives the definitions to read the diagram against.

`validateDiagram` checks the structure only. A part the catalogue no longer has and a wire to a pin that no
longer exists stay in the diagram, and `checkDiagram` reports them.

### A catalogue from a site

A site offers parts with an `index.yaml` and, below it, one folder per part with its `part.yaml` and the
picture `art` names:

```yaml
catalogue: 1
id: acme-parts
name: Acme rover parts
description: Parts for the rover kit.
categories: { rover: Rover }
groups:
  - { id: kit, name: Rover kit, description: Everything for the rover., parts: [acme-motion, acme-thermistor] }
parts:
  - { id: acme-motion, path: parts/acme-motion/part.yaml }
  - { id: acme-thermistor, path: parts/acme-thermistor/part.yaml }
i18n:
  de: { name: Acme-Rover-Bauteile, categories: { rover: Rover }, groups: { kit: { name: Rover-Set } } }
```

`catalogue` (always 1), `id` and `name` are required. `categories` names the catalogue's own categories,
`groups` are sets of parts added to the parts list in one go (each a part the index lists), `parts` lists every part with the path of its
`part.yaml` below the index (no scheme, no leading slash, no `..`), and `i18n` carries `name`, `description`,
`categories` and `groups` by locale (`localizeIndex`). The bundled parts are a catalogue too
(`parts/index.yaml`, `loadBundledIndex`); its `parts` are the folders beside it.

What comes from a site is checked before it is used. The limits are `CATALOGUE_LIMITS`: 64 KiB per
`part.yaml`, 128 KiB per picture and 200 parts in an index. `partFromSource({yaml, art}, what)` reads a part
from the text of its files and refuses an invalid `part.yaml`, a part of `kind: board`, a missing picture and
a picture that `validateArt` refuses (script, style, links, images, event handlers, references outside
itself). The editor fetches the files without cookies or referrer; the site must allow the request (CORS). A
part with the id of a bundled part is left out, and a part's `id` must be the one the index lists.

### Schemas and editor completion

The four schema files (draft 2020-12) describe the same shapes as the validators, with a description on every
property. `test/wiring-schema.test.js` holds the two together: every bundled file and every example of this
section must pass both, a set of wrong documents must fail both, and the property names, pin types, levels and
checks of the schemas must be those of the code. What only the validators check is said in the descriptions:
references between parts of a file (a header's pins exist, every pin is on one header, `$voltage` names a
number parameter, `default` is one of `options`) and unique ids.

An editor with a YAML language server (the Red Hat YAML extension for VS Code) completes and checks a file
that names its schema in a comment on the first line. The bundled files do:

```yaml
# yaml-language-server: $schema=../../schema/part.schema.json
```

`parts/index.yaml` names `../schema/catalogue-index.schema.json` and `rules/electrical.yaml`
`../schema/wiring-rules.schema.json`. The value is a path relative to the file, or a web address. A new part
written in `parts/<id>/part.yaml` with that first line gets the property names, the allowed values and the
descriptions as hover text.

### Wiring functions

`parseYaml`; `validatePart` / `assertPart`, `validateRules` / `assertRules`, `validateDiagram` / `assertDiagram`,
`validateCatalogueIndex` / `assertCatalogueIndex`, `validateArt`, `partFromSource`; `loadBundledParts`,
`loadBundledIndex`, `loadBundledRuleSets`, `bundledRules`, `withManifestPins`; `localizePart`, `localizeIndex`;
`resolvePart`, `paramValue`, `formatParam`, `bestUnit`.

- `checkConnection(diagram, catalogue, rules, {from, to})` says whether a wire may be drawn, judged by the
  whole net it would create: `{allowed, verdicts}`. `connectionTargets` answers the same for every other pin
  at once, for highlighting while a wire is dragged.
- `checkDiagram(diagram, catalogue, rules)` lists every finding, the most severe first. A finding (`Verdict`)
  has a `code`, a `level`, the English `message`, the `template` and `values` it was made from (for a
  translation, with `fillTemplate`; `findingSentences(rules)` lists every sentence), and the `pins` and `parts`
  it is about.
- `buildNets(diagram, catalogue)` gives the nets: pins joined by wires or inside a part are one node.
- `layoutPart`, `rotateLayout`, `flipLayout` and `placedLayout` compute where pads sit, `insideOutline`
  whether a point is on a part's body; `routeDiagram(diagram, catalogue, options)` routes every wire on a
  half-pitch grid (`ROUTE_STEP`) and returns, per wire id, its corner `points` and the `hops` where it crosses
  another wire.
- `resolveBindings(diagram, catalogue)` finds the board pin each part pin is wired to, the I2C and UART buses
  the wires imply and the packs the parts ask for; `pinFunctions` and `signalName` name what a pad is used for.
- `codeWiring(diagram, catalogue, rules)` reads a diagram for the Code tab: the part pins a pin dropdown
  offers (`partReference` / `parsePartReference`: a block stores `@<instance>:<pin>`), the buses, the pins that
  are spoken for and the packs. `wiringMenuItems` and `computeWiredPinPlan` build the menus and the pin plan
  from it.

### The parts listing (`parts/listing.json`)

Every part found in the driver and extension ecosystems (the Adafruit CircuitPython bundle, micropython-lib,
MakeCode extensions) besides our own, with its status (`ready`, `driver`, `makecode`, `unsupported`), its
support per target and where it comes from (docs/design-parts-catalogue.md; the working list is
docs/parts-catalogue.md). `tools/parts-survey/survey.py` writes the file from pinned inputs; it is never edited
by hand (corrections go in `tools/parts-survey/overrides.json`) and is not formatted by Prettier.

- `loadPartsListing()` loads and checks it on demand. The file is a dynamic import, so the build puts it in a
  chunk of its own that a bundler fetches only when the function is called: the editor does not carry it until
  the parts library opens. The raw file is also exported as `@spotpear/boards/parts-listing.json`.
- `validatePartsListing` / `assertPartsListing` check a listing the way `schema/parts-listing.schema.json`
  describes it, and what the schema cannot say: ids are unique, `part` is given only with status `ready`, every
  source's kind is declared in `sources`, and a description says where it came from.
- Titles and keywords are the survey's own words. A `description` is extracted text; its `descriptionFrom`
  names the source it came from (an index into `sources`), the field (`pyproject.description`, `docstring`,
  `manifest.description`, `pxt.description`, `readme`, `part.yaml`, or `ours`) and the raw file at the source's
  pinned version, so the editor can fetch it from there instead.

## API

```js
import {
  loadBundledBoards,
  getBundledBoard,
  svgDataUrl,
  // bundled boards (also dist/boards-index.json)
  FEATURES,
  isBoardFeature,
  capabilityFeaturesOf,
  featureGlyph,
  featureGlyphDataUrl,
  // the capability vocabulary and its glyphs
  badgeDataUrl,
  badgeStateOf,
  withCapabilityFields,
  BADGE_FIELD,
  // badges on block definitions
  checkCapabilities,
  peripheralState,
  blockTooltip,
  missingOpcodes,
  // the capability check (docs section 5)
  loadBundledBlockSets,
  getBundledBlockSet,
  assertBlockSet,
  hasIncludes,
  // shared block sets (boards/common)
  validateManifest,
  assertManifest,
  // {ok, value, errors: [{path, message}]} / throws
  validateBlocks,
  assertBlocks,
  // (input, {sets}) -> the catalogue with every include resolved
  resolveManifestUrls,
  resolveUrl,
  manifestFolder,
  // icon, blocks and firmware URLs against a base
  toDeviceInfo,
  // (manifest, blocks) -> the VM device's getInfo()
  toFirmwareDescriptor,
  // (manifest, baseUrl) -> {version, flashSize, ..., bootloader: {addr, url}, ...}
  toLibraryInfo,
  // (manifest) -> VM LIBRARY_INFO (deviceId, type, name, pnpidList, serialConfig, ...)
  toScratchBlockDefinitions,
  // (blocks) -> hats and shadows to define on scratch-blocks
  toHatToolboxXml,
  // (blocks) -> <block type="..."/> per hat
  parseTemplate, // the template syntax, executed by @spotpear/python-generator
} from '@spotpear/boards'
```

The validators are hand-written: every problem is reported with its JSON path
(`manifest.connection.baudRate: expected a number`), unknown properties are errors, and all
problems are collected in one pass. `schema/*.schema.json` document the same shapes.

## Adding a board

**Bundled**: copy `boards/example-blink` to `boards/<new-id>`, set `id` to the folder name and
pick an unused `deviceId`, edit `blocks.json` (include the `common:*` categories your firmware
supports, add your own), run `npm run build` here (validates the folder, regenerates `dist/`) and
rebuild the GUI. The GUI copies `boards/` to `static/boards/`, so the
firmware images resolve to `static/boards/<id>/firmware/...`.

**From a URL**: host the folder anywhere that serves it with CORS (`Access-Control-Allow-Origin`)
and paste the `manifest.json` address into "Add board from URL", scan a QR code holding it (the
dialog's "Scan a QR code" uses the camera: the browser's `BarcodeDetector` or jsQR), or open the
editor as `index.html?boardurl=<manifest url>` (the board is added, selected and the parameter
removed from the address). Relative `url`/`icon`/`blocks` values resolve against the manifest. The
board's firmware images are fetched from there when the user flashes.

**Its packs**: `"packs": {"index": "packs/index.json", "mode": "replace"}` (or a plain string,
mode `complement`) names a pack index in the pack library's format (`packsVersion`, `packs:
[{id, url}]`), relative to the manifest. The packs come with the board, are cached with it, apply
to it as soon as it is selected and leave with it when it is removed; they are not removable from
the pack library on their own. `complement` lists them next to the bundled packs that apply to the
board; `replace` hides the bundled packs for that board, so a vendor ships exactly the extensions
it supports (docs/design-packs-and-capabilities.md, "Boards from a URL").

## What the C3 migration proved

- `toDeviceInfo(manifest, blocks)` deep-equals the old hard-coded `getInfo()` of
  `scratch-vm/src/devices/spotpear/spotpear.js` (snapshot in `test/fixtures/spotpear-c3-getinfo.json`),
  and the VM smoke test passes unchanged against the manifest device.
- The Python generator built from `blocks.json` is byte-identical to the hand-written handlers
  on all 10 golden fixtures and on a synthetic workspace that uses every C3 block (with literal
  and with expression inputs) — `@spotpear/python-generator/test/board-blocks.test.js`. One legacy
  quirk had to be expressible: the `rgb` reporter folds its operands at generation time
  (`"builtin": "legacyRgb"`). The `show` block's `FONT` dropdown is generated through its items'
  `python` (`${FONT:item=14, 'Montserrat'}`, the `size, 'Family'` pair the firmware takes); the OLD
  generator read a `SIZE` value input, which does not exist, and always emitted 14, so
  `spotpear_display_show` is listed in the harness's intentional-changes.json.
- The older `ff3a7402` generator variant differs from the shipped one in a few display handlers;
  it keeps the hand-written handlers (`createPythonGenerator({legacyVariant: 'ff3a7402'})`).

## Development

```sh
source ../../../.tools/env.sh
npm run build   # tsc, vite (dist/index.js + index.cjs + .d.ts), dist/boards-index.json
npm test        # vitest: validators (good and every bad case with its path), block sets, index, URLs, conversions, demos
npm run lint    # eslint + prettier --check
node scripts/build-demos.mjs   # rebuild boards/spotpear-s3-amoled-143/demos/*.sb3
```

## Editing a bundled board while the dev server runs

The GUI imports this package's `dist/` (icons and manifests are bundled by `import.meta.glob`), and
webpack does not watch `node_modules`. After changing anything under `boards/`, run
`npm --workspace @spotpear/boards run build` and restart `npm --workspace @scratch/scratch-gui start`.
