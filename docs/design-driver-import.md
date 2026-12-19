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
| The compatibility layer (`busio`, `digitalio`, `board`, `spotpear_time`, `spotpear_parts`) | `openblocks/packages/spotpear-boards/compat/` | ours, MIT (an SPDX line in each file) |
| The importer: fetch and verify, API scan, block draft, curation | `openblocks/packages/spotpear-driver-import` (`@spotpear/driver-import`) | ours |

Curated block definitions are our own text (the wording a classroom tool would use: "BME280 temperature (°C)"),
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
    "compat": ["busio", "digitalio", "spotpear_time", "spotpear_parts"]   // our layer's modules it needs
  }
}
```

Rules (`validatePack`, `schema/pack.schema.json`):

- `url` is `https://`; for `raw.githubusercontent.com` the ref in the path must equal the source's `version`, so a
  file cannot follow a branch. A tag can still be moved upstream: `sha256` (64 hex digits, of the bytes served) is
  what makes a changed file be **refused** ("the file at <url> is not the one this pack was made for").
- `as` is a relative `.py` path of identifiers (`a/b.py`), unique in the pack; `module` must be one of them
  (`<module>.py`) or a folder of them (`<module>/...`).
- `compat` names modules of the bundled compatibility layer (`compatModules()` in `@spotpear/boards`).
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

1. Adding the pack (the pack library's card, or a catalogue entry's "Import this driver") resolves the record:
   every file of `fetch` is taken from the browser's driver cache (IndexedDB `spotpear-driver-files`, keyed by
   sha256) or fetched from its `url`, its sha256 checked, and kept. Progress is reported per file with its source
   (`repo`, `version`, `licence`) so the UI can say where the code comes from while it downloads.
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
  machine bus; `measured(sensor, ms)` calls `sensor.measure()` at most every `ms` (a DHT11 answers once a second)
  and turns a timeout into `OSError("no answer from the sensor")`.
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
- texts from the names ("BME280 [ENGINE] relative humidity"), to be reworded.

Curation is a JSON overlay of ours (`curation.json` in the pack folder's draft, applied by `applyCuration`):
`texts` (opcode -> wording), `hide` (opcodes), `order`, `category` (name, colours), `add` (hand-written blocks:
"OLED show text [T] at x [X] y [Y]" is `fill`, `text`, `show` in one block), `instance` (constructor code). The
committed `blocks.json` is the result; the draft is a starting point, never shipped as it is.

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
  engines (`enable I2C #n`). The S3 boxes have no user pads (their I2C is internal); a part becomes theirs when
  a board offers a header bus.
- **micro:bit: not in this version.** Its MicroPython (v2.1.2, MicroPython 1.18) has `microbit.i2c` instead of
  `machine.I2C` (an adapter in the layer would cover `readfrom_into`/`writeto`), but also no `framebuf` (SSD1306),
  no `dht_readinto`, no f-strings (Adafruit's BusDevice uses them), a flat file system (no packages such as
  `adafruit_bme280/`) and about 60 KB of heap. A pack says so with its `boards` list; a micro:bit route needs a
  flattening step (package -> one module) and a source check for f-strings first.

## Licences

- The fetched file is written to the board as fetched: its header and licence notice stay in it.
- The pack carries `repo`, `version` and `licence` per source; the editor shows them where the pack is added and
  while its files download; the upload log names each file.
- Nothing of theirs is stored by us: not in git, not on the site. The user's browser keeps its own cache of the
  files it fetched (like a package manager's cache).
- A pack is made only from sources whose licence lets a user copy the file onto their board (MIT, BSD, Apache,
  ...); the draft tool refuses a source without a licence.

## The listing

A listing entry with status `driver` becomes `ready` when a bundled pack with a `fetch` list exists for its part
(`part.yaml` with `pack: drv-<id>`). The parts library then offers "Import this driver" for it, which adds that
pack (and so fetches its files). The survey tool (`tools/parts-survey`) learns this after this branch is merged;
`parts/listing.json` is not edited by hand.

## Tests

- `@spotpear/boards`: the `fetch` validation, the bundled `drv-*` packs, the compat modules exported.
- `@spotpear/driver-import`: fetch and sha256 check (a fake `fetch`), the API scanner and the draft on small
  hand-written Python, curation.
- scratch-vm: a fetch pack's files go with a program that imports its module; nested folders are made.
- scratch-gui: the record of a fetch pack is resolved from the cache or fetched, with progress.
- Generator: a golden program per `drv-*` pack (`test/fixtures/packs/`).
- Host: `tools/driver-import/hostcheck.sh` runs each generated program on the unix MicroPython with the fetched
  driver (from the cache), the layer and a fake device on a fake bus.
- Board: the fetched driver, the layer and a generated program on the C3, with no sensor attached: it imports,
  constructs on the I2C engine, scans and fails with "no ... at 0x..".
