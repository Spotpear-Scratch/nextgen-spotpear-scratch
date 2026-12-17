# SpotPear Blocks — the four workstreams

Started 2026-09-07 from `docs/README.SpotPearPlan.md` (v2.1, revised v2.2 for this tree). One git
repository, `Spotpear-Scratch/nextgen-spotpear-scratch` (branch `main`), holds every part: the plan's idea of
splitting it into several repositories was dropped (`docs/design-repo-migration.md` decision 1).

| Directory | Workstream | Plan sections |
|---|---|---|
| `openblocks/` | OpenBlock device layer rebuilt on the Scratch `scratch-editor` monorepo (`@scratch/scratch-gui` 15, `@scratch/scratch-vm` 15, scratch-blocks 2 on Blockly 12) with Python generation; functionally equivalent to `spotpear-scratch.github.io` where verified | WS4, WS5, WS6 route B |
| `ble-bridge/` | GATT serial profile v1 (`docs/`), ESP-IDF 5.5 + NimBLE bridge firmware (`firmware/`), Python `bleak` central and mock bridge (`tools/`) | WS1, WS2 |
| `web-serial-ble/` | `@spotpear/web-serial-ble`: Web Serial `SerialPort` over Web Bluetooth, consumed by device-link as the third transport | WS3 |
| `device-link/` | `@spotpear/device-link`: serial session, raw REPL + raw-paste uploads, probe, file operations, asset store and converters, esptool-js flasher, transport picker, fake board for tests | WS4, WS9 |
| `board-firmware/` | Pinned MicroPython 1.29 + LVGL binding build tree, the C3 overlay with the bootloader hook, the new ESP32-S3 1.43" AMOLED board port (QSPI display C module, touch, audio, battery, BLE direct mode, OTA), the ESP32-S3-LCD-1.28-BOX port, the ESP32-S3 AI Dog port (**work in progress**, `README.ESP32-S3-AI-Dog.md`: written before the dog arrived, not yet run on it) and a MicroPython test set | WS7 |

> **NOTE: no hand-written Python mode (decided 2026-12-13).** The 2025 editor had a tab for writing MicroPython by
> hand instead of with blocks. This editor does not bring it back: its code panel shows the Python the blocks
> generate, read-only. Good MicroPython editors already exist (Thonny, the MicroPython web REPL, VS Code with
> MicroPico), and the boards' firmware works with them, so SpotPear Blocks stays a blocks editor. The choice can be
> revisited in a later release (TODO row 25).

## Packages

| Package | Where | Language / build | Consumed by |
|---|---|---|---|
| `@scratch/scratch-gui` (fork) | `openblocks/packages/scratch-gui` | JS/TS, webpack 5 | the site |
| `@scratch/scratch-vm` (fork) | `openblocks/packages/scratch-vm` | JS, webpack 5 | scratch-gui |
| `@spotpear/python-generator` | `openblocks/packages/spotpear-python-generator` | TypeScript, Vite, Vitest | scratch-gui (`dist/`) |
| `@spotpear/boards` | `openblocks/packages/spotpear-boards` | TypeScript, Vite, Vitest; `boards/<id>/{manifest,blocks}.json` + firmware images | scratch-vm, scratch-gui, generator |
| `@spotpear/web-serial-ble` | `web-serial-ble/` | TypeScript, Vite, Vitest | device-link (`file:` link) |
| `@spotpear/device-link` | `device-link/` | TypeScript, Vite, Vitest | scratch-vm and scratch-gui (`file:` link) |
| `spotpear-ble-serial` | `ble-bridge/tools/` | Python 3.14, bleak, bless, pytest | bridge conformance, mock peripheral |
| `spotpear_ble_bridge` | `ble-bridge/firmware/` | C, ESP-IDF 5.5.1, NimBLE | the Freenove ESP32-S3 bridge |
| board images | `board-firmware/` | MicroPython 1.29.0 + LVGL 9.3.0 (the binding as a user C module) on ESP-IDF v5.5.1, C user module, frozen Python, MicroPython tests | staged into `@spotpear/boards` |

## Toolchain

Nothing is installed system-wide for this tree. Project-local environments live in `.tools/`
(ignored by git except the `env-*.sh` scripts):

```
source .tools/env.sh          # Node 24.20.0 (scratch-editor's .nvmrc)
source .tools/env-node20.sh   # Node 20, only for the legacy generator harness
source .tools/env-idf.sh      # ESP-IDF v5.5.1 from ~/TOOLS/esp/v5.5.1 (idf.py, xtensa gcc 14.2)
source .tools/env-py.sh       # Python venv .tools/pyenv: bleak 3, bless 0.3, pytest
```

Recreate the Python venv with `python3 -m venv .tools/pyenv && .tools/pyenv/bin/pip install bleak bless pytest`.

## Implementation notes

`README.Implementation.md` lists the small deviations from stock Scratch a maintainer can run into (today:
the extra `spotpearRate` field on a sound in the `.sb3`).

## Verification

Run these before changing anything (from the repository root); all of them pass on 2026-12-13. CI
(`.github/workflows/ci.yml`) runs the same set on every push and pull request, except the hardware builds.

```
# web-serial-ble and device-link (build these before openblocks: the VM and GUI link them)
(source .tools/env.sh && cd web-serial-ble && npm ci && npm run build && npm test && npm run lint)   # 41 tests
(source .tools/env.sh && cd device-link && npm ci && npm run build && npm test && npm run lint)      # 160 tests

# openblocks: build, unit tests, browser specs, generator, golden fixtures
source .tools/env.sh
cd openblocks
npm ci
npm --workspace @spotpear/boards run build      # also after every `make stage-<BOARD>`: the editor bundles this package's dist/
npm --workspace @scratch/scratch-vm run build
npm --workspace @spotpear/python-generator run build
npm --workspace @scratch/scratch-gui run build:dev
(cd packages/spotpear-boards && npm test && npm run lint)                    # 376 tests: catalogues, api.json audit, pin plan, upgrades, the guide
(cd packages/scratch-vm && npx eslint && npm run tap)                        # tap 4578
(cd packages/scratch-gui && npm run test:unit && npx playwright test --project=chromium)   # 759 jest (+1 skipped), 87 Playwright
(cd packages/scratch-gui && xvfb-run -a npx playwright test --project=firefox)   # the same 87 in Firefox, headed (no WebGL headless): a virtual display
(cd packages/spotpear-python-generator && npm test && npm run lint)          # 320 tests
(cd tools/legacy-python-generator && source ../../../.tools/env-node20.sh && npm ci && LEGACY_VM_DIR= node gen.mjs --check-fixtures --snapshot)
npm --workspace @scratch/scratch-gui start      # dev server for a manual run with a board (http://localhost:8601)
npm --workspace @scratch/scratch-gui run start:https   # same over https, for a browser on another machine (see below)
cd ..

# ble-bridge: profile outputs, host tools, firmware build
python3 ble-bridge/tools/gen_profile.py --check
(source .tools/env-py.sh && cd ble-bridge/tools && pytest -q)                   # 69 tests
(source .tools/env-idf.sh && cd ble-bridge/firmware && idf.py set-target esp32s3 && idf.py build)

# board-firmware: host tools, pinned tree, unix micropython, board tests (+ esp32 builds, ~15 min each)
(source .tools/env-py.sh && cd board-firmware/tools && pytest -q)            # 40 tool tests (stage, release, site firmware, ...)
(cd board-firmware && make setup && make unix && make test)                  # 45 board tests + upstream basics
(cd board-firmware && make build-SPOTPEARC3 && make stage-SPOTPEARC3)        # likewise SPOTPEARS3AMOLED143, SPOTPEARS3LCD128BOX
(cd board-firmware && make release-SPOTPEARC3 DRY_RUN=1)                     # what a release would publish
(cd board-firmware && make build-SPOTPEARS3AIDOG)                           # the AI Dog, work in progress: builds; stage/release refuse it
```

### Running the editor from another machine

Web Serial, WebUSB and Web Bluetooth only exist in a **secure context**: `https://` or `localhost`.
Opening the dev server from another machine over `http://<ip>:8601` leaves `navigator.serial`,
`navigator.usb` and `navigator.bluetooth` undefined, so the connection modal cannot find a port.
Use one of:

- `npm --workspace @scratch/scratch-gui run start:https`. webpack-dev-server generates a self-signed
  certificate under `node_modules/.cache/webpack-dev-server/`; the browser shows a certificate
  warning once per machine (Advanced → Proceed), after which the page is a secure context.
- An SSH tunnel from the other machine: `ssh -L 8601:localhost:8601 <user>@<linux-box>`, then open
  `http://localhost:8601` there (localhost is always secure).
- Chrome only: `chrome://flags/#unsafely-treat-insecure-origin-as-secure` with `http://<ip>:8601`
  added, then relaunch.

On Linux the browser also needs permission on the port: add yourself to the `dialout` group
(`sudo usermod -aG dialout $USER`, then log in again), or add a udev rule for Espressif's USB vendor id, which
needs no new login and keeps working after a replug (a remote desktop session, for instance, may not get the
group's access):

```
echo 'SUBSYSTEM=="tty", ATTRS{idVendor}=="303a", MODE="0666"' | sudo tee /etc/udev/rules.d/99-spotpear.rules
sudo udevadm control --reload-rules && sudo udevadm trigger
```

`openblocks/npm ci` links `@spotpear/web-serial-ble` and `@spotpear/device-link` from the sibling
directories, so build those packages (`npm run build` there) before the VM. `openblocks/` has no `.git` of its own, so its `prepare`
script skips the husky commit hook; commit messages are still expected to be conventional.

The golden-fixture check reads the OLD generator from
`../Web-Polyfill-Serial/openblock-vm` (outside this repo) when it is regenerated; `--check-fixtures --snapshot` needs only the committed snapshot.

## Fonts on the boards

Both images compile the same six fonts (docs/design-display-drawing.md, decision 11). The
`show … font` block lists them by name, the generated call is
`display_text_at_position(text, x, y, color, size, 'Family')`, and the firmware
(`spotpear_draw.font_for`) draws anything it does not have in Unscii-8. `spotpear.fonts()` on the
board returns the same names. Verified on the MiniTV with image `0fbe5a6121` (2026-09-09): every
font drawn and read back from the canvas buffer, the fallback included, free heap unchanged.

| Menu name | Where it comes from | Bits/pixel | Line height | Glyph bitmaps |
|---|---|---|---|---|
| `Montserrat-12` | `board-firmware/cmodules/spotpear_fonts/` (lv_font_conv 1.5.3, strong hinting) | 1 | 15 px | 0.6 KB |
| `Montserrat-14` | same; also LVGL's default font | 2 | 16 px | 1.8 KB |
| `Montserrat-16` | same | 1 | 17 px | 1.1 KB |
| `Montserrat-24` | LVGL built-in (`LV_FONT_MONTSERRAT_24`) | 4 | 27 px | 23.9 KB |
| `Unscii-8` | LVGL built-in (`LV_FONT_UNSCII_8`), fixed 8×8 | 1 | 9 px | 0.5 KB |
| `Unscii-16` | LVGL built-in (`LV_FONT_UNSCII_16`), fixed 16×16 | 1 | 17 px | 1.7 KB |

Why: LVGL's built-in Montserrat fonts are stored at 4 bits per pixel, and on a 128 px panel every
grey edge pixel is visible, so a one-pixel stem that lands between two columns reads as blur. The
1- and 2-bit rebuilds with strong hinting keep the stems on the pixel grid; the choice was made by
eye on the MiniTV from a mock of every candidate (2026-09-09). Montserrat 24 stays anti-aliased for
the AMOLED and for old programs; the 4-bit Montserrat 14 and 16 are no longer compiled in.
Character range on all of them: ASCII 0x20–0x7F (the built-ins add the degree sign, the bullet
and about sixty FontAwesome symbols). Text is UTF-8; a glyph outside the range renders as the
placeholder box.

Changing the set: `board-firmware/tools/gen_fonts.sh` regenerates the three Montserrat files
(sizes and bit depths are its three `gen` lines), `board-firmware/patches/0002-lvgl-fonts.patch`
is where built-ins are switched on and the custom ones declared, `spotpear_draw.FONTS` maps names
to `lv` attributes, the `font` menu in each board's `blocks.json` lists what the block offers. All
four must agree; `make test` and the boards' template audit check the last two. A program that
uses the font menu needs API 1.3.0 on the board (`require_api("1.3")` at the top of the program).

Old projects: a saved `show` block with the former size dropdown (14, 16, 24) keeps its number,
which maps to Montserrat of that size; the OLD OpenBlock generator always emitted 14 whatever the
dropdown said (`tools/legacy-python-generator/intentional-changes.json`).

## Sprites on the boards

Scratch's own sprites and costumes run on the boards (docs/design-sprites-and-sound.md). The
Sprites category (common to both boards) creates a sprite by name, moves it in Scratch coordinates
(origin at the panel centre, y up), glides it on LVGL's animation timer, switches costumes, shows,
hides, removes it and reports x, y, costume number and touching. On Upload the editor converts every
costume of the project's sprites to 4-bit (or 8-bit) indexed LVGL images, scaled into the board's
sprite box (64×64 on the MiniTV, 200×200 on the AMOLED) with the rotation centre at the bitmap's
centre (dithered to black and white first for a board whose manifest says `display.monochrome`, the AI Dog's OLED), and writes them to `/assets/sprites/<sprite>/` with an `index.json`; files whose hash the
board already has are skipped. The firmware draws each sprite as an `lv.image` fed from its file
while it draws, so RAM holds only the widget. The AMOLED's Animation shapes use the same firmware
registry. The Costumes tab is available in upload mode (the stage and sprite pane replace the hardware
panel while it is active), so costumes are drawn in the editor as usual. API 1.4.0 on both boards. Verified on the MiniTV (2026-09-09): the default project's cat
uploaded from the editor and read back from the panel (docs/design-sprites-and-sound.md).

## Engines, pins and sound on the boards

`docs/design-engines-and-packs.md` (decided 2026-09-10). The MiniTV's header pads are named by
silk screen (IO1, IO6, IO7, IO20, IO21; IO20/IO21 are UART0's pads where the ROM bootloader prints
its banner at reset — the REPL is on USB) and carry capabilities in the board manifest. A program
creates numbered **engines** with the common Engines category (`enable I2C #1 SDA [IO6] SCL
[IO7]`, `enable UART #1 …`, `enable SPI #1 …` (software SPI: the display owns SPI2), `enable PWM #1
on […]`, `buzzer #1 on […]`, raw I2C/UART/SPI transfers, PWM duty/frequency); the enable blocks are
hoisted into the program's setup, the firmware (`spotpear_engines`, both boards, API 1.5.0) keeps
one `machine.*` object per engine and refuses a pad claimed twice. I2C #1 exists without an enable
block on SDA IO6 / SCL IO7. The editor's **pin plan** (`computePinPlan` in `@spotpear/boards`,
`scratch-gui/src/lib/spotpear-pin-plan.js`) reads the workspace and flags conflicts on the blocks
themselves (✗ badge, the reason as tooltip: "IO6 is the I2C #1 SDA", "UART #2 is not enabled");
Upload refuses while a conflict exists. A common **Sound** category (play note / tone, start /
stop tone, volume, stop all, `sound output is […]`) plays through a sound output: the buzzer on the
MiniTV, the codec on the AMOLED, or an output a pack registers. **Pack format 2**: a pack's driver
takes its engine object in the constructor (`envsensor.EnvSensor(i2c(1))`, one object per engine
in setup, `${INSTANCE}` in templates), pin packs go through `spotpear.pin_gpio`, and
`provides.engines` advertises a sound output; `openblocks/packages/spotpear-boards/README.md`
"Engines" is the how-to for pack authors. A board from a URL brings its own packs, can be scanned
from a QR code, or arrives through `?boardurl=` in the editor's address (boards package README,
"From a URL"). **Project sounds** (2026-09-10, API 1.6.0, decisions
12–18): `PDM output #1 on [IO1] CLK [none]` makes the C3's I2S PDM transmitter a sound output on one
header pin (a piezo, or an RC filter + amplifier; wiring in the boards package README), `play sound
[Meow] until done` / `start sound [Meow]` play the project's sounds, which the Upload encodes as
mono IMA ADPCM (the rate per sound in the Sounds tab, now shown in upload mode) and writes to
`/assets/sounds/` like costumes; the firmware streams them from the DMA callback
(`spotpear_sound`, `cmodules/spotpear_pdm`, `cmodules/spotpear_adpcm`). Measured end to end on the
MiniTV with a piezo on IO1. The rate travels in the project file (`spotpearRate` per sound,
`README.Implementation.md`); the sound, sprite and costume names are dropdowns filled from the
project when they open, and a variable dropped on one replaces it (TODO 27); the `#n` dropdown of a
block that uses an engine lists only the engines the workspace enabled (TODO 66). Open: the AMOLED
codec through the same player (TODO 63).

## Creating your own board support package for Scratch

A board support package is a folder served over HTTPS (with CORS) that the editor adds from a
URL: it describes the board, its blocks and their Python, where its firmware images live, and
optionally the block packs (extensions) that come with it. The bundled boards under
`openblocks/packages/spotpear-boards/boards/` are the reference; `example-blink` is the smallest
one and the right starting point. Everything below is validated against the JSON schemas in
`openblocks/packages/spotpear-boards/schema/` (`manifest.schema.json`, `blocks.schema.json`,
`pack.schema.json`, `pack-index.schema.json`), and the detailed reference for each file is the
boards package [README](openblocks/packages/spotpear-boards/README.md) ("manifest.json",
"blocks.json", "Arguments", "Template syntax", "Hats", "Block packs", "Engines").

### 1. The folder

```
my-board/
  manifest.json        who the board is, how to connect, where the firmware and blocks are
  blocks.json          the categories and blocks, each with its Python template
  icon.svg             the card in the device library (any image; SVG is inlined)
  firmware/            optional: bootloader.bin, partition-table.bin, micropython.bin
  packs/
    index.json         optional: the packs that come with the board
    my-servo/
      pack.json
      blocks.json
      servo.py         the pack's MicroPython driver, uploaded to /lib/ with the program
```

Relative paths in every file resolve against the file that names them, so the folder can be
moved as a whole. Host it anywhere that adds `Access-Control-Allow-Origin: *` (GitHub Pages, an
S3 bucket, a school server).

### 2. `manifest.json`

```jsonc
{
  "manifestVersion": 1,
  "id": "my-board",                 // kebab-case, unique among boards; packs refer to it
  "deviceId": "myboard",            // letters and digits, unique; prefixes every block opcode
  "name": "My Board",
  "vendor": "example.org",
  "description": "What the board is, one sentence.",
  "mcu": "ESP32-C3",
  "icon": "icon.svg",
  "status": "wip",                  // optional: a draft not yet tried on the board ("Work in progress" in the library)
  "tags": ["microPython"],
  "helpUrl": "https://example.org/my-board",
  "programMode": ["upload"],        // upload: programs run on the board (the only mode the boards use)
  "connection": {
    "transport": "serial",
    "baudRate": 115200,
    "pnpIds": ["USB\\VID_303A&PID_1001"],           // the USB ids the connect dialog filters on
    "probe": { "bannerPrefix": "My Board" },        // the start of os.uname().machine on the board
    "recovery": ["reset-pulse", "reacquire"]        // what the transport can do when the board goes quiet
  },
  "firmware": {                     // optional: without it the editor cannot flash, only upload programs
    "version": "1a2b3c4d5e",        // must equal the version string the image reports
    "apiVersion": "1.6.0",          // the board API the image implements
    "chip": "esp32c3", "flashSize": "16MB", "flashFreq": "40m",
    "images": [
      { "name": "bootloader",     "addr": "0x0",     "url": "firmware/bootloader.bin" },
      { "name": "partitionTable", "addr": "0x8000",  "url": "firmware/partition-table.bin" },
      { "name": "app",            "addr": "0x10000", "url": "firmware/micropython.bin" }
    ]
  },
  "blocks": "blocks.json",
  "python": {                       // the generated program's prologue
    "module": "spotpear",
    "imports": ["from spotpear import *"],
    "setup": "init_display()\n\n"
  },
  "features": ["gpio", "pwm", "i2c", "led", "buttons-2"],   // what packs may require; badges show them
  "pins": [                         // the header pads the Pins and Engines blocks offer (optional)
    { "name": "IO1", "id": 1, "gpio": 1, "capabilities": ["digital", "pwm", "adc", "i2c", "uart", "spi"] }
  ],
  "engines": { "i2c": { "count": 3, "implicit": [1], "soft": 2 }, "pdm": { "count": 1, "audio": true, "sampled": true } },
  "display": { "width": 128, "height": 64, "monochrome": true },  // optional: one-colour panel: costumes are dithered
  "packs": { "index": "packs/index.json", "mode": "replace" }   // optional: the board's own packs, see 4
}
```

Required: `manifestVersion`, `id`, `deviceId`, `name`, `icon`, `programMode`, `connection`,
`blocks`, `python`. A board written before it could be tried says `"status": "wip"` and has no
`firmware` block: the device library labels it "Work in progress" and nothing offers to flash it
(`openblocks/packages/spotpear-boards/README.md`, "Work-in-progress boards"). `firmware.version` is compared with what the board reports at connect time
(the "newer image" note and the Reflash button come from it), so stage a new image and bump it
together. The SpotPear firmware's board API (`spotpear_board.info()`, `api()`, `probe()`) is
what the capability badges and the pack requirements check against; a board running that
firmware, or a MicroPython that answers the same calls, gets the full experience, and any
MicroPython board still uploads and runs programs.

### 3. `blocks.json`

```jsonc
{
  "categories": [
    {
      "id": "blink", "name": "Blink",
      "color1": "#0FBD8C", "color2": "#0DA57A", "color3": "#0B8E69",
      "blocks": [
        {
          "opcode": "setLED", "blockType": "command",
          "text": "turn LED [STATE]",
          "arguments": { "STATE": { "type": "menu", "menu": "ledState", "default": "1" } },
          "python": { "code": "set_led(${STATE:field})\n" }
        },
        "---",                                     // a gap in the palette
        {
          "opcode": "buttonIsPressed", "blockType": "boolean",
          "text": "button [KEY] pressed?",
          "arguments": { "KEY": { "type": "menu", "menu": "keys", "default": "a" } },
          "python": { "code": "get_button(${KEY:item})", "order": "ATOMIC" }
        }
      ],
      "menus": {
        "ledState": { "items": [ { "text": "on", "value": "1" }, { "text": "off", "value": "0" } ] },
        "keys": { "acceptReporters": true, "items": [ { "text": "A", "value": "a", "python": "1" } ] },
        "anyPin": { "source": "pins" }             // a menu filled from the manifest: pins, pins:<capability>,
      }                                            // engines:<protocol>, engines:audio
    }
  ],
  "hats": [                                        // the events the program reacts to
    { "opcode": "event_whenmyboardbegin", "blockType": "hat", "text": "when my board starts",
      "python": { "hat": { "kind": "begin" } } }
  ]
}
```

Block types are `command`, `reporter`, `boolean` and `hat`; argument types `number`, `string`,
`boolean`, `angle`, `color`, `menu` (with `menu`), `matrix`, `matrix16x16`. The Python template
inserts arguments as `${NAME}` (an expression), `${NAME=1}` (with a default when empty),
`${NAME:field}` (a menu's value), `${NAME:item}` (a menu item's `python` text), and filters such as
`${NAME|quote}`; `imports` adds import lines once, `hoist: "engines"` moves an enable block's line
into the program's setup, `instance` builds one driver object per engine (see "Engines" in the
boards package README). Shared block sets can be included with `{"include": "common:sound"}`
when the board runs the SpotPear firmware, which is how the bundled boards share Pins, Engines,
Timer, Sprites, Sound and Console.

### 4. Packs (extensions) and `packs/index.json`

A pack is an extension folder the pack library adds from a URL; a board can also name the packs
that belong to it. `packs/index.json`:

```json
{ "packsVersion": 1, "name": "My Board packs", "packs": [ { "id": "my-servo", "url": "my-servo/pack.json" } ] }
```

`my-servo/pack.json`:

```jsonc
{
  "packVersion": 1,
  "id": "my-servo", "name": "Servo", "version": "1.0.0",
  "description": "A hobby servo on one header pin.",
  "icon": "icon.svg",
  "boards": ["my-board"],           // board ids, or "*" for any board
  "requires": { "api": ">=1.0", "features": ["pwm"] },   // what the board must offer (badges say ✓ / ? / ✗)
  "peripherals": [ { "id": "servo", "name": "Servo", "bus": "gpio" } ],   // what the live probe looks for
  "driver": "servo.py",             // uploaded to /lib/servo.py with every program that uses the pack
  "blocks": "blocks.json"           // the same format as a board's blocks.json; templates call the driver
}
```

The pack's `blocks.json` is the board format above, its templates call the driver module
(`"python": {"code": "servo.move(${PIN:field}, ${ANGLE=90})\n", "imports": ["import servo"]}`).
In the manifest, `"packs": "packs/index.json"` (or `{"index": ..., "mode": "complement"}`) lists
the board's packs next to the bundled packs that apply to it; `"mode": "replace"` hides the
bundled packs for that board so only yours are offered. The packs are cached and removed with the
board, and each is validated on its own: a broken pack is skipped and logged, the board still
loads. A pack that fails `requires` shows a ✗ badge on its blocks, and Upload is refused while
such a block is in use.

### 5. Getting the board into the editor

Three ways, all ending in the same validated, browser-cached board:

* **Add a board from a URL** in the device library ("No device selected" → "+ Add board from URL"): paste
  the `manifest.json` address.
* **Scan a QR code** in the same dialog: the code holds the manifest URL, or an editor link with
  `?boardurl=`. Nothing is added until you press Add.
* **A link**: `https://<editor>/?boardurl=https://example.org/my-board/manifest.json` adds and
  selects the board at startup and removes the parameter from the address bar. A board already
  in the library is selected, not re-added.

Nothing is flashed without a click: the firmware images are fetched only when the user presses
Upload Firmware or the Reflash button of the version note.

### 6. Checking your package before publishing

* `cd openblocks/packages/spotpear-boards && npm test` validates every bundled board and pack;
  to validate yours, drop the folder under `boards/` (or `packs/`) temporarily, or run the
  schemas with any JSON-schema validator.
* The device library reports validation errors with the path (`manifest.packs.mode: must be
  "complement" or "replace"`), so a quick round trip is: add from the URL, read the error, fix.
* `docs/design-packs-and-capabilities.md` explains the capability badges, the live probe and the
  API audit; `docs/design-engines-and-packs.md` explains engines and how a pack borrows a bus.

## Status (2026-09-07, end of session 2)

Everything below passes its checks on this machine (see Verification). **Nothing has run on a real
board or a real radio yet**; that is the next session.

| Workstream | State |
|---|---|
| WS1–WS3 bridge + polyfill | Profile v1 frozen; bridge firmware build-verified (0 warnings); Python tools 69 tests in-process; `@spotpear/web-serial-ble` 41 mock-GATT tests incl. esptool-js `Transport`. |
| WS4 `device-link` | Done: session, raw-paste uploads (30 KB in 3.1 s simulated at 20 ms RTT, 157 round trips), probe, files, flasher, transport picker, fake board. VM socket is a thin JSON-RPC adapter over it; the console receives raw chunks so the `>>> ` prompt renders. 79 tests + 110 tap assertions. |
| WS5 boards | Done: `@spotpear/boards` with validators, index, `include`-able block sets; the C3 is entirely `boards/spotpear-c3-minitv-144/` (byte-identical Python on all fixtures); `example-blink` proves a new folder shows up; "Add board from URL" with IndexedDB cache; generic VM device. 209 tests, Playwright `board-manifest.spec.js`. |
| WS6 structure | Structural note below; CI workflow in `.github/workflows/ci.yml` (not yet seen running on GitHub). The GUI device layer is still inside the fork; steps listed below. |
| WS7 board firmware | Done to "builds and unit-tested": pinned lv_micropython 1.24.1 / LVGL 9.3.0 / ESP-IDF v5.2.2; C3 with the bootloader hook (built as `275f29f5c6` but the board folder keeps the hardware-verified `51c793e3bd` until the new image boots on a MiniTV); AMOLED 1.43 board with the `co5300` QSPI C module, drivers, `spotpear.py` API, `ble_serial.py` direct mode, `ota.py`; images staged into `boards/spotpear-s3-amoled-143/firmware/`. 16 board tests + 531 upstream basics. |
| WS8 AMOLED blocks | Done: 52 blocks over 9 categories + 5 hats, shared `common` set, golden-string test per block, 10 demo `.sb3` projects, Playwright `amoled-device.spec.js`. Polled touch hats fire while a finger is down (an edge-triggered `touch_event()` in the firmware would fix it). |
| WS9 assets + files | Done: `AssetStore` + RGB565/LVGL-bin and WAV converters in device-link; VM JSON-RPC `fs*`/`asset*`/`factoryReset`/`readMainPy`; "Files on device…" modal with Files and Assets tabs; jest + tap + Playwright `file-manager.spec.js`. GIF encoding deferred. |
| Packs and capabilities (TODO 36–41) | Done on the editor side: `api.json` audit in CI, own C3 API templates, block packs with the pack library, connect policy (banner + Reflash), capability check with ✓ / ? / ✗ badges on blocks, category headers and cards, requirement glyphs, hover tooltips, upload gate, live peripheral probe with the Refresh button, driver upload to `/lib/`, `require_api()` in generated programs, six `c3-header-*` packs. Boards 309 vitest, generator 160, device-link 90, VM tap 2689 + smoke, GUI jest 382 + 16 Playwright specs (chromium), legacy fixtures byte-identical. Not hardware-verified. |
| Session 11 (2026-09-10): menus and the console | Sprite, costume and sound names are dropdowns filled from the project (a variable can be dropped on them); the `#n` dropdown of a block that uses an engine lists only the engines the workspace enabled; the sound rate travels in the `.sb3`; the hardware console shows the program's output and the prompt only (a "Show protocol" checkbox for the raw REPL traffic) and remembers the commands sent (Up/Down, a search button). Verified on the fake board (Playwright) and in unit tests; the real MiniTV check of the console is the next session's first item. |
| Deferred | gh-pages deploy script, `openblock-l10n` import, unsupported-browser message, `npm run i18n:src` for new strings, bridge USB-CDC and USB-host modes, Wi-Fi WebSocket transport for stock Safari. |

## Structural note (WS6): why `openblocks/` is a fork today and how it becomes a plugin

**Where the code came from.** The live site is OpenBlock, a copy of Scratch 3 from about 2020 with a
hardware layer bolted on (device library, upload mode, code editor pane, serial connection).
Spotpear copied OpenBlock and added the C3 board. Both originals stopped moving: OpenBlock's last
commit is June 2025 and it still builds with 2018 tools. That is how the site ended up years
behind, and it is the trap this tree is built to avoid.

**Route A versus route B.** The plan sized two ways out. Route A keeps OpenBlock and modernises it
in place: cheaper up front, but every future upgrade stays ours, because nobody upstream does them
any more. Route B takes the Scratch Foundation's current editor (`scratch-editor` 15: React 18,
webpack 5, Blockly 12 under scratch-blocks 2) and re-adds the hardware layer on top: more work
once, then Scratch keeps maintaining the base. This tree went straight to route B and it passed the
equivalence checks, so route A is dropped (plan decision 5).

**The words.**
- *Fork*: a private copy of someone else's code that we edit directly. `openblocks/` is a fork of
  `scratch-editor` (base `develop` at `d4eb487`, 2026-09-05; the 4.7 GB upstream history is not
  carried, so an upstream update is `git diff d4eb487..develop` applied under `openblocks/`).
- *Upstream*: the original project we copied from, the Scratch Foundation's repository.
- *Consume from npm*: install their published packages (`@scratch/scratch-gui`,
  `@scratch/scratch-vm`) as dependencies and write our code around them, never editing their files.
- *Plugin*: our code shipped as its own package that attaches to the editor through defined
  extension points instead of edits inside the editor's files.
- *Hook points*: the places where the hardware layer had to change Scratch's own files. Every one
  is marked `OpenBlock / SpotPear` in the source (28 markers in 18 files today): the blocks
  container (`containers/blocks.jsx`: device toolbox, code generation), the GUI container and
  component (`containers/gui.jsx`, `components/gui/gui.jsx`: hardware panel instead of the stage),
  the menu bar (`components/menu-bar/menu-bar.jsx`: connect/upload controls), the toolbox builder
  (`lib/make-toolbox-xml.js`), the block registration (`lib/blocks.js`), the alerts and the
  connection modal (`lib/alerts`, `containers/connection-modal.jsx`), the VM listener HOC, and the
  reducers (`gui.ts`, `menus.js`, `modals.js`, `alerts.js`, `connection-modal.js`).
- *Upstreaming*: sending a change to Scratch so it becomes part of their editor. Once they accept
  "let a plugin replace the toolbox", that hook stops being something we carry.

**Why a fork is a problem even though it works.** Every Scratch release has to be merged into our
copy by hand, around our edits. Once is fine. Every few months, forever, is how OpenBlock froze.

**The structure we are moving to.** Two kinds of code, kept strictly apart:
1. Scratch's editor, untouched, from npm.
2. The SpotPear device layer as its own packages, plugged in at the hook points: the device
   library, upload mode, hardware panel and console, code editor (all already in their own files
   under `containers/`, `components/`, `reducers/`, `lib/`), the generator
   (`@spotpear/python-generator`), the transport (`@spotpear/web-serial-ble`,
   `@spotpear/device-link`) and the board manifests (`@spotpear/boards`). The last three are
   already standalone packages with their own tests; the GUI pieces are the part still inside the
   fork.

**Rules until then.** New device code goes in its own files, never inside Scratch's; each hook
stays a one-line call into our code and keeps its marker; the diff against upstream stays a few
dozen lines so a merge stays cheap; `.github/workflows/ci.yml` builds every package on Node 24
so an upstream bump is judged by a green build, not by hand. The end state is that React 19,
Blockly 13 and Scratch's fixes arrive by bumping a version in `package.json`.

**Steps to get there** (each one shrinks the fork diff and none blocks the other workstreams):
1. Turn every marker into a call to a function in `lib/spotpear/` so Scratch's files contain only
   the call sites (mechanical, one file at a time).
2. Move `containers/{hardware,hardware-header,hardware-console,code-editor,device-library,upload-progress}.jsx`,
   their components and the four reducers into `packages/spotpear-gui-device-layer` inside the
   monorepo, consumed by the GUI through those call sites.
3. Propose the remaining call sites upstream as a small "device layer" extension API (toolbox
   override, stage replacement, menu-bar slot, extra reducers, connection-modal steps).
4. When accepted, replace the fork with `@scratch/scratch-gui` from npm and delete `openblocks/packages/scratch-*`.
