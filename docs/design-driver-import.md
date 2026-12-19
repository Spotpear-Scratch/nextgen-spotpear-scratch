# Importing drivers: MicroPython and CircuitPython drivers as parts (design, 2026-12-19)

The parts catalogue (design-parts-catalogue.md) lists 259 parts with status `driver`: a micropython-lib driver or an
Adafruit CircuitPython library of the portable tier exists for them, but the editor cannot use it yet. This is the
first version of the **driver importer**: it turns such a driver into a part with blocks, **without storing the
driver's code in this repository or on our site**. The code is fetched from its own repository, at a pinned version,
when the user adds the part's pack; we point to the source and import it, we do not house it.

## What is ours and what is theirs

| | Where | Licence |
|---|---|---|
| The driver (`ssd1306.py`, `adafruit_bme280/basic.py`, ...) and the helpers it needs (`adafruit_bus_device`) | its own repository; fetched into the user's browser, uploaded to the board's `/lib` | theirs (MIT for every first part), file unchanged, header kept |
| The pack definition: `pack.json` with the fetch list, `blocks.json` (block wording), `part.yaml`, `art.svg`, `icon.svg` | `openblocks/packages/spotpear-boards/packs/drv-<id>/`, `parts/<id>/` | ours |
| The spec (pinned sources) and curation of each curated pack, the board check | `tools/driver-import/` | ours |
| The compatibility layer (`busio`, `digitalio`, `board`, `spotpear_time`, `spotpear_parts`, `spotpear_screens`) | `openblocks/packages/spotpear-boards/compat/` | ours, MIT (an SPDX line in each file) |
| The importer: fetch and verify, API scan, block draft, curation | `openblocks/packages/spotpear-driver-import` (`@spotpear/driver-import`) | ours |

Curated block definitions are our own text (the wording a classroom tool would use: "BME280 on I2C [ENGINE] temperature (°C)"),
so they live in the repository. Tests never commit third-party files either: they fetch at the pinned sha into a
cache (`~/.cache/spotpear/driver-import/`), or use small hand-written fakes.

## The pack format addition: `fetch`

A pack (format 2) may carry a `fetch` object next to, or instead of, its own `driver`:

```jsonc
{
  "packVersion": 2,
  "id": "drv-bme280",
  "boards": ["spotpear-c3-minitv-144"],
  "driver": "...",                // optional, unchanged: a Python file of OURS in the pack folder
  "fetch": {
    "module": "adafruit_bme280",  // the module (or package) the blocks import; a program that imports it
                                  // gets every file below, and the compat modules, uploaded with it
    "sources": [
      {
        "name": "Adafruit CircuitPython BME280",
        "repo": "https://github.com/adafruit/Adafruit_CircuitPython_BME280",
        "version": "2.6.32",      // a tag or a 40-hex commit; never a branch
        "licence": "MIT",         // SPDX id, shown with the pack
        "files": [
          {
            "url": "https://raw.githubusercontent.com/adafruit/Adafruit_CircuitPython_BME280/2.6.32/adafruit_bme280/basic.py",
            "sha256": "48c1737fa695cdc5b99b930b538f5705ba879a023aa2c2c109898563b2c62015",
            "as": "adafruit_bme280/basic.py"   // the path under /lib on the board
          }
        ]
      },
      { "name": "Adafruit CircuitPython BusDevice", "repo": "...", "version": "5.2.17", "licence": "MIT",
        "files": [ ... "as": "adafruit_bus_device/i2c_device.py" ... ] }
    ],
    "compat": ["spotpear_time", "spotpear_parts", "busio", "digitalio"]   // our layer's modules it needs
  }
}
```

Rules (`validatePack`, `schema/pack.schema.json`):

- `url` is `https://`; for `raw.githubusercontent.com` the ref in the path must equal the source's `version`, so a
  file cannot follow a branch. A tag can still be moved upstream: `sha256` (64 hex digits, of the bytes served) is
  what makes a changed file be **refused** ("the file at <url> is not the one this pack was made for").
- `as` is a relative `.py` path of identifiers (`a/b.py`), unique in the pack; `module` must be one of them
  (`<module>.py`) or a folder of them (`<module>/...`).
- `compat` names modules of the bundled compatibility layer (`compatModules()` in `@spotpear/boards`), and with
  each one the modules it imports (`COMPAT_NEEDS`: `spotpear_parts` needs `spotpear_time` and `busio`, `board`
  needs `busio` and `spotpear_parts`). The first board check found a DHT pack that listed `spotpear_parts` alone
  and stopped with `ImportError: no module named 'spotpear_time'`; the validator now refuses such a list.
- `driver` and `fetch` may both be present: the blocks then import the pack's own driver, which imports the
  fetched module (no first part needs this).

Dependencies (`adafruit_bus_device`, `adafruit_register`) are listed the same way, as further `sources` of the
same pack. Two packs that list the same file (same `sha256`) share it: the browser cache is keyed by `sha256`, and
an upload writes a path once.

## Where each piece runs

**Offline (Node, `@spotpear/driver-import` scripts), for us when making a curated pack:**

1. `scripts/draft.mjs <spec.json>` fetches the files of a spec (the `fetch` object above without `sha256`, or with
   it to verify) into the cache, computes the sha256, scans the driver's public API, compiles every file with the
   in-browser compiler `@spotpear/mpy-cross` (1.29, the ESP32 boards) to prove it builds, and writes a draft pack
   folder: `pack.json` with the pinned fetch list, `blocks.json` drafted from the API, a generic `part.yaml`.
2. A person curates the draft (see below) and commits it under `packs/drv-<id>/` and `parts/<id>/`.

**In the browser, for the user:**

1. Adding the pack (the pack library's card, or later a catalogue entry's "Import this driver") resolves the
   record (`bundledPackRecord`, `fetchPackFromUrl` in `lib/packs/pack-loader.js`): every file of `fetch` is taken
   from the browser's driver cache (IndexedDB `spotpear-driver-files`, keyed by sha256, `lib/packs/driver-files.js`)
   or fetched from its `url`, its sha256 checked, and kept. The same happens when a project or the remembered packs
   load, so a new browser fetches once and then works offline. Each step is announced with its source (`repo`,
   `version`, `licence`); the driver fetch status (`components/driver-fetch-status`, bottom left of the editor)
   shows "Fetching ssd1306.py for OLED SSD1306 from micropython/micropython-lib at 0fe96b4 (MIT): 1 of 1" with a
   progress bar, then "driver ready" for a few seconds, or which pack cannot be used when a file cannot be fetched
   or is not the pinned one. Files that come from the cache leave nothing on screen.
2. Uploading a program that imports the pack's `module` writes the files to `/lib/<as>` (folders made as needed)
   and the compat modules to `/lib/<name>.py`; the existing upload path compiles each to `.mpy` with mpy-cross
   where the board loads them, skips files the board already has and logs each write.

The VM never fetches: it gets the texts in the pack record (`libraries`), as it gets a pack's own driver today.

## The compatibility layer (our code, `compat/`)

CircuitPython's portable libraries use only `busio`, `digitalio`, `time`, `struct`, `micropython.const` and pure
Python Adafruit helpers (`adafruit_bus_device`, `adafruit_register`); none touches SoC registers (checked for the
first parts: BME280, VL53L0X, SHT31-D, AHTx0, BusDevice). The layer maps them onto MicroPython:

- `busio.I2C(bus)` wraps the `machine.I2C` of an engine (`spotpear.i2c(n)`), or builds one from pins
  (`busio.I2C(scl, sda, frequency=...)`). `try_lock`/`unlock` (a flag), `scan`, `readfrom_into`, `writeto`,
  `writeto_then_readfrom` with `start`/`end` slices (memoryview, no copies; the write uses `stop=False` so the read
  follows with a repeated start), `deinit`, context manager.
- `busio.SPI(bus)` wraps a `machine.SPI` (or builds a `SoftSPI` from pins; `miso` defaults to `None`, never GPIO2
  on the C3): `configure(baudrate, polarity, phase, bits)` re-inits only when something changed, `write`,
  `readinto(write_value=)`, `write_readinto`, `frequency`, locks.
- `digitalio.DigitalInOut(pin)` over `machine.Pin` (a pin object or a GPIO number): `direction`, `value`, `pull`,
  `drive_mode`, `switch_to_output`, `switch_to_input`, `deinit`; `Direction`, `Pull`, `DriveMode`.
- `spotpear_time`: everything of `time` plus `monotonic()` (seconds since the module was imported, from
  `ticks_ms`, so a single-precision float stays precise to the millisecond for hours). MicroPython's built-in
  modules cannot take new attributes, so `spotpear_parts` puts this module in `sys.modules['time']` when the
  built-in has no `monotonic`; every later `import time` (the Adafruit libraries') gets it. Programs see the same
  `time` plus one function.
- `board`: `board.I2C()` / `board.SPI()` give the engine #1 bus wrapped, and `board.IO6` style names give GPIO
  numbers, so CircuitPython examples need few changes.
- `spotpear_parts`: what the curated blocks call. Importing it installs `spotpear_time`. `address(i2c, choices,
  name)` returns the first address of `choices` that answers on the bus, else raises
  `OSError("no BME280 at 0x77 or 0x76 on this I2C bus (found: 0x3c)")`; `i2c(bus)` gives one `busio.I2C` per
  machine bus; `measured(sensor, ms, name)` calls `sensor.measure()` at most every `ms` (a DHT11 answers once a
  second) and turns a timeout into `OSError("no answer from the DHT22")`.
- `spotpear_screens`: an attached display as a screen of its own (see "Displays" below).
- Not yet: `pulseio.PulseIn` over `machine.time_pulse_us` (HC-SR04, IR, Adafruit's DHT), `rotaryio`,
  `countio`, `pwmio` (small wrappers when a part needs them).

micropython-lib drivers (`ssd1306`, `dht`, `ds18x20`, ...) need none of it on the ESP32 boards: they take the engine's
`machine.I2C` / `machine.Pin` as they are. Note: the ESP32 firmware freezes `dht` (and `ds18x20`, `onewire`); the
frozen module comes first in `sys.path`, so the uploaded copy is only used on a firmware without it.

Host tests: `board-firmware/tests/compat_*.py` (run by `tests/run-tests.sh` with the unix MicroPython) drive the
layer against hand-written fake I2C and SPI buses.

## Drafting blocks, and curating them

The importer reads the driver **as data**: `scanPythonApi(text)` is a line scanner in TypeScript (no Python is run,
not even in tools) that lists module constants, classes, their constructor parameters, public methods with
parameters and defaults, properties with or without a setter, and the first docstring line of each. From that,
`draftBlocks(api, {className, bus, label})` drafts:

- one `instance` per engine: `<module>.<Class>(spotpear_parts.i2c(i2c(${ENGINE})), spotpear_parts.address(...))`
  for I2C (an engine dropdown, `engines:i2c:enabled`), `machine.Pin(pin_gpio(${PIN}))` for a pin-level part;
- a reporter per read-only property and per method whose name reads like a value (`read_*`, `get_*`, nouns), a
  command per setter ("set BME280 sea level pressure to [V]") and per other method, arguments from the parameters
  (numbers with their defaults);
- texts from the names ("BME280 on I2C [ENGINE] relative humidity", as the header packs say it), to be reworded.

Curation is a JSON overlay of ours (`tools/driver-import/curation/<id>.json`, applied by `applyCuration`): `texts`
(opcode -> wording), `hide` (opcodes), `order`, `category` (name, colours, menus), `add` (hand-written blocks: the
OLED's blocks, "turn SHT3x heater [on/off]", the DHT11 and DHT22 blocks), `instance` (constructor code). The
committed `blocks.json` is the result; the draft is a starting point, never shipped as it is.
`tools/driver-import/update-packs.sh` redraws every curated pack's `blocks.json` from its spec
(`tools/driver-import/specs/<id>.json`) and curation; it keeps `pack.json` and stops when the spec's fetch list no
longer matches it.

## The part (`part.yaml`) per bus

Generic templates the draft fills from the listing (name, chips, addresses) and a person completes from the
datasheet (voltages, header order on the common module):

- **I2C module**: header `[VCC, GND, SCL, SDA]`, `i2c.addresses` (the first is the default), `onboard:
  [i2c-pullups]`, roles `i2c.scl` / `i2c.sda`.
- **SPI module**: `[VCC, GND, SCK, MOSI, MISO, CS]` with roles `spi.sck`, `spi.mosi`, `spi.miso`, `digital.in` for
  CS (MISO absent on write-only displays).
- **One-wire / single data pin** (DHT, DS18B20): `[VCC, DATA, GND]`, role `digital.io` / `onewire.data`.
- **Pin-level** (HC-SR04, buttons): one pin per signal with `digital.in` / `digital.out`.

## Targets

- **ESP32 (the C3 MiniTV header) first.** The packs list `spotpear-c3-minitv-144`: it is the board with header
  engines (`enable I2C #n`). The S3 LCD BOX and the AMOLED have no I2C engine in their manifests (their I2C is
  internal); a part becomes theirs when a board offers a header bus. The DHT pack could list the BOX (it has
  header pins and a frozen `dht`); left for a check on the BOX.
- **micro:bit route: design-driver-import-microbit.md** (the adapter, the flattener, compiled upload).
- **micro:bit: not in this version.** Its MicroPython (v2.1.2, MicroPython 1.18) has `microbit.i2c` instead of
  `machine.I2C` (an adapter in the layer would cover `readfrom_into`/`writeto`), but also no `framebuf` (SSD1306),
  no `dht_readinto`, a flat file system (no packages such as `adafruit_bme280/`) and about 60 KB of heap.
  f-strings are not a blocker: mpy-cross 1.18 compiles BusDevice's `i2c_device.py` and every other first-part file.
  A pack says so with its `boards` list; a micro:bit route needs a flattening step (package -> one module) and
  the `microbit.i2c` adapter first.

## Licences

- The fetched file is written to the board as fetched: its header and licence notice stay in it.
- The pack carries `repo`, `version` and `licence` per source; the editor shows them where the pack is added and
  while its files download; the upload log names each file.
- Nothing of theirs is stored by us: not in git, not on the site. The user's browser keeps its own cache of the
  files it fetched (like a package manager's cache).
- A pack is made only from sources whose licence lets a user copy the file onto their board (MIT, BSD, Apache,
  ...); the draft tool refuses a source without a licence.

## The listing

A listing entry with status `driver` becomes `ready`, with `part: <id>`, when `parts/<id>/part.yaml` exists, names
`pack: drv-<id>`, and that bundled pack has a `fetch` list (the five of this version: `ssd1306`, `dht`, `bme280`,
`vl53l0x`, `sht3x`, the listing's own ids). Its `reason` then says the driver is fetched from its repository at a
pinned version. The parts library then offers the part, whose pack fetches its files when added. The survey tool
(`tools/parts-survey`) learns this after this branch is merged; `parts/listing.json` is not edited by hand.

## Routes: our blocks, or an extension's

For most parts there are two ways to get blocks: **ours** (a curated pack over the fetched driver: our wording,
our compat layer, checked by us) and, where one exists, **a MakeCode extension** for the same part, imported by the
MakeCode importer (design-makecode-import.md). The part's details let the person choose: "SpotPear blocks
(recommended)" or "Blocks from <extension>".

No new field is needed in the pack or the part for this:

- **Our route** is the part's `pack` (`part.yaml`): a pack with a `fetch` list (or a driver of its own).
- **The alternatives** are the listing entry's sources of kind `makecode` (the survey already records them, with
  the extension's repository). The survey writes them into the entry's `routes` field, ours first:

  ```jsonc
  "routes": [
    { "kind": "pack", "pack": "drv-bme280", "recommended": true },
    { "kind": "makecode", "repo": "github:<owner>/<extension>", "name": "<extension name>" }
  ]
  ```

  The editor's import side builds the choice from `routes` (another agent's work). A part without a pack of ours
  has only extension routes, and none is recommended.

## Displays: an attached display as a screen for our drawing blocks

A display part (SSD1306 now; SH1106, ST7789, ILI9341 later) does not get a block set of its own beside the board's.
It becomes a screen for the blocks we already have (sprites, backdrop, pen, "say", the drawing blocks), in one of
two roles:

- **PRIMARY**: the stage is drawn on the attached display instead of the board's own screen.
- **ADDITIONAL**: the board's screen keeps the stage, and the display has its own blocks with a display menu:
  "OLED on I2C [ENGINE] show text [T] at x [X] y [Y]", "clear OLED on I2C [ENGINE]", line, rectangle, brightness,
  inverted colours.

Which screen a program starts on is a board setting, **Primary display** (`primary-display` in the manifests of the
C3, the LCD BOX and the AMOLED, kept in NVS by `spotpear_settings` like the other board settings):

- "The board's screen" (`board`, the default; its Python is `spotpear_settings.reset("primary-display")`): the
  board's screen is primary, an attached display is ADDITIONAL until a block switches.
- "An attached display" (`attached`): the first attached display the program sets up makes itself primary
  (`use(self)` once its display is up). A second one stays ADDITIONAL.

The blocks ("draw on the OLED on I2C [ENGINE] instead of the board's screen" / "draw on the board's screen again")
switch while the program runs and override the setting: once a `use()` has run, the setting does nothing more. A
program that has no attached display, or never sets one up, starts on the board's screen whatever the setting says.
The LCD BOX and the AMOLED have the setting for when a display pack lists them; today `drv-ssd1306` lists only the
C3 (the S3 manifests have no I2C engine yet). The AI Dog has no setting: its own screen is an OLED (SSD1306
128x64, `oled.py`), its firmware has no `spotpear_settings`, and it has no I2C engine for a second display.

The OLED pack does not request the setting through `targets[board].settings`. Only the MakeCode importer fills
that (an extension's `yotta.config` needs, such as Bluetooth security): there the program cannot work without the
value. Adding an OLED is not a reason to move the stage to it, and a pack's request would change the start screen
of every program that only uses the OLED's own blocks (ADDITIONAL). The person picks it in Board settings, or the
program uses the switch block.

Scaling stays off: the drawing blocks work in the primary screen's pixels, and the "screen width" / "screen height"
reporters (`screen_size()` on feat/parts-catalogue, which reads LVGL's default display) give the primary screen's
size, so a program can fit its drawing to the board's screen or to the OLED.

**How it works (`compat/spotpear_screens.py`, ours, MIT).** LVGL 9 supports several displays. `Screen(panel,
width, height, rows=16)` creates an LVGL display for the panel (`lv.display_create`, RGB565, partial rendering
into a `width x rows` buffer), with its own screen and a `spotpear_draw.Canvas` on it, and gives the board's display
back as LVGL's default. Its flush callback thresholds each RGB565 area into the driver's 1-bit `framebuf` (the AI
Dog's `oled.py` approach: a pixel is lit when its high bits are, `0x8410`) and sends only the changed pages and
columns through the driver (`write_cmd` 0x21/0x22, `write_data`), so the driver (micropython-lib's `ssd1306.py`,
fetched at a pinned commit) stays the low-level panel layer, unchanged. `use(screen)` makes the screen LVGL's
default display and `spotpear._canvas` its canvas, so every drawing block lands there (PRIMARY); `use(None)` gives
both back.

**Order at start.** A generated program makes its `Screen`s in the setups, before `init_display()` in the code
(spotpear-python-generator: imports, functions, setups, code). LVGL 9 makes the first display created the default
and the board module builds its screen and canvas on the default display, so a `Screen` that made its display first
would take the board's place for good (the binding cannot set the default back to none:
`display_t.set_default(None)` is a `TypeError`). A `Screen` made while LVGL has no display waits: it wraps the
board module's `_new_screen()` once, and right after the board's screen is built it opens its display, then
applies the setting. A method of a waiting screen (`clear`, `text`, ...) or `use()` brings the board's screen up
first (`spotpear._surface()`). Found on the C3:

- The binding's display objects are new wrappers on every call: compare displays by size, not with `is`.
- The C3 hands flushes byte-swapped (`LV_COLOR_16_SWAP`), so `0x8410` reads as `0x1084`. The screen finds out at
  start: it renders one red frame without sending it to the panel and reads the byte order from the first flush.

**Memory.** On the C3 (about 100 KB free with the board's screen up) one 128x64 screen keeps about 35 KB: the
128x64 RGB565 canvas (16 KB) is most of it, the partial buffer (128x16x2 = 4 KB) and the 1 KB framebuf the rest.
A colour TFT (ST7789 240x240) cannot have a full canvas on the C3; it needs a canvas the size of the stage
scaled down, or drawing without a canvas (LVGL objects only).

**Scaling.** On the board the drawing blocks work in the screen's pixels (128x128 on the C3), not in the editor's
480x360 stage, and the OLED's canvas has the panel's size (128x64), so a program drawn for the C3's screen loses
its lower half on the OLED. Scaling the stage to the panel (by `min(128/480, 64/360)`, or each board's own size)
belongs to the drawing layer (`spotpear_draw`), for every screen alike; not done here. Sprites, labels and the
backdrop are created on `lv.screen_active()`, the default display's screen, so with PRIMARY they land on the OLED
too; only the canvas drawing was checked on the board. Text keeps a readable size (Montserrat 12).

**Refresh speed.** A full 128x64 frame is 1 KB over I2C: about 25 ms at 400 kHz, 100 ms at 100 kHz. Only the
pages an LVGL area touches are sent, and `refresh()` is the LVGL refresh of that display alone.

**micro:bit.** No LVGL: a display part there gets only the simple blocks (text, line, rectangle, clear) on the
driver's `framebuf`, if `framebuf` and the driver fit; the micro:bit firmware has no `framebuf` today.

**Done in this version.** ADDITIONAL and PRIMARY for the SSD1306 128x64 on the C3 (the `drv-ssd1306` pack). Checked
on the C3 with files only (no flashing) and no OLED attached: against a fake OLED the generated program draws (214
lit pixels, the rectangle, both ends of the line, an empty corner, a stable frame sha256), switches the drawing
blocks to the OLED and back; on the real bus it stops with "no OLED at 0x3c or 0x3d on this I2C bus (found:
nothing)". 128x32 panels, SH1106 and colour TFTs are next.

The primary-display setting was checked on the C3 the same way, with the program in the generated order (the OLED's
line before `init_display()`), run from RAM after a hard reset while the board's `main.py` was set aside (restored
from the backup afterwards, files identical by sha256, the NVS key reset): with `attached` the OLED waits for the
board's display, then is LVGL's default (128x64) with the drawing blocks on it, a 20x10 rectangle lights 200 pixels
on it, the board's canvas is on the board's display (128x128), and "draw on the board's screen again" gives the
board back; with the default the board stays primary and the OLED gets nothing. Host test:
`board-firmware/tests/compat_screens_primary.py`.

## Tests

- `@spotpear/boards`: the `fetch` validation, the bundled `drv-*` packs, the compat modules exported.
- `@spotpear/driver-import`: fetch and sha256 check (a fake `fetch`), the API scanner and the draft on small
  hand-written Python, curation.
- scratch-vm: a fetch pack's files go with a program that imports its module; nested folders are made.
- scratch-gui: the record of a fetch pack is resolved from the cache or fetched, with progress; the status
  component.
- Generator: a golden program per `drv-*` pack (`test/fixtures/packs/`).
- Host: the compat layer and `spotpear_screens` against fake buses (`board-firmware/tests/compat_*.py`). The
  fetched drivers are not run on the host: downloaded code runs only on a board.
- Board (`tools/driver-import/boardcheck`, files only, no flashing): for each curated pack the fetched driver
  (compiled with mpy-cross), the layer, hand-written fake devices and the pack's generated program go to the C3.
  The program runs once against the fake devices (a BME280 with the Bosch datasheet's worked example reads
  25.08 °C and 1006.53 hPa, as the datasheet says; SHT3x 25.0 °C / 50.0 %; VL53L0X 150 mm; DHT22 25.0 °C / 50 %) and
  once on the real bus with no sensor attached, where it stops with "no <part> at 0x.. on this I2C bus (found:
  nothing)" ("no answer from the DHT22" for the DHT). Then `/lib` is removed and the board's files compared with the
  listing taken before.
