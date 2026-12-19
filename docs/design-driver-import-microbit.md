# Imported drivers on the micro:bit (design, 2026-12-20)

The driver importer (design-driver-import.md) puts CircuitPython and MicroPython drivers, fetched from their own
repositories at a pinned version, on the ESP32 boards. This is the micro:bit V2 route: the same packs, the same
blocks and the same fetched files, on the micro:bit's MicroPython (v2.1.2, MicroPython 1.18).

Three things stand in the way on the micro:bit, and each gets one piece:

| What the micro:bit lacks | The piece |
|---|---|
| `machine.I2C` / `machine.SPI` / `machine.Pin`: it has `microbit.i2c`, `microbit.spi`, `microbit.uart`, `microbit.pinN` | **the adapter**: `busio`, `digitalio` and `board` written over the `microbit` module (`compat/microbit/`) |
| folders: its file system is flat, so `adafruit_bme280/basic.py` cannot exist | **the flattener**: a package becomes one module, `adafruit_bme280.py` (`flattenPackage`, `@spotpear/driver-import`) |
| room: 64 KB of heap, about 20 KB of file system, no f-strings in its own compiler | **compiled upload**: fetched files go as `.mpy` (mpy-cross 1.18), which only the SpotPear micro:bit firmware loads |

Only CircuitPython I2C drivers take this route in this version (BME280, SHT3x; VL53L0X and AHTx0 have the same
shape). The micropython-lib drivers of the first packs do not: `ssd1306` needs `framebuf` and `dht` needs
`dht_readinto`, which the micro:bit firmware does not have.

## The adapter (ours, MIT): `compat/microbit/`

`busio`, `digitalio` and `board` have a micro:bit version in `openblocks/packages/spotpear-boards/compat/microbit/`;
`spotpear_time` and `spotpear_parts` are the same file on every board. `compatModules('microbit')` gives the
layer with the micro:bit versions in place of the ESP32 ones, under the same module names, so a pack's
`fetch.compat` list is the same on both boards.

### Coverage

| CircuitPython | micro:bit call | Notes |
|---|---|---|
| `busio.I2C(scl, sda, frequency=)` | `microbit.i2c.init(freq=, scl=, sda=)` | One I2C bus: a second `busio.I2C` on other pins moves the same bus. Pins as `microbit.pinN` or numbers. `timeout` is ignored |
| `busio.I2C(microbit.i2c)` | the bus as it is (P19 SCL, P20 SDA, 100 kHz) | what `spotpear_parts.i2c(1)` and `board.I2C()` give |
| `I2C.scan()` | `i2c.scan()` | |
| `I2C.readfrom_into(addr, buf, start=, end=)` | `i2c.read(addr, n)`, copied into the slice | `bytes` come back; the copy is a loop (the firmware has no slice assignment) |
| `I2C.writeto(addr, buf, start=, end=)` | `i2c.write(addr, memoryview slice)` | zero-length writes work (the probe of `I2CDevice`) |
| `I2C.writeto_then_readfrom(...)` | `i2c.write(addr, out, repeat=True)` then `i2c.read` | repeated start, as on the ESP32 |
| `try_lock`, `unlock`, `deinit`, `with` | a flag | as on the ESP32 |
| `busio.SPI(clock, MOSI=, MISO=)` | `microbit.spi.init(baudrate, bits, mode, sclk=, mosi=, miso=)` at `configure()` | One SPI bus; default pins P13 SCK, P15 MOSI, P14 MISO. `mode` is `polarity << 1 \| phase` |
| `SPI.configure(baudrate=, polarity=, phase=, bits=)` | `spi.init(...)`, only when something changed | `frequency` is what was asked |
| `SPI.write`, `readinto(write_value=)`, `write_readinto` | `spi.write`, `spi.read(n, value)` + copy, `spi.write_readinto` | |
| `busio.UART(tx, rx, baudrate=, bits=, parity=, stop=, timeout=)` | `microbit.uart.init(baudrate=, bits=, parity=, stop=, tx=, rx=)` | **Takes the USB serial line**: the editor's console is gone until `deinit()` (which gives the UART back to USB at 115200) or a reset |
| `UART.read(n)`, `readinto`, `readline`, `write` | `uart.read/readinto/readline/write`, waiting up to `timeout` s | |
| `UART.in_waiting` | `uart.any()` | 1 or 0: the micro:bit does not say how many bytes |
| `UART.reset_input_buffer()`, `deinit()`, `baudrate` | reads until empty; `uart.init(115200)` | |
| `digitalio.DigitalInOut(pin)` | `microbit.pinN` (or a number) | |
| `switch_to_output(value, drive_mode)`, `value =` | `pin.write_digital` | `OPEN_DRAIN` is emulated: 0 drives low, 1 lets go (`read_digital`) |
| `switch_to_input(pull)`, `value` | `pin.read_digital()`, `pin.set_pull(PULL_UP / PULL_DOWN / NO_PULL)` | The value of an output pin is the last one written (reading it would make it an input) |
| `board.I2C()`, `board.SPI()` | the bus wrappers above | |
| `board.P0` ... `board.P16`, `board.P19`, `board.P20`, `board.D0`..., `board.SCL`, `board.SDA`, `board.SCK`, `board.MOSI`, `board.MISO` | `microbit.pinN` | through the module's `__getattr__` |

Not covered: `busio.I2C` on a second bus (the internal bus of the accelerometer and compass is CODAL's, not
MicroPython's), I2C clock stretching settings, `SPI` with `half_duplex`, `board.UART()` (the micro:bit has no
default UART pins), `pwmio`, `analogio`, `pulseio`, `rotaryio`, `countio`, and anything that needs descriptors
(`adafruit_register`'s `RWBit` style fields: the firmware is built without `__get__` / `__set__`).

### Engines and the bus the blocks name

The blocks of an I2C pack name an engine: "BME280 on I2C [#1] temperature". The micro:bit manifest gets one
built-in I2C engine (`engines.i2c: {count: 1, builtin: true}`): the dropdown shows `#1` without an enable block,
and the pin plan knows it exists.

The blocks' Python names the bus by its number, `spotpear_parts.i2c(1)`, instead of the board function
`i2c(1)` (on the micro:bit `i2c` is the `microbit.i2c` object, which cannot be called). `spotpear_parts.i2c(n)`
takes the engine's number on every board: on the ESP32 it is `spotpear.i2c(n)` wrapped once (as `i2c(n)` was
before), on the micro:bit `microbit.i2c` wrapped once, and any other number is an error that says the micro:bit
has one bus. A program for the C3 therefore does exactly what it did; the text of its instance line changes from
`spotpear_parts.i2c(i2c(1))` to `spotpear_parts.i2c(1)`.

## Flattening a package into one module

`flattenPackage(files, options)` (`@spotpear/driver-import`, TypeScript, run on fetched text in the editor and in
the tools) joins the files of one package (`adafruit_bme280/__init__.py`, `basic.py`, `protocol.py`) into one
module named after the package (`adafruit_bme280.py`). Nothing is run: the files are read as text with a small
tokenizer (strings, comments, brackets, line continuations), so an `import` inside a docstring is left alone.
`flattenLibraries(fetch, libraries)` does it for every package of a pack and passes single-file modules
(`adafruit_sht31d.py`) through.

Rules:

1. **Order.** Files are ordered so that a file comes after the files of the package it imports from (a
   topological sort on the intra-package imports, the fetch list's order otherwise). `__init__.py` is a file like
   the others. A cycle is refused.
2. **Imports from the package itself** (absolute `from adafruit_bme280.protocol import I2C_Impl` or relative
   `from .protocol import I2C_Impl`, at any indentation) are removed: the names are already in the module. An
   alias becomes an assignment (`from .basic import X as Y` -> `Y = X`), `from . import basic` becomes
   `import adafruit_bme280.basic as basic`, and a statement left empty becomes `pass` (so an indented block stays
   valid). Private constants (`_X = const(1)`) are only known to the compiler, never stored in the module: an
   import that kept them would fail, removing it works.
3. **Imports of the package's submodules from outside** keep working: the joined module starts with a header
   that registers itself under every submodule name (`sys.modules["adafruit_bme280.basic"] =
   sys.modules["adafruit_bme280"]`). MicroPython 1.18's import takes an already-loaded name before it looks at the
   file system, so the program's `import adafruit_bme280.basic` loads `adafruit_bme280.py` and finds
   `adafruit_bme280.basic` registered; another package's `from adafruit_bus_device.i2c_device import I2CDevice`
   does the same with the joined `adafruit_bus_device.py`. `import adafruit_bme280.basic` inside the package is
   left as it is for the same reason.
4. **Names.** The top-level names each file defines (`def`, `class`, `NAME = ...`, `NAME = const(...)`) are
   collected. A name defined again with the same text is dropped from the later file (the BME280's files repeat
   their register constants; a repeated `_X = const(...)` would even be a syntax error, as the compiler replaces
   `_X` by its value before it sees the assignment). A name defined again with other text is a **clash**, and the
   package is refused with the names and files ("Adafruit_BME280_I2C is defined by adafruit_bme280/basic.py and
   adafruit_bme280/advanced.py"), except the metadata `__version__` and `__repo__`, where the first file's
   value is kept. A top-level name equal to a submodule's name is refused too (the import machinery sets that
   attribute).
5. **`const`.** One module is one compilation unit: a constant of `protocol.py` is known in `basic.py`, which
   is what the import removed in rule 2 relied on.
6. **Licences.** Every file goes in whole, its licence header and notice included, after a line that names it
   (`# ---- adafruit_bme280/basic.py ----`); the header of the joined module says it was joined from these files,
   at which repository and version, under which licence. The only changes are the import lines of rule 2.

What the flattener cannot handle (it refuses, with the reason):

- two files that define the same name differently (the full BME280 package: `basic.py` and `advanced.py` both
  define `Adafruit_BME280_I2C`; the `drv-bme280` pack fetches `basic.py` and `protocol.py` only, which join);
- a relative import that leaves the package (`from .. import x`);
- code that inspects `__name__` or `__file__` per file (each file now has the package's), or that reads a
  submodule as an object distinct from the package (`adafruit_bme280.basic is adafruit_bme280` is true).

## .mpy or source

The editor already compiles pack drivers to `.mpy` where the board loads them (`devices/compiled-modules.js`):
the SpotPear micro:bit firmware (2.1.2_spotpear3) says `.mpy` version 5, and the editor compiles with mpy-cross
1.18 for it (`-march=armv7emsp`; bytecode only, so the architecture does not matter). The joined module goes
through the same step.

On the micro:bit fetched files **must** go compiled:

- the micro:bit firmware's own compiler has no f-strings (they are in the "extra features" level, the micro:bit
  builds "core"), and BusDevice, the BME280 and the SHT3x drivers use them; mpy-cross 1.18 compiles them;
- compiling a 15 KB source needs more heap than the program then has left; a `.mpy` is loaded without a parse.

The upload refuses a fetched file for the micro:bit that did not compile (the official firmware, which loads no
`.mpy`; compiled uploads turned off in the settings; a compile error) and says which and why. Sizes: see "Numbers".

## Upload layout on the flat file system

A program that imports `adafruit_bme280.basic` on the micro:bit gets, next to `main.py`:

| File | What |
|---|---|
| `spotpear_time.mpy`, `spotpear_parts.mpy`, `busio.mpy`, `digitalio.mpy` | the layer the pack lists, micro:bit versions |
| `adafruit_bme280.mpy` | `__init__.py` + `protocol.py` + `basic.py`, joined |
| `adafruit_bus_device.mpy` | `__init__.py` + `i2c_device.py` + `spi_device.py`, joined |
| `main.py` | the program |

The VM gives every file the path `/lib/<name>.py` (`devices/drivers.js`), as on the ESP32; the serial link writes
it at the root of a flat file system (`<name>.py`, then `<name>.mpy` when compiled, removing the other one). Names
are package names: `adafruit_bus_device.mpy` is 23 characters, under the file system's 120.

## How the pack says it

- `boards` lists `bbc-microbit` next to the ESP32 board. Nothing else is needed for the files: the flat file
  system is the board's (`connection.filesystem: "flat"` in its manifest), so the VM asks the editor's flattener
  for every pack it uploads to such a board (`vm.setPackageFlattener`, like `vm.setModuleCompiler`), and the
  micro:bit's layer comes from its `python.module` (`compatTarget(manifest)` is `microbit`).
- `targets["bbc-microbit"].api` replaces `requires.api` on that board: the ESP32's `>=1.5` (the I2C engines) means
  nothing against the micro:bit's own API numbering (1.0.0).
- `fetch.compat` is one list for every board. `COMPAT_NEEDS` is the same for both layers (the micro:bit `board`
  needs `busio` and `spotpear_parts`); the test that checks it reads both. `spotpear_screens` has no micro:bit
  version: a pack that lists it cannot list `bbc-microbit` (the validator says so).

## Numbers

Filled in from the measurements below (host and board).

## Tests

- `@spotpear/driver-import`: the flattener on small hand-written packages (imports at every depth, aliases,
  relative imports, strings that look like imports, const repeats, clashes, cycles) and on the real shapes of
  `adafruit_bme280` (with and without `advanced.py`) and `adafruit_bus_device`, rebuilt from the cache when it is
  there; the joined modules compile with mpy-cross 1.18.
- `@spotpear/boards`: `compatModules('microbit')`, `COMPAT_NEEDS` for both layers, `targets.<board>.api`, the packs
  with `bbc-microbit`.
- scratch-vm: on a flat board a fetched package goes as one module, the micro:bit layer is used, a missing
  flattener or a clash stops the upload with the reason, an uncompiled fetched file is refused.
- Host (`board-firmware/tests/compat_microbit.py`, unix MicroPython): the micro:bit layer against a fake
  `microbit` module, and the joined BME280 against a fake bus, imported the way the program imports it.
- Board (`tools/driver-import/boardcheck`, files only, no flashing): the generated micro:bit programs against fake
  devices, as on the C3.
