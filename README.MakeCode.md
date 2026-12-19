# MakeCode extensions in SpotPear Blocks

**Status:** plan agreed, proof of concept in progress (started 2026-12-16).
This document records how Microsoft MakeCode extensions work, what we found when we
surveyed them, how we plan to use them in SpotPear Blocks, and what the proof of
concept has shown so far. It is updated as the work moves on.

Contents:

1. [Why](#1-why)
2. [How MakeCode runs an extension](#2-how-makecode-runs-an-extension)
3. [How this differs from micro:bit MicroPython](#3-how-this-differs-from-microbit-micropython)
4. [Survey of 195 MakeCode extensions with native code](#4-survey-of-195-makecode-extensions-with-native-code)
5. [The plan](#5-the-plan)
6. [Proof of concept](#6-proof-of-concept)
7. [Decisions and open questions](#7-decisions-and-open-questions)
8. [Appendix: all 195 extensions](#8-appendix-all-195-extensions)
9. [Sources](#9-sources)

---

## 1. Why

Hundreds of hardware add-ons for the BBC micro:bit (robot cars, sensors, displays,
IR remotes, IoT modules) ship their software as MakeCode extensions. One of them is the
Siyeenove Pybit robot base we want to offer as a kit
([`siyeenove/pxt_pybit`](https://github.com/siyeenove/pxt_pybit)).
If SpotPear Blocks can import these extensions, a large catalogue of hardware becomes
available without writing every driver by hand.

SpotPear Blocks runs MicroPython on the micro:bit; MakeCode does not. So an extension
cannot be used as it is. It has to be translated, and its C++ has to be compiled for
MicroPython.

## 2. How MakeCode runs an extension

Checked against Microsoft's source: `microsoft/pxt` (`pxtlib/cpp.ts`,
`pxtlib/shared/extensioninfo.ts`, `pxtcompiler/emitter/`) and `microsoft/pxt-microbit`
(`pxtarget.json`, `libs/core/pxt.h`, `targetconfig.json`).

### 2.1 What an extension contains

An extension is a GitHub repository with a `pxt.json` file listing its files:

```json
{
  "name": "pxt-pybit",
  "dependencies": { "core": "*" },
  "files": ["main.ts", "IR.cpp", "shims.d.ts", "enums.d.ts", "_locales/zh-cn/pxt-pybit-strings.json"],
  "supportedTargets": ["microbit"]
}
```

- **TypeScript (`.ts`)** holds the blocks. Comments starting `//%` describe each block:
  `//% block="IR value"`, `//% group="Infrared sensor"`, `//% weight=150`,
  field editors such as `//% irButton.fieldEditor="gridpicker"`.
- **C++ (`.cpp`, `.h`)** is optional. It is used when TypeScript is too slow or cannot
  reach the hardware: microsecond timing, interrupts, bundled C libraries.
- **Assembly (`.s`, `.asm`)** is rare; in practice it is the NeoPixel `sendBuffer` routine.
- **`_locales/`** holds translations of the block text.

### 2.2 TypeScript is compiled in the browser

MakeCode never runs TypeScript on the board; there is no JavaScript engine on the
micro:bit. Blocks become *Static TypeScript*, a strict subset of TypeScript, which the
browser compiles straight to ARM Thumb machine code with MakeCode's own compiler and
assembler (`pxtcompiler/emitter/backthumb.ts`, `thumb.ts`). The micro:bit target turns on
`taggedInts`, `floatingPoint` and a garbage collector (`gc`) in `pxtarget.json`. No server
is involved.

### 2.3 C++ is compiled by Microsoft's cloud build service

A C++ function is offered to TypeScript by a `//%` comment above it:

```cpp
#include "pxt.h"
namespace pybitInfrared {
  //%
  int irCode() { remote_decode(); return data; }
}
```

and TypeScript binds to it with `shim=`:

```ts
//% shim=pybitInfrared::irCode
function irCode(): number { return 0; }   // the body only runs in the browser simulator
```

MakeCode scans the C++ for `//%` lines (with a small C++ reader, not a compiler) and
generates the TypeScript declarations in `shims.d.ts`. To build, it:

1. copies the `.cpp` and `.h` files of every package in the project (the core library
   and each extension) into one source tree;
2. generates `pointers.cpp` (a table of the addresses of every `//%` function),
   `main.cpp`, `pxtconfig.h` and a build file: `codal.json` naming `codal-microbit-v2`
   for the micro:bit V2, yotta files for the V1;
3. takes the SHA-256 of the whole build request;
4. looks for a finished image under that hash: the browser cache, then
   `<cdn>/compile/<sha>.hex`; if none exists it posts the request to
   `compile/extension/project`, and the cloud compiles CODAL plus all the C++ with ARM GCC
   in Docker. The browser polls every 8 seconds and gives up after 5 minutes.

Because results are cached by hash, a given combination of C++ is built once for all users.
The offline app uses a bundled `hexcache/` and cannot build new combinations.

### 2.4 The download is a whole firmware image

The browser writes the compiled TypeScript into the free space of the cached image. Calls
to C++ go through the `pointers.cpp` table. Every download replaces the whole firmware. The
micro:bit V1 (micro:bit DAL) and V2 (CODAL) builds are joined into one "universal" hex.

### 2.5 The C++ is written for CODAL

`pxt.h` pulls in the micro:bit runtime and declares `extern MicroBit uBit;`. Extension C++
calls it directly: `uBit.io.P9.getDigitalValue()`, `system_timer_current_time_us()`,
`uBit.i2c.write(...)`, `uBit.messageBus.listen(...)`. On the V2 that runtime is CODAL
(`lancaster-university/codal-microbit-v2`); CODAL V2 also ships mbed-style compatibility
classes (`inc/compat/`: `mbed.h`, `InterruptIn`, `Ticker`, `Timeout`, `PwmOut`,
`DigitalIn`, `DigitalOut`), so older mbed-style code still builds.

## 3. How this differs from micro:bit MicroPython

Checked against `microbit-foundation/micropython-microbit-v2` v2.1.2 (the version on our
firmware release `fw-bbc-microbit-1.1.1_2.1.2`).

| | MakeCode | micro:bit MicroPython V2 |
|---|---|---|
| Runtime | CODAL (V2), DAL (V1) | **CODAL** `codal-microbit-v2` v0.2.43 (pinned in `src/codal_app/codal.json`), with its own `MicroBit uBit;` |
| A program is | machine code, flashed with the whole firmware | `main.py`, uploaded to the filesystem; firmware stays |
| C++ | compiled into each download | only what is built into the firmware |
| Loading compiled code at run time | – | off: `MICROPY_PERSISTENT_CODE_LOAD` is not set |
| Native code support | – | inline Thumb assembler only (`MICROPY_EMIT_INLINE_THUMB 1`). In MicroPython 1.18 a `.mpy` file may only hold native code if the native emitter (`MICROPY_EMIT_THUMB`) is built in, so that has to be switched on too (section 6.3) |
| Memory | – | 64 KB Python heap, 24 KB filesystem (`0x6D000`–`0x73000`) |
| Bluetooth | yes | built with Bluetooth off (`MICROBIT_BLE_ENABLED 0`) |
| Base MicroPython | – | **v1.18** (commit `da4b38e`, January 2022); `.mpy` format version 5 |

Because micro:bit MicroPython V2 is built on the same CODAL, extension C++ written for
CODAL can be compiled for it. The micro:bit V1 uses MicroPython v1.1.1 on the old DAL with
almost no free flash, so everything below is **V2 only**.

## 4. Survey of 195 MakeCode extensions with native code

### 4.1 Method

| Source | Repositories |
|---|---|
| Microsoft's approved micro:bit list (`pxt-microbit/targetconfig.json`) | 342 (341 readable). All `pxt.json` and TypeScript read; 69 compile native code |
| GitHub code search for CODAL calls in `.cpp` files (10 queries) | 231 more repositories with an extension layout and native code |
| Kept: micro:bit extensions whose `pxt.json` lists native files | 248 |
| After merging forks with identical native code | **195 distinct extensions** (66 approved, 129 not) |

The files were downloaded and read as data, never run. Features were found by source
patterns, not by compiling, so the numbers are estimates. The scripts are in
[`tools/makecode-survey/`](tools/makecode-survey/) and the results in
[`docs/makecode/`](docs/makecode/) (JSON, CSV and the table in the appendix).

### 4.2 What the native code uses

| Uses | Extensions | Share |
|---|---|---|
| `pxt.h` (MakeCode's runtime header) | 191 | 98% |
| heap (`new`, `malloc`) | 106 | 54% |
| callbacks into the program (`runAction`, `messageBus.listen`, fibers) | 70 | 36% |
| V1/V2 branches (`#if MICROBIT_CODAL`) | 70 | 36% |
| serial port | 60 | 31% |
| floating point | 60 | 31% |
| MakeCode `String` | 59 | 30% |
| mbed-style classes | 52 | 27% |
| I2C | 37 | 19% |
| C++ standard library (`std::`, `<vector>`, `<map>`) | 37 | 19% |
| microsecond clock | 36 | 18% |
| MakeCode `Buffer` | 32 | 16% |
| Bluetooth | 28 | 14% |
| busy-wait in microseconds | 28 | 14% |
| nRF52 registers directly | 25 | 13% |
| interrupt handlers, `NVIC` | 24 | 12% |
| 5×5 display | 18 | 9% |
| pin edge or pulse events | 16 | 8% |
| assembly (files or inline) | 13 | 7% |
| audio pipeline (mixer, microphone) | 11 | 6% |
| radio | 7 | 4% |

**Size:** median 255 code lines (comments and braces removed); a quarter have 56 or fewer;
90% have fewer than 1,210; the largest has 9,645.

**What they are for:** IR remotes 36, Bluetooth 29, audio and speech 28, robots and motor
boards 18, sensors 17, displays 14, Wi-Fi/IoT modules 12, LED strips 7, vision cameras 7,
other 27.

**IR remotes are the most common reason for C++.** 19 bundle the mbed **RemoteIR**
library (`ReceiverIR`, `TransmitterIR`: interrupt driven, works on V2 through CODAL's
`InterruptIn` compatibility class), 12 poll the pin in a busy loop like the Pybit, and one
uses pin pulse events.

**Hardware the runtime already owns.** CODAL V2 uses TIMER1 (system timer), TIMER2 (ADC),
TIMER3 (capacitive touch), TIMER4 (display) and UARTE0 (USB serial). Extensions that
reprogram those conflict with it.

### 4.3 Third-party code inside extensions

| Library | Extensions |
|---|---|
| mbed RemoteIR | 19 |
| DS18B20 1-Wire temperature | 11 |
| NeoPixel `sendBuffer` assembly | 8 |
| Adafruit GFX and SSD1306 | 6 |
| USB/BLE HID (keyboard, mouse) | 5 |
| AITosee Sentry SDK | 4 |
| small neural networks | 4 |
| AITosee Sengo SDK, Jacdac, SparkFun MAX3010x | 3 each |
| Morpx MU Vision SDK, Waveshare LCD driver, Bosch BMx, SPI RAM, drum samples | 2 each |

Licences are mostly MIT, with some Apache and BSD. Each pack must check its own.

### 4.4 The TypeScript side (all 341 readable approved extensions)

Most used: `basic.pause` (198), `pins.createBuffer` (146), `pins.digitalWritePin` (140),
`pins.i2cWriteBuffer` (121), `control.waitMicros` (95), `pins.digitalReadPin` (93),
`pins.setPull` (84), `pins.i2cWriteNumber`/`i2cReadNumber` (84/83),
`pins.analogReadPin` (75), `pins.pulseIn` (66), `control.inBackground` (66),
`pins.analogWritePin` (66), `control.onEvent` (58), `serial.writeLine` (47),
`pins.servoWritePin` (43), `serial.redirect` (32).

- 27% bind to C++ with `shim=`, many of them to MakeCode's own core C++ (`images::`,
  `control::`, `input::`, `pxt::`), which the importer has to map as well.
- Two features have no equivalent in micro:bit MicroPython: pin pulse events
  (`pins.onPulsed`, 18 extensions) and background tasks (`control.inBackground`, 66).
- **149 repositories depend on other GitHub extensions**, most often
  `microsoft/pxt-neopixel` (32), `microsoft/pxt-ws2812b` (25), 4tronix `fireledsbase` (14),
  `elecfreaks/pxt-neopixel` (9), `tinkertanker/pxt-oled-ssd1306` (7) and Forward
  Education's modules. The importer must fetch whole dependency trees.

### 4.5 Tiers for SpotPear Blocks

| Tier | Count | Meaning |
|---|---|---|
| 0: not needed | 5 | Only NeoPixel assembly; MicroPython has `neopixel` built in |
| 1: plain | 66 | Pins, timing, I2C/SPI/serial, events, maths |
| 2: needs MakeCode helpers | 66 | Also `Buffer`, `String`, callbacks or MakeCode number types |
| 3: probably too big | 16 | Over 1,000 code lines (cameras, graphics displays, speech) for a 24 KB filesystem and 64 KB heap |
| 4: conflicts with MicroPython | 42 | Bluetooth, radio, hardware the runtime owns, deep sleep |

So about **132 of 195 (68%)** should be loadable once tiers 1 and 2 are supported.
Kits we care about: the Siyeenove **Pybit** (79 code lines: pins and the microsecond
clock), Siyeenove mCar and mShield, Elecfreaks Cutebot and Kitronik boards are tier 1; the
DFRobot Maqueen family is tier 2.

## 5. The plan

### 5.1 Two routes

```
MakeCode extension (GitHub)
 ├── pxt.json, //% comments, _locales ──► importer ──► blocks.json, translations
 ├── TypeScript ──► importer ──► Python ──► mpy-cross ──► .mpy (bytecode or viper)    MAIN ROUTE
 └── C++ ──► clang + CODAL headers + MakeCode helper layer ──► mpy_ld ──► native .mpy   C++ ROUTE
                                                                              │
                     device-link writes the .mpy files and main.py to the board ◄┘
```

Both routes run in the browser (with the same tools in CI for our own catalogue), so no
server is needed, and results are cached by a hash of their sources as MakeCode does.

### 5.2 Main route: TypeScript → Python → `.mpy`

1. **Importer.** Reads `pxt.json` and resolves dependencies; turns `//%` comments into our
   `blocks.json` (block text, groups, weights, enums, field editors); turns `_locales` into
   our translations; translates TypeScript to Python with an API map, for example
   `pins.i2cWriteBuffer` → `i2c.write`, `pins.pulseIn` → `machine.time_pulse_us`,
   `control.waitMicros` → `time.sleep_us`, `basic.pause` → `sleep`. Anything it cannot
   translate is flagged for a person.
2. **`mpy-cross` in the browser.** MicroPython's compiler turns Python into `.mpy`.
   Pybricks publish it as WebAssembly (`@pybricks/mpy-cross-v5` for MicroPython 1.12–1.18,
   `-v6` for 1.19 and later, about 340 KB each); the micro:bit needs version 5, our ESP32
   firmwares (v1.24.1) version 6. We will build our own from the same scripts so the `.mpy`
   version matches each firmware exactly. **Done (2026-12-17):** `@spotpear/mpy-cross`
   (`openblocks/packages/spotpear-mpy-cross`) builds 1.18 and 1.24.1 with Emscripten
   7.0.5; its output is byte-identical to the native `mpy-cross` in 31 cases, about
   115 KB gzip per version, loaded on first use.
   - *bytecode* `.mpy`: same speed as `.py`, but faster to load, less RAM (no compiling on
     the board) and smaller files; works on every chip;
   - *native* and *viper* `.mpy` (`-X emit=native`, `@micropython.viper`): machine code for
     the hot functions. `-march` covers `armv7em` (micro:bit V2), `rv32imc` (ESP32-C3) and
     `xtensawin` (ESP32-S3).
3. **Firmware.** micro:bit: our own build of MicroPython V2 with `.mpy` loading switched on:
   three settings and a 10-line file reader
   ([`tools/makecode-import/firmware/microbit-v2.1.2-mpy-load.patch`](tools/makecode-import/firmware/microbit-v2.1.2-mpy-load.patch)).
   Switching on the native emitter costs 15 KB of flash, leaving about 6 KB before the
   filesystem; if that space is needed, a smaller patch can let the loader accept native
   code without the emitter (it is only needed to *compile* native code on the board).
   ESP32 boards: our v1.24.1 firmware should already load `.mpy` files (to be tested).
4. **Uploader.** device-link writes `.mpy` files next to `main.py` (today it writes only
   `main.py` on the micro:bit).

### 5.3 C++ route: native `.mpy` linked to the real CODAL

For existing MakeCode C++, which cannot be translated to Python automatically.

1. **Compile against the real CODAL headers**, not a hand-written imitation, so mbed-style
   classes, `uBit` members and V1/V2 branches behave as in MakeCode (`MICROBIT_CODAL`
   defined, the V2 branch taken).
2. **A replacement `pxt.h`** that includes `MicroBit.h`, declares `extern MicroBit uBit;`
   and provides the **MakeCode helper layer**: `Buffer` ↔ `bytes`/`bytearray`,
   `String` ↔ `str`, MakeCode numbers ↔ `int`/`float`, `Action` (a callback) ↔ a Python
   function run through MicroPython's scheduler.
3. **Generated glue.** From each `//%` C++ function, a small MicroPython module wrapper
   (for example `pybit_ir.ir_code()` → `pybitInfrared::irCode()`). As in MakeCode, each
   `.cpp` file that `pxt.json` lists is its own translation unit: a bridge unit includes the
   file and the bridges of its own `//%` functions, so a file that opens with its header's
   include guard, or two files with `static` helpers of the same name, build as they do in
   MakeCode.
4. **Link with `mpy_ld`.** MicroPython's linker for native modules. Current MicroPython
   has `--externs` (bind to symbols at fixed firmware addresses) and `--libs` (link static
   libraries such as libm), but the 1.18 version that matches the micro:bit firmware has
   neither, so we add `--externs` with an 81-line patch
   ([`tools/makecode-import/cpp/mpy_ld-1.18-externs.patch`](tools/makecode-import/cpp/mpy_ld-1.18-externs.patch)).
   Calls into the firmware go through the module's GOT (compile with `-fpic -mlong-calls`;
   the linker refuses direct calls to firmware symbols). The addresses must keep bit 0 set
   for Thumb code, so they are read with `readelf` (`nm` clears it, and a call to an even
   address faults).
   The firmware is linked with `--gc-sections`, so only CODAL functions the firmware itself
   uses exist. The proof of concept tied a module to the exact firmware build it was linked
   against. **The SpotPear micro:bit firmware** (2026-12-17, section 6.3) keeps the functions
   extensions need and lists them in a fixed, append-only function table; a module calls the
   firmware through entries of that table, so it keeps working on later builds of the same
   ABI.
5. **Compilers.** In the browser, clang compiled to WebAssembly with the ARM back end, built
   by [`tools/makecode-import/clang-wasm/build.sh`](tools/makecode-import/clang-wasm/build.sh)
   (`@yowasp/clang` on npm only has the WebAssembly back end; section 6.3, 2026-12-17); the
   package `@spotpear/native-build` runs it and links the module. For the ESP32-S3 a second
   clang.wasm with only the Xtensa back end, from Espressif's LLVM (`build.sh ... xtensa`), builds
   plain C native modules (section 6.3, 2026-12-17), and for the ESP32-C3 a third with only the
   RISC-V back end (`build.sh ... riscv`, upstream LLVM). Their 64-bit division and software
   floating point come from LLVM's compiler-rt, compiled with the same clang.wasm into the header
   bundle, not from the ESP-IDF's libgcc (section 6.3, 2026-12-17).
   In CI and for the proof of concept, ARM GCC 10.3-2021.10, the compiler the micro:bit
   firmware itself is built with. Flags are those CMake used for CODAL in the firmware
   build. The firmware uses the `softfp` float ABI; MicroPython 1.18's `dynruntime.mk` says
   `-mfloat-abi=hard` for `armv7emsp`, which would not match, so the glue is built with
   `softfp` too.
6. **Events.** CODAL listeners and `InterruptIn` handlers queue Python callbacks; they run
   while the Python program sleeps or waits, as in MakeCode.

### 5.4 By board

| Board | Chip | Main route | C++ route |
|---|---|---|---|
| micro:bit V2 | nRF52833, Cortex-M4F | yes, with our firmware (`.mpy` loading on) | yes, with our firmware plus exported symbols |
| ESP32-C3 boards | RISC-V | yes (tested on v1.24.1, section 6.3); imported drivers per section 5.9 | yes, with our 1.29 firmware's CODAL-shaped runtime and function table (SpotPear ESP ABI 1, section 5.10) |
| ESP32-S3 boards, AI Dog | Xtensa | yes (`mpy-cross` supports `xtensawin`) | yes, as for the C3 (section 5.10), with the Xtensa clang.wasm (Espressif's LLVM) |
| Other ESP32 chips (ESP32, S2, C2, C5, C6, C61, H2, H21, P4, H4, S31) | Xtensa or RISC-V | as for the S3 and C3 | native C modules build and link for every chip (section 5.11); run in QEMU on the ESP32 only |
| micro:bit V1 | nRF51822 | no (`.mpy` loading off, almost no flash) | no |

### 5.5 Limits

- **Tiers 3 and 4 stay out:** too big, Bluetooth (micro:bit MicroPython is built without
  it), radio, hardware CODAL owns, deep sleep.
- **Memory:** loaded native code lives in the 64 KB Python heap; `new`/`malloc` (54% of
  extensions) uses CODAL's own heap, whose free size under MicroPython is not yet measured.
- **C++ subset:** no exceptions, RTTI or global constructors in a native module.
- **Serial:** 31% use the serial port, mostly Wi-Fi and IoT modules driven by AT commands
  after `serial.redirect` to pins. On MicroPython that port is the REPL our uploader uses;
  redirecting it cuts the connection until a reset, so device-link needs a
  reset-and-recover path.
- **Background tasks:** `control.inBackground` has no MicroPython equivalent on the
  micro:bit (no threads); the importer schedules such loops itself (section 5.8).
- **Firmware divergence:** the micro:bit runs our build of MicroPython, not the official
  one, so we follow official releases ourselves.

### 5.6 Trust and safety

- Every MakeCode extension is public source on GitHub. Catalogue packs are **built from
  source** by our CI (or the browser) and **reviewed**.
- Native code, viper code and even plain Python (`machine.mem32`) have full hardware
  access on these boards. A signature proves who made a pack and that it was not changed;
  it does not make the code safe.
- On the micro:bit, our firmware should lock its own flash with the nRF52833's flash
  access control (ACL) at every boot, so no code can overwrite the firmware. Holding a
  button at power-on should skip loading native modules.
- Closed-source vendor binaries are **not** part of this plan. If they are ever allowed,
  they should run sandboxed (WebAssembly) with the pins and buses their part declares; a
  vendor key registry (Ed25519 keys or Sigstore identities, listed in a registry file in
  our repo signed by an offline SpotPear root key) would then only say who made them.

### 5.7 Options considered and set aside

| Option | Why not (now) |
|---|---|
| Run MakeCode's output as it is | It is built for MakeCode's runtime and replaces the whole firmware; it cannot run alongside MicroPython |
| Build each pack's C++ into the firmware | A new firmware for every pack; fine for one or two, not for a catalogue |
| A build server like Microsoft's | Something to host and pay for; the browser and CI can do it |
| WebAssembly for MakeCode C++ | MakeCode C++ calls CODAL objects, registers and interrupts, which a sandbox forbids; a CODAL look-alike would reach about 74 of the 132 and need a second copy of the CODAL interface. Kept as an option for closed vendor code (`wasm2mpy`, WAMR, Wasm3) |
| Compile C++ to WebAssembly and interpret it on the board | Same reason, plus WebAssembly's 64 KB memory pages do not fit the micro:bit's 64 KB heap until "custom page sizes" is supported |

### 5.8 Events, background work, translations and dependencies

How the importer (`@spotpear/makecode-import`) handles what an extension does outside its plain
functions:

- **Event functions become hats.** A top-level function with a block whose last parameter is a
  handler (`pybit.irCallBack(handler)`, "on IR receiving") becomes a hat block in Events, of the
  `poll` kind: its condition is `mc_x.when_<function>(args)`, which the generated program checks in
  its loop. The first call registers a handler with the driver's function that only notes the
  event; later calls answer True once per noted event, so the hat's script runs from the
  program's loop, never inside an interrupt or a background task. The hat's arguments must be
  menus (or have a default); otherwise the function stays an event without a hat and the report
  says why.
- **Background work runs as generators.** micro:bit MicroPython has no threads. The closures given
  to `control.inBackground`, `basic.forever`, `loops.everyInterval` and the like are translated as
  generators: `basic.pause(ms)` in them becomes `yield ms`, and a loop that does not always pause
  yields at the top of each turn. `_background(fn)` adds the generator to a task list and
  `microbit.run_every(_step, ms=10)` (MicroPython 2.1 and later) steps the tasks that are due.
  Without `run_every`, the hats' conditions step them (`_poll()`), so the tasks run while the
  program loops. A task that blocks without pausing holds up the rest; that is the trade for no
  threads.
- **MakeCode's events are emulated.** `control.onEvent`/`control.raiseEvent` go through a handler
  table in the driver. Pin, button, gesture, serial and radio events are watched by small
  polling tasks (`_watch_pin` reads the pin every 10 ms, so pulses shorter than that are
  missed); `micropython.schedule` from an interrupt is not used, since micro:bit MicroPython
  has no pin interrupts.
- **Translations.** The `_locales/<language>/*-strings.json` files become
  `translations/<language>.json` files of the pack, keyed by the English text (`{texts}`, the same
  shape as the app's language packs) and named in `pack.json`'s `translations`. The editor says a
  pack's texts with the pack's own translation first, then the app's.
- **Dependencies.** `core`, `base` and `microphone` are part of the micro:bit API; `radio` maps
  to micro:bit MicroPython's `radio` and `neopixel` to MicroPython's `neopixel` module. Other
  GitHub dependencies are fetched and imported as draft packs of their own (two levels deep,
  five packs at most), before the pack that needs them; its driver calls theirs
  (`import mc_clock`), and the upload sends every driver a driver imports. The report lists what
  became of each, and the number of GitHub requests.
- **Board settings.** An extension's `pxt.json` `yotta.config` sets CODAL's build options; the
  micro:bit's Bluetooth security (`microbit-dal.bluetooth.open`, `whitelist`, `security_level`)
  becomes the pack's request for the board setting `ble-security` (`targets.bbc-microbit.settings`),
  matched against MakeCode's names in the board manifest's options. A combination that is none of
  MakeCode's three choices is a note in the report. In the editor the person's choice in Board
  settings wins; two extensions that ask for different options get the strictest, and the dialog
  names both (`@spotpear/boards` README, "Settings"). It needs the `spotpear-ble` test firmware.

### 5.9 Targets: the micro:bit and the SpotPear ESP32 boards

One import makes one pack with two drivers. `pack.boards` names the micro:bit and the three SpotPear
ESP32 boards (C3 MiniTV, S3 AMOLED, S3 LCD BOX). `pack.targets` gives each ESP32 board a driver of
its own and lists the blocks that do not work there:

```json
"driver": "mc_pybit.py",
"targets": {
  "spotpear-c3-minitv-144": {
    "driver": "esp32/mc_pybit.py",
    "unavailable": {"sonar": "uses the micro:bit's pin P13 directly (wired for micro:bit hardware); ..."}
  }
}
```

`validatePack` checks that every target is one of the pack's boards. A target driver must have
the same module name as `driver`, because the blocks import that module.

- **Upload and capabilities.** The editor uploads the target's driver as `/lib/<module>.py` on
  that board. The native modules (C++) go with the micro:bit driver, and with an ESP32 board's
  driver when they were built for that board (section 5.10). The blocks a target
  lists show ✗ on that board, with "Not on this board: <why>". The import report has a section
  on the ESP32 boards that lists these blocks.
- **Pins.** A pin menu of an imported block (`DigitalPin`, `AnalogPin`, `AnalogInPin`) is a
  `pins` source menu (`pins:pwm`, `pins:adc`). The editor fills it from the selected board's
  manifest: P0 to P20 on the micro:bit, IO1/IO6/IO7/IO20/IO21 on the C3. The value is the pin's
  id. The driver's `_pin(n)` turns that id into the board's pin: `pinN` on the micro:bit,
  `spotpear.PIN_MAP` on an ESP32 board.
  - **Hats keep the micro:bit's pins.** A hat's menu is written into the block, so it cannot
    follow the board. Hats with a pin menu are therefore listed as unavailable on the ESP32
    boards.
- **The ESP32 driver** (`src/esp32.ts`) has the same body as the micro:bit driver, with
  stand-ins for the micro:bit names it uses:
  - **Pins:** a `_Pin` class over `machine.Pin`. `read_digital` is `value()`, `write_analog` is
    PWM duty 0..1023, `read_analog` is the ADC scaled to 0..1023, and `time_pulse_us` works on
    the pin.
  - **Buses:** `i2c`, `spi` and `uart` use #1 of `spotpear_engines`, on the board's default pins
    or the pins `init()` names. Until `uart.init()` names pins, `uart` is the USB console.
  - **Background work:** `run_every` becomes a `machine.Timer(-1)`.
  - **Screen, sound, buttons and radio:**
    - `display.scroll`/`show` write text and numbers on the screen.
    - `music.pitch`/`stop` play tones.
    - `button_a`/`button_b.was_pressed` count presses.
    - `radio` is the board's ESP-NOW radio, which talks to other SpotPear boards, not to a
      micro:bit.
- **What is left out on ESP32, and why:** anything that uses the following raises a clear error
  there, and the blocks that reach it (through other functions, or through a module variable
  set to `pinN`) are listed as unavailable:
  - the micro:bit's own pins by number (`pin13`), which are wired for micro:bit hardware;
  - the 5×5 LEDs (pictures, `set_pixel`);
  - the accelerometer, compass, microphone and touch logo;
  - a button's live state (`is_pressed`);
  - melodies and sound effects;
  - the extension's C++, unless its native modules were built for the board: it "needs this
    board's native module, built when the extension is imported while the board runs a SpotPear
    firmware with the ESP32 runtime for MakeCode C++ (SpotPear ESP ABI)" (section 5.10).
  
  The S3 AMOLED has no header pins (`PIN_MAP` is empty), and the S3 BOX has no I2C on its
  header, so pin and I2C blocks raise there when they run.
- **Numbers:** `scripts/regression.mjs` reports per target. Over the 572 surveyed extensions,
  377 drafts have blocks that work on the ESP32 boards (4,658 of 7,500 blocks), and 100 have
  nothing left out there. On the micro:bit, the numbers are 526 and 317. Blocks are left out
  mostly because of fixed micro:bit pins (1,542 blocks) or the extension's C++ (1,078).

### 5.10 MakeCode C++ on the ESP32 boards (SpotPear ESP ABI 1)

There is no CODAL on the ESP32 boards, so our MicroPython 1.29 firmware for them carries a
CODAL-shaped runtime: `board-firmware/cmodules/spotpear_codal`. An extension's C++ is compiled
against our headers, which have CODAL's and MakeCode's class and method names, and the module calls
the firmware through a function table, as on the micro:bit (section 6.3, "SpotPear micro:bit
firmware"). Modules are built per board, so the layouts need not match the real CODAL.

- **The runtime** (C and C++, built into the firmware):
  - `uBit` with `uBit.io.P0`..`P20`: `MicroBitPin` with `get/setDigitalValue`,
    `get/setAnalogValue`, `setAnalogPeriodUs`, `getPulseUs`, `setPull`, events and
    `setServoValue`.
  - `system_timer_current_time(_us)`, `fiber_sleep`, `sleep_us`, `uBit.sleep`.
  - `uBit.i2c` (`read`/`write`, `readRegister`/`writeRegister`, and the DAL's byte-level calls)
    over `spotpear_engines` I2C #1.
  - `uBit.serial` over the console, and newlib's `stdout`/`stderr` (`fputs`, `fprintf`...) to it.
  - SPI: MakeCode's `pins::spi*`, CODAL's `NRF52SPI` and mbed's `SPI` over `spotpear_engines`
    SPI #1 (software SPI: the display owns the hardware SPI). With no MISO pin the bus reads
    its MOSI pin back.
  - `uBit.log` (the data logger) in `/makecode-log-head.csv` and `/makecode-log.csv`, and
    `uBit.storage` (CODAL's key-value pairs, CODAL's limits) in `/makecode-storage.bin`.
  - `MessageBus`, `registerWithDal` and `create_fiber` (events run on MicroPython's scheduler);
    mbed's `InterruptIn`, `Ticker` and `Timeout`, and the DAL's `TimedInterruptIn`.
  - The pxt helpers of the micro:bit (section 6.3): `Action`, `String`, `Buffer`, numbers, and
    MakeCode's arrays (`RefCollection`, `Array_`).
  - The micro:bit's display, buttons, thermometer and touch (log entry of 2026-12-19, "the LED matrix on
    the ESP32 boards' screens"): CODAL's `AnimatedDisplay` and `Image` on a 5x5 LED matrix drawn on LVGL's
    top layer, above the program's drawing and never into it; CODAL's buttons on the board's buttons and
    touch screen, and `MicroBitButton` on pins; `uBit.thermometer` on the chip's sensor; `isTouched()` on the
    S3's touch pins. The matrix's size and colour and the BOX's and AMOLED's button B are board settings.
  - In the headers only: the nRF52 GPIO registers and `nrf_gpio_*` on the ESP32's GPIO
    registers, the nRF timers and clocks in microseconds, mbed's `NC`, `error()` and
    `AnalogIn`, CODAL's `BitmapFont`, the DAL's components, and `long double` (quad precision
    on RISC-V, double on Xtensa).
  - Pins: the micro:bit's `Pn` is the board pin `spotpear.PIN_MAP[n]`. A pin missing from the
    map raises "the micro:bit's pin Pn: not on this board". The GPIO is looked up once per pin
    and kept until a soft reset, so a change to `PIN_MAP` after that pin is first used takes
    effect only after a soft reset.
- **The table:** `cmodules/spotpear_codal/function-table.txt` has 255 entries in ABI 1:
  - the runtime's functions and objects;
  - the libc, libm and libstdc++ functions the surveyed extensions call (`strtok`, `sinf`,
    `operator new`...).

  The first 190 are those of the firmware released before the arrays, SPI, log, storage and
  stdio entries. The build says how many entries a module needs (`tableEntries`); the upload
  asks the board for `spotpear_abi.COUNT` and refuses, before sending anything, a module that
  needs more ("needs a newer firmware"). A module copied by hand to an older firmware raises
  `ImportError: module needs firmware entry N, this firmware has 190: update it`.

  It is append-only, like the micro:bit's. Adding entries keeps ABI 1. Removing or reordering
  entries means a new ABI.
- **Marking the firmware:** `os.uname().machine` ends in `(SpotPear ESP ABI 1)`, e.g.
  `Spotpear C3-1.44 MiniTV (version c65a092c3f) with ESP32C3 (SpotPear ESP ABI 1)`. The
  micro:bit's `/SpotPear ABI (\d+)/` does not match it. `import spotpear_abi` gives `ABI`,
  `COUNT` (the table's length) and `ARCH`.
- **The loader:** patch 0007 (`board-firmware/patches/mp-1.29`) adds two relocation ops to
  1.29's `persistentcode.c`:
  - op 125 states the ABI, and the loader raises `ImportError` when it is not the firmware's;
  - op 126 adds a table entry's address to a word of the text or rodata. An entry the firmware
    lacks raises `ImportError` asking to update the firmware.
- **The toolchain** (`@spotpear/native-build`, `buildNativeModule` with an ESP firmware
  description):
  - clang.wasm with the RISC-V back end for the C3 and Espressif's Xtensa back end for the S3
    boards, with `-fpic`;
  - one translation unit per `.cpp` file `pxt.json` lists (section 5.3), plus the glue;
  - `linkMpyV6` in table mode. Calls to the firmware go through the table: RISC-V through a
    stub per symbol, Xtensa through its literals. Globals are reached through the GOT.
    - The linkers (`linkMpyV6`, and `linkMpy` for the micro:bit) keep the first copy of each
      COMDAT group (inline functions, their `static` locals, templates) and drop the others,
      with an Xtensa `.literal.X` following its `.text.X`; every reference binds to the copy
      kept. A weak definition outside a group gives way to a strong one, or to the first weak
      one. Each unit's `.init_array` is kept, so every static constructor runs.
    - On RISC-V, `.data`, `.bss` and `.init_array` go into the text, so static variables and
      static constructors work.
    - On Xtensa, `.data` and `.init_array` go with the rodata, and `.bss` is a block of its
      own.
  - `scripts/make-esp.ts --table` makes the header bundle (`spotpear-esp32c3-abi1` and
    `spotpear-esp32s3-abi1`, 363 files, about 770 KB as `.tar.gz`) and the firmware
    description. For a release, board-firmware's `make headers-<BOARD>` runs it on the firmware's own
    tree (and fails when the description differs from the committed one); `make stage-<BOARD>` puts the
    bundle next to the board's images, where the editor fetches it, and the board's firmware release
    carries it.
- **In the editor:**
  - When an ESP32 board whose banner states a SpotPear ESP ABI is selected or was last seen, the
    import builds the extension's modules for that board, with its chip's clang.wasm. The
    modules go with the pack's driver for that board (`natives` entries with `board` and
    `arch`), and its blocks that reach them are no longer marked as not on that board. The
    driver imports a module by name, and a module that was not built for the board raises a
    clear error.
  - The upload refuses modules whose ABI the connected board does not state.
  - Otherwise the import report says why nothing was built: the board has an older firmware,
    or it has not been connected yet.
- **The glue's types:** besides those of the micro:bit (section 6.3), MakeCode's arrays
  (`RefCollection *` and `&`, taken from and given back as Python lists, on a firmware whose
  table has them), a `StringData *`
  parameter (CODAL's string, passed through a `ManagedString` made from the Python `str`), and
  an enum named with its scope (`SL25::DistanceMode`) as an `int`. A function with a `void *`
  parameter is an internal helper that MakeCode's TypeScript cannot call (the Obloq family's
  `forever_stubs`): it is left out, the build log says so, and coverage does not count it as
  missing. A function returning `StringData *` is left out and counted.
- **Not covered:**
  - Audio, the microphone, the power manager, the light level, motion and compass, and Jacdac. (`uBit.radio` is ESP-NOW, and CODAL's Bluetooth UART
    service, manager and `ble_running()` run on MicroPython's `bluetooth`: see the log entries on
    the shared compatibility layer in 6.3.)
  - CODAL's standard Bluetooth services (LED, temperature, buttons, IO pins, accelerometer,
    magnetometer, events) compile, and raise "... not on this board" when constructed. An
    extension's own `MicroBitBLEService` (nRF SoftDevice calls) does not compile. The central
    role, Eddystone and pairing mode.
  - Serial events (`uBit.serial.eventOn`, `eventAfter`) and `fiber_wait_for_event`.
  - The nRF SoftDevice (`nrf_soc.h`) and `FiberLock`.
  - ARM assembly, and the nRF52 peripherals other than GPIO, the timers and the clocks.
  - 1-wire timing is not measured: the extensions' delays run on the ESP32 clock, and
    `system_timer_wait_cycles` waits as long as CODAL's loop on the micro:bit V2.

  Section 6.3 has the numbers.

### 5.11 The ESP32 lineup

Every target of ESP-IDF 6.1 is a native-module target in
[`scripts/esp-targets.ts`](openblocks/packages/spotpear-native-build/scripts/esp-targets.ts)
(`ESP_CHIPS`, `espChip()`); `make-esp.ts --chip` and `make-builtins.ts --chip` take its name. The
"ESP32-P3" does not exist: no ESP-IDF release knows it; the P4 is the closest. The S31 is new in
ESP-IDF 6.1 and, despite its name, is RISC-V like the P4 (two cores, FPU, Espressif's PIE and
hardware-loop extensions). MicroPython 1.29 loads native modules on every generic board: only
`CONFIG_ESP_SYSTEM_PMP_IDRAM_SPLIT` turns `MICROPY_EMIT_RV32` off, and its `sdkconfig.base` sets it
to `n`.

| Chip | CPU | clang.wasm | Module flags | Float ABI | `.mpy` arch | Builtins | MicroPython 1.29 board | Tested (section 6.3) |
|---|---|---|---|---|---|---|---|---|
| ESP32 | Xtensa LX6 ×2, FPU | `xtensa` | `-mcpu=esp32` | soft (Xtensa passes floats in address registers) | `xtensawin` | `esp32` (same bytes as `xtensawin`) | `ESP32_GENERIC` | in QEMU: clang = GCC |
| ESP32-S2 | Xtensa LX7, no FPU | `xtensa` | `-mcpu=esp32s2` | soft | `xtensawin` | `esp32s2` (software float) | `ESP32_GENERIC_S2` | builds and links |
| ESP32-S3 | Xtensa LX7 ×2, FPU | `xtensa` | `-mcpu=esp32s3` | soft | `xtensawin` | `xtensawin` | `ESP32_GENERIC_S3` | S3 BOX |
| ESP32-C2, C3 | RV32IMC | `riscv` | `rv32imc` `ilp32` | soft | `rv32imc` | `rv32imc` | `ESP32_GENERIC_C2`, `_C3` | C3 MiniTV |
| ESP32-C5, C6, C61, H2 | RV32IMAC | `riscv` | `rv32imac` `ilp32` | soft | `rv32imc` | `rv32imc` | `_C5`, `_C6`, `_H2` (no C61 board) | builds and links |
| ESP32-H21 | RV32IMAC | `riscv` | `rv32imac` `ilp32` | soft | `rv32imc` | `rv32imc` | none (preview target) | builds and links |
| ESP32-P4 | RV32IMAFC, FPU | `riscv` | `rv32imafc` `ilp32f` | **single** | `rv32imc` | `rv32imafc` | `ESP32_GENERIC_P4` | builds and links |
| ESP32-H4 | RV32IMAFC, FPU | `riscv` | `rv32imafc` `ilp32f` | single | `rv32imc` | `rv32imafc` | none (preview target) | builds and links |
| ESP32-S31 | RV32IMAFC, FPU | `riscv` | `rv32imafc` `ilp32f` | single | `rv32imc` | `rv32imafc` | none (ESP-IDF 6.1 only) | builds and links |

All RISC-V flags add `_zicsr_zifencei`, `-mno-relax` and `-fpic`. Modules use the plain base ISA:
no B, Zc* or Espressif extensions, which upstream LLVM lacks and a module does not need (the
firmware's own `-march`, with those, is noted per family in `esp-targets.ts`). The A chips share
the `rv32imc` builtins, since a module uses no atomics.

**The float ABI of the P4 (and H4, S31):** the ESP-IDF builds these chips with `-mabi=ilp32f`, so
the firmware's `mp_obj_new_float` takes its argument in `fa0` (it starts `fmv.s fs0,fa0`) and
`mp_obj_get_float` returns it there; on the C3 they use `a0`. A module built `-mabi=ilp32`, as
MicroPython's own `dynruntime.mk` does for every `rv32imc` board, passes garbage floats to a P4
firmware and reads garbage back, with no error: the `.mpy` header has no float ABI. Our side:
- the P4, H4 and S31 build modules with `-march=rv32imafc -mabi=ilp32f` and their own builtins;
- `linkMpyV6` reads each object's ELF float ABI (`e_flags`) and refuses one that differs from
  the firmware's (`firmware.config.cflags`) or from the other objects'.

### 5.12 A new ESP32 board

1. Find its chip in `ESP_CHIPS` (`espChip('esp32xx')` throws for a name ESP-IDF does not know).
   For a chip that is not there yet, add it from ESP-IDF:
   - the `-march` of `components/soc/project_include.cmake` (6.x) or
     `tools/cmake/toolchain-<target>.cmake` (5.x), keeping only I, M, A, F and C;
   - `SOC_CPU_HAS_FPU` in `components/soc/<target>/include/soc/soc_caps.h`: with it, a RISC-V chip
     is `floatAbi: 'single'` (`ilp32f`); Xtensa stays `soft`;
   - `test/esp-targets.test.ts` checks that flags, float ABI and back end agree.
2. Check that its MicroPython loads native modules: `MICROPY_EMIT_XTENSAWIN` or `MICROPY_EMIT_RV32`
   on, so no `CONFIG_ESP_SYSTEM_PMP_IDRAM_SPLIT=y` in the board's `sdkconfig`. On the board,
   `sys.implementation._mpy >> 10 & 15` gives the `.mpy` arch (10 `xtensawin`, 11 `rv32imc`).
   From bit 16 a RISC-V firmware lists the extensions its own emitter uses (Zcmp on the P4); a
   module without architecture flags, like ours, loads whatever they are.
3. Build the builtins for a new float ABI or Xtensa core: `make-builtins.ts --chip esp32xx`.
   Chips with the same flags share one library.
4. Build the header bundle and firmware JSON from the board's MicroPython tree and ESP-IDF
   toolchain: `make-esp.ts --chip esp32xx --lib <its builtins>` (section 6.4).
5. Run the gated test for it (`NATIVE_BUILD_ESP_CHIPS`, section 6.4), then `features0`,
   `features1` and the ABI test on the board (or in Espressif's QEMU for the ESP32), against
   GCC's modules of the same sources: the answers must match, `float` included.
6. Add the board to the board catalogue with its firmware JSON, and to the table in section 5.11.

## 6. Proof of concept

### 6.1 Scope

On the real micro:bit V2 in the real Pybit:

| # | Test | Route | Shows |
|---|---|---|---|
| 1 | Pybit IR decoder in plain Python | main | baseline: is Python fast enough? |
| 2 | The same decoder as viper `.mpy` from `mpy-cross` | main | `.mpy` loading on our firmware; viper speed |
| 3 | Pybit `IR.cpp` as a native `.mpy` | C++ | CODAL headers, `pxt.h` replacement, glue, `mpy_ld --externs` |
| 4 | An mbed RemoteIR extension (`tinkertanker/pxt-ir-receiver`) | C++ | `InterruptIn`, callbacks into Python, C++ standard library, MakeCode helpers |
| 5 | An I2C sensor driver using the heap and floats | C++ | module size, free CODAL heap, float settings |
| 6 | Importer on `pxt_pybit` | main | `//%` → blocks, TypeScript → Python for the Pybit's blocks |

Nothing is flashed to the micro:bit without asking first. Reinstalling the official
firmware is one drag-and-drop of the official hex, and the firmware page in SpotPear
Blocks can do it too.

### 6.2 Environment

| Tool | Version | Where |
|---|---|---|
| ARM GCC | 10.3-2021.10 (what micro:bit MicroPython's CI uses today) | `~/.local/arm-gnu/` |
| CMake | 3.28.3 (what micro:bit MicroPython's CI uses today) | Python virtual environment, PoC work folder |
| micro:bit MicroPython | v2.1.2, with its `lib/codal` and `lib/micropython` (v1.18) submodules only | PoC work folder |
| `mpy-cross` | v1.18, built from that tree (`.mpy` version 5) | PoC work folder |
| pyelftools | latest, for `mpy_ld` | Python virtual environment |
| mpremote | 1.29.0, runs scripts on the board from RAM | Python virtual environment |
| TypeScript | 5.9.3, the importer's parser | `openblocks/node_modules` |

### 6.3 Log

All on 2026-12-16.

- **Survey** finished (section 4).
- **Toolchain** downloaded (`gcc-arm-none-eabi-10.3-2021.10-x86_64-linux.tar.bz2`, SHA-256
  `97dbb4f019ad1650b732faffcc881689cedc14e2b7ee863d390e0a41ef16c9a3`).
- **The micro:bit firmware is MicroPython 1.18, not 1.23** (`lib/micropython` is at
  v1.18, commit `da4b38e`): `.mpy` version 5, and its `mpy_ld` has no `--externs`.
  Sections 3 and 5 are corrected.
- **Baseline build:** the unchanged v2.1.2 sources build and run the same memory map
  (MicroPython from `0x1C000`, filesystem at `0x6D000`), but the image is not byte for byte
  the release: it is 96 bytes larger and its code is laid out differently. Expected, because
  the release was built in October 2023 with an older compiler (the CI of that tag used
  Ubuntu 20.04's packaged ARM GCC; GCC 10.3-2021.10 came later). Two smaller causes, both
  handled or noted in [`firmware/build.sh`](tools/makecode-import/firmware/build.sh): the
  build date (pinned with `SOURCE_DATE_EPOCH` to 2023-10-30), and two make rules that both
  write `mpversion.h`, so the banner says "MicroPython v2.1.2" or "v1.18" depending on
  which runs last. None of this matters for the PoC: a native module is linked against the
  ELF of the very firmware that is flashed.
- **Test 6, importer on `siyeenove/pxt_pybit`** ([`tools/makecode-import/import.mjs`](tools/makecode-import/import.mjs)):
  26 of 28 TypeScript functions translated with no changes by hand; 2 flagged (a closure
  for the IR event and `control.inBackground`). 26 blocks, 16 menus, 1 event block,
  Chinese (Simplified) texts from `_locales`. The C++ function `pybitInfrared::irCode`
  becomes a call to the native module `pybit_infrared.ir_code()`. The pack passes our
  `validatePack` and `validateBlocks` checks; `pybit.py` compiles to a 7029-byte `.mpy`.
- **Test 1, plain Python** ([`poc/ir_py.py`](tools/makecode-import/poc/ir_py.py)), on the
  official firmware, run from RAM (nothing flashed): the bit loop costs **40.7 µs per bit**
  against a budget of 560 µs, about 14 times headroom; `ir_code()` with no remote returns 0
  after 100 ms as `IR.cpp` does; 63,264 bytes of heap free. So for the Pybit, plain Python
  is very likely enough. Still to do: decode a real remote.
- **PoC firmware** (`mpyload`,
  [`firmware/microbit-v2.1.2-mpy-load.patch`](tools/makecode-import/firmware/microbit-v2.1.2-mpy-load.patch)):
  built with [`firmware/build.sh`](tools/makecode-import/firmware/build.sh). The image ends
  at `0x6B69C` instead of `0x67AAC` for the same build without the patch: 15,344 bytes more,
  nearly all of it the native emitter. The filesystem stays at `0x6D000`; the 64-byte layout
  table sits at the end of the last code page, so about 6 KB of flash is still free.
- **`mpy-cross` 1.18:** `ir_py.py` → 484-byte `.mpy`;
  [`poc/ir_viper.py`](tools/makecode-import/poc/ir_viper.py) (reads the GPIO input register
  and the DWT cycle counter directly) → 1845-byte `.mpy` for `armv7em` (see below).
- **Test 3 built: Pybit `IR.cpp` → `pybit_infrared.mpy`, 990 bytes** (932 bytes of code,
  12 of `.bss`), with
  [`cpp/build_module.py`](tools/makecode-import/cpp/build_module.py). Both `//%` functions
  exported (`ir_code`, `read_pulse_in`). `IR.cpp` compiled unchanged against the real CODAL
  headers with the replacement [`cpp/pxt.h`](tools/makecode-import/cpp/pxt.h). It calls
  three firmware symbols (`uBit`, `codal::system_timer_current_time_us`,
  `codal::NRF52Pin::getDigitalValue`), all found in the firmware ELF and bound through the
  module's GOT. Found on the way: `nm` clears the Thumb bit of function addresses, which
  would have faulted on the first call, so externs are read with `readelf`.

On the micro:bit V2 in the Pybit, with the PoC firmware (evening of 2026-12-16):

- **Flashing from Node.** `MICROBIT-mpyload.hex` written through the micro:bit's DAPLink with
  dapjs over node-hid (the same library our app uses over WebUSB) in 52.6 s. The board
  reports MicroPython 1.18, `.mpy` 6661 (version 5, arch 6), 64,272 bytes of heap free.
- **Arch: the micro:bit wants `armv7em`, not `armv7emsp`.** The MicroPython part of the
  firmware is compiled with `-mcpu=cortex-m4` and no FPU option, so it calls itself arch 6
  (`armv7em`) and refused the first viper module ("incompatible .mpy arch"). Fixed by
  compiling with `mpy-cross -march=armv7em` and adding an `armv7em` target to our `mpy_ld`
  patch (1.18's has none). The calling convention is the same as CODAL's `softfp`, so the
  C++ is still compiled with CODAL's flags.
- **`mpremote fs cp` truncated a file without an error.** The 7 KB `pybit.mpy` arrived as a
  1.5 KB fragment, and importing it hung the firmware until a hard reset (a serial break
  makes DAPLink reset the chip). Files are now copied with
  [`poc/mb_upload.py`](tools/makecode-import/poc/mb_upload.py), which writes small chunks
  and checks length and byte sum after each file. Our uploader must check what it wrote
  too, and a damaged `.mpy` must never be imported.
- **Test 2 passed: `.mpy` loading.** Bytecode `ir_py.mpy` imports (608 bytes of heap). The
  viper `ir_viper.mpy` imports (2,080 bytes) and returns 0 after 101 ms with no remote, as
  `IR.cpp` does, once it sets P9 up as a digital input itself: reading the GPIO register of a
  pin whose input buffer is disconnected gives 0. (In `IR.cpp`, CODAL's `getDigitalValue()`
  does this.) Its bit loop costs 15.9 µs, nearly all of it the call from one viper
  function to another through MicroPython's general call path.
- **The imported Pybit extension loads:** `pybit.mpy` imports in 108 ms and takes 11,840
  bytes of heap.
- **Test 3 passed: MakeCode C++ runs inside MicroPython.** `import pybit_infrared` works
  (1,264 bytes of heap). `ir_code()` returns 0 after 100 ms with no remote, and
  `read_pulse_in(1)` returns -1 after its 70 ms timeout, exactly as the C++ says, while
  calling the firmware's own CODAL (`uBit.io.P9`, the system timer).
- **Stable, but not yet tried with a remote.** [`poc/listen.py`](tools/makecode-import/poc/listen.py)
  ran the three decoders in turn for 4 minutes (about 800 calls each, C++ included): no
  crash, no hang, no false key. No remote key was pressed during the run, so decoding a real
  NEC frame is still to be shown.

On an ESP32 board, the Spotpear C3-1.44 MiniTV (ESP32-C3, RISC-V) with our firmware
(MicroPython 1.24.1, `.mpy` version 6, arch `rv32imc`), nothing flashed:

- **Main route works as it is.** A module compiled by our firmware tree's `mpy-cross`
  (`.mpy` 6.3) with `-march=rv32imc`, holding bytecode, `@native` and `@viper` versions of
  one loop, imports from the filesystem (512 bytes of heap). 20,000 iterations: bytecode
  61 ms, native 29 ms (2.1 times faster), viper 2.3 ms (27 times faster). So `.mpy` loading
  needs no firmware change on our ESP32 boards.
- **Native C modules work on the C3**, linked with MicroPython 1.29's `mpy_ld` (the
  1.24.1 one has no RISC-V target; RISC-V came in 1.25). The `.mpy` format (6.3) and the 165
  static qstrs are the same in 1.24.1 and 1.29, so only the linker is newer: the config
  header comes from the firmware's own `mpy_ld --preprocess`, the code is compiled against
  the firmware's `py/dynruntime.h` with the ESP-IDF's GCC (`-march=rv32imc -mabi=ilp32`), and
  libgcc is linked in. MicroPython's `features0` example (186 bytes): `factorial(10)`
  correct, 96 bytes of heap to import, 6.3 µs a call. `features1` (961 bytes): constants,
  strings, `add`, `fibonacci(20)` = 6765, a function that takes a buffer and one that makes a
  `bytearray`, all as on the unix port. `tools/makecode-import/esp/build_natmod.py` does
  these steps; its output is byte for byte the same as the modules tested on the board.
- **ESP32-S3 (`xtensawin`):** the same tool builds `features0` (156 bytes) and `features1`
  (733 bytes) with `xtensa-esp32s3-elf-gcc`; the 1.24.1 tools build them too. On the S3-1.28
  LCD BOX (2026-12-17) both load and give the same answers as on the C3 (`factorial(10)`,
  `fibonacci(20)` = 6765, `add`).
- **A compiler for Xtensa exists:** the ESP-IDF tools ship Espressif's own clang
  (`esp-clang` 19.1.2), which has an Xtensa back end. Upstream clang, and so `@yowasp/clang`,
  does not; a WebAssembly build of Espressif's clang would fill the gap in section 5.4.

The C++ route in the browser, micro:bit V2 only (the ESP32 boards have no CODAL), on
2026-12-17:

- **`@yowasp/clang` cannot make ARM code.** All its versions on npm (21.1.4 to
  22.0.0-git20695-13) list only `wasm32` and `wasm64` in `clang --print-targets`; its front
  end knows the ARM targets (it writes LLVM IR for `thumbv7em`), but there is no ARM code
  generator. Section 5.3 said otherwise and is corrected.
- **Our own clang.wasm:** YoWASP's LLVM fork (LLVM 22.1.0) built for WASI with
  `LLVM_TARGETS_TO_BUILD=ARM`, the `clang` program only, no LTO
  ([`clang-wasm/build.sh`](tools/makecode-import/clang-wasm/build.sh), about 40 minutes on
  12 cores). One fix to the fork was needed: its WASI `close()` returned a stale `errno`, so
  clang failed with "IO failure on output stream" after any header search that missed
  ([`clang-wasm/llvm-wasi-close.patch`](tools/makecode-import/clang-wasm/llvm-wasi-close.patch)).
  61.2 MB, 18.4 MB with gzip, 12.1 MB with brotli.
- **clang against GCC's firmware (open question 2), three differences found and handled:**
  1. *Enum size:* ARM GCC for `arm-none-eabi` makes enums as small as their values
     (`Tag_ABI_enum_size: small`); clang does not. Without `-fshort-enums`, `MicroBit` is 4960
     bytes instead of 4912 and `uBit.io.P9` sits at offset 1104 instead of 1096, so the module
     would read the wrong object. With it, 31 sizes and offsets of `MicroBit` and its members
     are the same as GCC's.
  2. *Integer types:* clang makes `int32_t`/`uint32_t` an `int`, GCC a `long`; same size, but
     C++ mangles them differently, so calls to CODAL functions taking `uint32_t` would not
     link. The fast types differ in size too. [`cpp/clang-compat.h`](tools/makecode-import/cpp/clang-compat.h),
     included first, sets GCC's predefined type macros; `uint32_t` then mangles as `m`
     (`unsigned long`), as with GCC. It also renames CODAL's declaration of `__sync_fetch_and_add_2`,
     which clang refuses to redeclare.
  3. *Long calls:* clang's `-mlong-calls` loads the callee's address from a literal pool
     (`R_ARM_ABS32` in the code), where GCC goes through the GOT, and reaches data through
     `R_ARM_GOT_PREL` rather than `R_ARM_GOT_BREL`. MicroPython 1.18's `mpy_ld` stops on
     both; our TypeScript port accepts them (the `.mpy` loader can relocate any word of the
     code, and firmware addresses are written as they are).
  Nothing more was needed: the ARM build attributes of clang's objects (CPU, FPU, `softfp`
  calling convention, 4-byte `wchar_t`, small enums) are the same as GCC's;
  `-fno-exceptions -fno-rtti` work as with GCC (clang still emits `.ARM.exidx`, which the
  linker leaves out); the `libgcc` helpers clang calls (`__aeabi_uldivmod`) come from the
  firmware's own exports.
- **`mpy_ld` in TypeScript** (`@spotpear/native-build`): on the GCC objects of test 3 it
  writes a `pybit_infrared.mpy` byte for byte the same as MicroPython's `mpy_ld.py` with our
  patch (990 bytes). The externs come from the ELF as JSON (2,940 symbols, 115 KB, 35 KB
  with gzip; the same addresses as `readelf` gives, Thumb bit kept), with the firmware's 165
  static qstrs and the compiler flags. The `//%` scan and glue are ported too: same
  `module.c` and config header as `build_module.py`.
- **Header bundle:** the headers reachable from every public CODAL header, `pxt.h`,
  `py/dynruntime.h` and the common C and C++ standard headers (newlib and libstdc++ of GCC
  10.3), plus clang's freestanding headers: 401 files, 5.3 MB, **836 KB** as `.tar.gz`. The
  biggest file is `nrf52833_bitfields.h` (1 MB).
- **Test 3 again, all in clang.wasm under Node, with the browser code** (the WASI file system
  is `@bjorn3/browser_wasi_shim`): `IR.cpp` → `pybit_infrared.mpy`, 1,077 bytes (1,000 of
  code, 12 of `.bss`; GCC's was 932 of code), bound to the same three firmware symbols. 0.68 s
  for the first build in a fresh process (compiling the WebAssembly and unpacking the headers
  included), 0.22 s for the next, 323 MB of memory. The only warning left is a real one in
  `IR.cpp` (`lasttime` used uninitialised in `readPulseIn(0)`).
- **On the micro:bit V2 in the Pybit** (uploaded as `pybit_ir_clang.mpy`, next to the GCC
  module, which stays): imports with 1,200 bytes of heap, exports `ir_code` and
  `read_pulse_in`; `ir_code()` returns 0 after 100 ms with no remote, 300 calls in a row
  take 30.0 s with no crash. A second module of our own (`pins.cpp`: `uBit.io.P9`, the
  system timer, a 64-bit division through `__aeabi_uldivmod`, a `.bss` counter) gives P9's
  level and the same milliseconds as `utime.ticks_ms()`.
- **A bug in `IR.cpp`, same with both compilers:** `readPulseIn(1)` returns -1 after 83 µs
  instead of waiting up to 70 ms, because it subtracts a 32-bit start time from the 64-bit
  `system_timer_current_time_us()`; after 71.6 minutes of uptime (2^32 µs) the difference is
  always huge. The board had been up 690 minutes.
- **Download for a browser:** clang.wasm 18.4 MB (gzip) or 12.1 MB (brotli), headers 0.84 MB,
  firmware JSON 35 KB, the package's code 10 KB: about **19.3 MB with gzip, 13 MB with
  brotli**, once, then cached. YoWASP's LTO build and `wasm-opt` could make clang.wasm
  smaller; not tried.
- **In the editor, end to end (a fake micro:bit V2 saying `SpotPear ABI 1`, no hardware):**
  "Add from URL" with the Pybit extension downloads clang.wasm.gz and the ABI 1 header bundle
  from the site (19.9 MB together), checks both against their SHA256, builds `IR.cpp` in a Web
  Worker into `pybit_infrared.mpy` (1,185 bytes, `ir_code` and `read_pulse_in`) and keeps it in
  the draft; an upload writes it next to `mc_pybit.py`. 1.9 s from the URL to the report on a
  local server; a second import uses the cached compiler. On the official firmware nothing is
  downloaded and the report says how to install ours.
- **Hosting the compiler:** clang.wasm is not in the repository. The manual workflow
  `toolchain-clang-wasm.yml` builds it, and publishes `clang.wasm.gz`, `SHA256SUMS` and
  `clang-wasm.json` as the release `toolchain-clang-wasm-<llvm>-<n>`;
  [`toolchain/clang-wasm.json`](toolchain/clang-wasm.json) pins it, and the site deploy
  ([`toolchain/site-toolchain.sh`](toolchain/site-toolchain.sh)) puts the checked file at
  `static/toolchain/clang/<tag>/`. The header bundle and the function table come with the
  firmware release (`fw-bbc-microbit-*`). The development server serves
  `~/.cache/spotpear/clang-wasm/` (run [`clang-wasm/package.sh`](tools/makecode-import/clang-wasm/package.sh)
  there first) and checks against the `SHA256SUMS` in that folder instead of the pin.
- **The clang.wasm tests in CI:** `ci.yml` runs
  [`toolchain/native-build-test-inputs.py`](toolchain/native-build-test-inputs.py) before the
  `@spotpear/native-build` tests. It downloads what
  [`toolchain/native-build-tests.json`](toolchain/native-build-tests.json) pins: the three compilers
  (from the `toolchain/clang-wasm*.json` pins), the micro:bit header bundle (from
  `fw-bbc-microbit-2.1.2_spotpear3`), the Pybit's `IR.cpp` (at a commit), and, from the release
  `toolchain-native-build-tests-1`, the inputs no other release carries: the two ESP32 natmod
  header bundles of section 6.4 and `esp-chips.tar.gz` (each chip's JSON and header bundle, for
  `NATIVE_BUILD_ESP_CHIPS`). It sets the `NATIVE_BUILD_*` variables, so `build.test.ts`,
  `natmod.test.ts` and `esp-targets.test.ts` run. A release that does not exist yet is a warning, and
  the tests that need it skip. Locally, `--local <folder>` takes files that are already there.

2026-12-17, **the SpotPear micro:bit firmware** (our own V2 firmware, so that extensions load
now and on later builds):

- **What it is:** micropython-microbit-v2 v2.1.2, the `.mpy` loading of the proof of concept,
  and a **function table** in flash: `spotpear_table` = magic `SPFT`, ABI (16 bits), count (16
  bits) and a pointer to `count` addresses. The entries are listed in
  [`firmware/function-table.txt`](tools/makecode-import/firmware/function-table.txt) (`@abi 1`,
  then one symbol per line, `name = symbol` for an alias); `function-table.py gen` writes the C
  table at build time, and listing a symbol keeps it in the image despite `--gc-sections`.
  `function-table.py check old new` fails unless the new list only appends (or raises the ABI).
- **Two new relocation ops** in native `.mpy` files (MicroPython 1.18 uses 0 to 6 and
  `7 + n` for `mp_fun_table[n]`, up to 87): **125** carries the module's ABI (an unsigned
  varint, no address) and comes first; **126** writes entry *n* of the table (offset, then the
  varint *n*). The loader hook (`MICROPY_PORT_NATIVE_RELOC`, in `persistentcode.c`) raises
  `ImportError: module is for SpotPear ABI 2, this firmware has ABI 1` or `ImportError:
  module needs firmware entry 301, this firmware has 245: update it`, and the board keeps
  working. Our TypeScript `mpy_ld` writes them: given the table (`firmware.table` in the
  description JSON), an undefined symbol in the table becomes an op 126, and one outside it is
  a link error naming the symbol (`undefined symbol: X: neither the module nor the firmware's
  function table (SpotPear ABI 1) defines it`). A module with static constructors is refused
  too: the `.mpy` loader never runs them.
- **The table's contents (ABI 1, 245 entries):** the undefined symbols of the surveyed
  extensions that compile with clang.wasm, minus what the firmware cannot or should not
  provide (BLE is off, the radio, the display classes, newlib's stdio, time, `strtod`,
  `rand` and double maths, which cost flash), plus `uBit` and MakeCode's `pxt::uBit` alias,
  plus `pxt::getPin`, `sleep_ms`, `sleep_us` and `current_time_ms` (MakeCode's own versions,
  [`spotpear/spotpear_pxt.cpp`](tools/makecode-import/firmware/spotpear/spotpear_pxt.cpp)). 230
  functions (Thumb bit set) and 13 objects; `atexit` is the firmware's `__wrap_atexit`.
- **The native emitter is left out** (`MICROPY_EMIT_NATIVE_COMPILE` 0, a new setting of the
  MicroPython patch): `@micropython.native` and `@micropython.viper` no longer compile on the
  board, which saves 11 KB; the native runtime stays, so native and viper `.mpy` files from
  `mpy-cross` load and run. This answers open question 6.
- **Identification:** `os.uname().machine` is `micro:bit with nRF52833 (SpotPear ABI 1)`
  (the banner says the same), so the editor's `micro:bit with nRF52833` prefix still matches;
  `import spotpear_abi` gives `ABI` 1 and `COUNT` 245.
- **Sizes:** code 362,100 bytes, against 353,996 for the official build and 369,340 for the
  proof of concept; it ends at `0x69a54`, 13,740 bytes below the filesystem (`0x6D000`), room
  for later entries. `build.sh` fails if the code reaches the filesystem. The filesystem is
  unchanged (one file of 20,096 bytes fills it, as on the official firmware), and so is the
  heap after boot (63,808 bytes free, measured the same way on both; the proof of concept had
  63,632). The `.hex` is 1,262,282 bytes; two builds from clean work dirs are identical.
- **Coverage (195 surveyed extensions, 192 with C or C++):** 127 compile completely with
  clang.wasm, MakeCode's real `pxt.h` and the ABI 1 header bundle; **49 need nothing outside
  the table**, and of those 36 expose every `//%` function now, 7 some and 6 none
  (`xinabox/pxt-SL25` has a static constructor). Of the 78 that compile but need more, 62
  need MakeCode's runtime (`pxt::` helpers: `Action` callbacks through `runAction` 34,
  `mkString` 15, `mkBuffer` 12, `registerWithDal` 9), 16 BLE, 6 newlib stdio (`sprintf` 5),
  5 CODAL display classes, 4 double maths and 3 the radio. Of the 65 that do not compile, 30
  use a runtime API newer or older than CODAL v0.2.43 (the firmware's; MakeCode builds against
  a newer CODAL), 18 need DAL-era headers and 13 mbed BLE.
- **Header bundle for ABI 1:** MakeCode's own `pxt.h`, `pxtbase.h` and the headers they
  include (from pxt-microbit and pxt-common-packages, at pinned commits) replace our `pxt.h`,
  with `-DMICROBIT_CODAL=1 -DMICROBIT_DAL_FIBER_USER_DATA=1`; every header of every CODAL
  include directory is in it. 699 headers, 10.5 MB, **1.57 MB** as `.tar.gz`
  (`spotpear-microbit-abi1.headers.tar.gz`, published with the firmware release, not in git).
  The firmware description for the compiler is
  `openblocks/packages/spotpear-native-build/firmware/spotpear-microbit-abi1.json` (15 KB:
  ABI, the 245 entry names in order, 165 qstrs, flags; no addresses).
- **On the micro:bit V2 in the Pybit** (flashed over CMSIS-DAP with pyOCD, since the DAPLink
  drive could not be mounted here; pyOCD's own nRF52833 algorithm cannot write the last words
  of page 0, so a mass erase and direct NVMC writes, verified): the Pybit's `IR.cpp` built
  by clang.wasm through the table (1,185 bytes) imports with 1,488 bytes of heap, `ir_code()`
  returns 0 in 100 ms with no remote and 300 calls in a row take 30.0 s; `pins.cpp` gives P9's
  level and the same milliseconds as `utime.ticks_ms()`; a module for ABI 2 and one needing
  entry 301 are refused as above, keep 512 bytes the first time and nothing after, and the
  board goes on loading the right ones; bytecode and viper `.mpy` files from
  `@spotpear/mpy-cross` and plain `.py` files work; the imported `pybit.py` driver uses 5,440
  bytes and `pybit.version()` says `V2`. The wheels were never driven.
- **Staged as an alternative:** the `.hex`, `firmware.json`, a README and the licences are in
  `boards/bbc-microbit/firmware/2.1.2_spotpear1/` (git ignores the folder, as for the official
  images; the release `fw-bbc-microbit-2.1.2_spotpear1` will carry them), and the manifest names
  it in `firmware.alternatives` (`id` `spotpear`, `abi` 1, `requires` `["v2"]`). The official
  firmware stays the default.

2026-12-17, **MakeCode's runtime helpers in the SpotPear firmware** (`2.1.2_spotpear2`, still ABI 1):

- **The helper layer:**
  [`spotpear/spotpear_pxt.cpp`](tools/makecode-import/firmware/spotpear/spotpear_pxt.cpp) is
  compiled against MakeCode's own `pxt.h` (pxt-microbit 1e04a22, pxt-common-packages f5af667,
  now downloaded and checked by `build.sh`), so its objects have the layouts extensions
  expect: `mkString`/`mkStringCore`, `mkBuffer`, `fromInt`/`fromDouble`/`toInt`/`toDouble` and
  the rest of the number helpers, `valType`, `registerWithDal` and `lastEvent`, `gcAllocate`,
  `registerGCPtr`, `getConfig` (gives the default), `numops::toString`,
  `pins::createBuffer`, `light::sendWS2812Buffer`, the three vtables, `sprintf`, and
  `pxt::bytecode`, whose entry 12 is the function `runAction0..3` (inline in `pxt.h`) call.
  [`spotpear/spotpear_pxtmp.c`](tools/makecode-import/firmware/spotpear/spotpear_pxtmp.c) is
  the MicroPython side; the two meet in
  [`spotpear_pxtrt.h`](tools/makecode-import/firmware/spotpear/spotpear_pxtrt.h).
- **Mapping:** a `String` is a `str` (a returned one a new `str`), a `Buffer` is `bytes` or a
  `bytearray` (copied in; a `bytearray` gets the module's changes back; a returned `Buffer` is a
  new `bytearray`), an `Action` is any callable (MicroPython objects pass through unchanged as
  MakeCode values), a `TNumber` an `int` or `float`, `TValue` any of these, `None` or a `bool`.
  An `Action` is called with as many arguments as the Python function takes (fewer are padded
  with `None`). Called from MicroPython's own fiber in thread mode it runs at once and returns
  its result; from another fiber or an interrupt (a CODAL event, a `create_fiber` loop) it is
  queued (8 deep; more are dropped) and run by `mp_sched_schedule`, never from interrupt
  context. A `registerWithDal` handler gets the event value. Up to 16 handlers; the callables
  are kept from the garbage collector until a soft reset, which also forgets the handlers. An
  exception in a handler is printed and the board goes on.
- **The table:** 32 entries appended (245 → 277), so ABI 1 stays: modules for `2.1.2_spotpear1`
  load unchanged, and one that uses a new entry is refused by `2.1.2_spotpear1` ("update it").
  `function-table.py check` passes against the old list.
- **The glue** (`@spotpear/native-build`): `//%` functions may take and return `String`,
  `Buffer`, `Action`, `TNumber`, `TValue`, `float`/`double`, enums of the extension (as `int`),
  and parameters with a default value (optional in Python); more than three arguments are
  fine. The bridge is defined inside the function's namespace, with positional parameter names
  (an extension's own name may hide the function or an enum). A second `//%` function with the
  same Python name (in another namespace) is left out with a warning.
- **Static constructors** are supported: before, 18 of the 127 extensions that compile were
  refused for them alone. The linker turns each object's `.init_array` into part of the text
  between `__init_array_start` and `__init_array_end`, and the generated `mpy_init` calls them
  before it registers the functions. **`.data` and static `.bss`:** clang reaches a static
  variable PC-relative, which the loader's separate `.bss` block cannot serve; when a module
  does that, its `.bss` is placed in the text (the loader allocates text in RAM), and `.data`
  sections are always linked like `.rodata`. Before, 18 extensions were refused for one or the
  other.
- **Coverage (192 surveyed extensions with C or C++, 127 compile with clang.wasm):** before,
  **34 linked** completely (32 exposing every `//%` function, 55 functions); now **88 link**
  (81 exposing every `//%` function, 417 functions; 7 leave out 1 or 2 functions of
  unsupported types). Of the 39 that compile but do not link: 16 BLE or the radio, 7 the
  power manager, data logger or display classes, 4 double maths (`exp2f`, `log`), 2
  `pins::digitalWritePin`/`spiFormat`, 1 `pxt::redirectSamples`, 3 vendor libraries not in
  the source, 3 no `//%` functions of supported types, 1 C only, and 2 bridge compile errors
  (`.cpp` files that cannot share one translation unit, `bsiever/microbit-pxt-blehid` among
  them). The median module is 1.5 KB
  (largest 17 KB).
- **Sizes:** code 366,088 bytes (+3,988 over `2.1.2_spotpear1`); it ends at `0x6aa00`, **9,728
  bytes** below the filesystem. Heap after boot 63,664 bytes (144 fewer; the helpers' state is
  allocated on first use). `.hex` 1,273,318 bytes; two builds from clean work dirs are
  identical (`c2464cef…`). The header bundle is unchanged (`3f940416…`) and reproducible:
  sorted entries, mode 0644, owner 0, mtime 0, gzip with mtime 0, no name and OS byte 3.
- **On the micro:bit V2 in the Pybit** (the wheels never driven; the only I2C traffic went to
  address 0x69, where nothing is connected): a test extension using every helper
  (`String`, `Buffer` and `bytearray` write-back, `Action` called directly, from a
  `create_fiber` fiber and from 51 CODAL events in a row, a bound method as handler, an
  exception in a handler, `TNumber` 1e10, a default argument, an enum, `sprintf`, a static
  constructor) gave the expected values and kept no handler over a soft reset.
  `DFRobot/pxt-ds18b20` (pins and µs timing, on P0 with no sensor) returns 0 in 22 ms;
  `bsiever/pxt-sen55` (I2C, `String`, `Action`, `float`, a static `String`) uses 8,336 bytes of
  heap, reports "Read Device Status Error" through `last_error()` and its error handler, and
  gives `nan` readings. The Pybit's `IR.cpp` module built for `2.1.2_spotpear1` (unchanged
  file) and a fresh build both give `ir_code()` 0; `pybit.py` still imports (4,464 bytes) and
  `pybit.version()` says `V2`.
- **Release tooling:** `board-firmware/tools/release.py --alternative spotpear` publishes an
  alternative's release (its images, `firmware.json`, README, licences and the header bundle
  `firmware.json` names, each checked); tried with `--dry-run` and its tests only. The firmware
  is staged in `boards/bbc-microbit/firmware/2.1.2_spotpear2/`, which replaces the unpublished
  `2.1.2_spotpear1`.
- **The Python route is legacy:** `cpp/build_module.py` and the `mpy_ld` externs patch link to
  one firmware ELF's addresses and know nothing of the table; they stay as the proof of concept.
  Modules for the SpotPear firmware come from `@spotpear/native-build` only.

2026-12-17, **the importer's gaps** (section 5.8):

- **Over the 572 surveyed extensions** (`scripts/regression.mjs`): 526 valid drafts as before, 0
  crashes, 0 invalid; drafts with nothing left out 188 → **317**; items left out 5,495 → **2,726**
  (548 of them are MakeCode Arcade colour images); functions translated cleanly 8,464 → 9,418. Of
  359 event functions, **279 became hats**. All 546 drivers pass CPython's `compile()`.
- **In the editor (a fake micro:bit V2 saying `SpotPear ABI 1`):** the Pybit imports with 26
  blocks, nothing left out and its IR event as a hat; a program with that hat uploads `main.py`,
  `mc_pybit.py` and `pybit_infrared.mpy`. With the editor in Chinese (`zh-cn`) the pack's blocks
  and the hat use the extension's own translations ("当接收到红外信号"). In CPython, with stub
  `microbit` and IR modules, the hat runs once per IR code, with `run_every` and without it.

2026-12-17, **TypeScript-only extensions on the ESP32 boards** (section 5.9):

- **Over the 572 surveyed extensions:** before this change no draft attached to an ESP32 board.
  Now 377 of the 526 valid drafts have blocks that work there (4,658 of 7,500 blocks), and 100
  have nothing left out there (micro:bit: 317). All 546 ESP32 drivers pass CPython's
  `compile()`, and none uses a micro:bit name without a stand-in. Two translator bugs found on
  the way were fixed for both targets:
  - a call through a variable that holds a function used a snake_case name;
  - `Math.idiv(a - 1, 2)` lost its grouping.
- **On the boards** (`mpremote`, drivers in `/lib`): `bsiever/pxt-morse`, `pxt-simple-maths`,
  `pisupply/pxt-tinker-kit` and `makecode-extensions/ds1307` were tested on the C3 (MicroPython
  1.24.1) and the S3 LCD BOX (1.29.0). All four import and their functions return the expected
  values:
  - **Morse:** the background task runs on `machine.Timer`, and its hat answers True after the
    silence.
  - **Maths:** the numbers show on the screen.
  - **Tinker Kit:** the pins come from the menu ids (IO1/ADC on the C3, P14/P9 on the BOX), and
    pin 9 raises "this board's pins are [...]".
  - **DS1307:** the I2C scan gives `[]` and a read raises `ENODEV` on the C3. On the BOX, which
    has no I2C on its header, both raise "I2C #1 is not enabled".
- **In the editor** (a fake C3 on the dev server):
  - The Pybit imports with "23 of 26 blocks work" on the ESP32 boards and lists the three left
    out. On the C3, `sonar` shows ✗ "Not on this board: ... pin P13" while the motor blocks
    stay ✓.
  - The Tinker Kit's pin menu lists IO1, IO6, IO7, IO20 and IO21, and the block generates
    `mc_tinker_kit.led(4, 1)`.
  - The upload writes the ESP32 driver to `/lib/mc_tinker_kit.py`.

2026-12-17, **clang.wasm for the ESP32-S3 (Xtensa)**:

- **Upstream LLVM is not enough; Espressif's fork is** (upstream judged from its source at
  YoWASP's commit, not built). LLVM 22's Xtensa back end is experimental: it has the windowed ABI (`entry`, `call8`/`callx8`, `retw`), literal pools in
  `.literal` sections and always-long calls, but its clang knows no Xtensa CPU (only
  `generic`, so no `-mcpu=esp32s3` and no windowed ABI from the driver), has no Xtensa ABI
  lowering in clang (`clang/lib/CodeGen/Targets` has no Xtensa file, so structs would be passed
  as on a generic target), and the back end's argument code has no case for `float` once the
  FPU is on ("Cannot handle this ValVT"). Espressif's fork
  ([espressif/llvm-project](https://github.com/espressif/llvm-project)) has all of it, and its
  release `esp-22.1.4_20260825` is the same LLVM version as YoWASP's, so YoWASP's one WASI
  commit applies with `patch` (offsets only), plus our `close()` fix.
- **The build:** `build.sh WORK_DIR 6 xtensa`, only the Xtensa back end
  (`LLVM_EXPERIMENTAL_TARGETS_TO_BUILD=Xtensa`, default triple `xtensa-esp-unknown-elf`); the
  ARM build is unchanged. 24 minutes with 6 jobs (host tools included). **58.1 MB, 17.4 MB
  with gzip, 11.4 MB with brotli** (ARM: 61.2, 18.4, 12.1). `-mcpu=esp32s3` defines
  `__XTENSA_WINDOWED_ABI__` and the ESP32-S3's `__XCHAL_*` macros; every call goes through a
  literal and `callx8`, as GCC's `-mlongcalls` (clang accepts no such flag and needs none).
- **clang against the ESP-IDF's GCC:** `char` is unsigned in both and floats travel in
  integer registers in both; `int32_t` is `int` in clang and `long` in GCC (as on ARM: it
  matters only for C++ names, not for C modules), `wchar_t` is `int` against GCC's
  `unsigned short`. Enums are full ints in both.
- **`mpy_ld` needed four changes for clang's objects**
  ([`esp/mpy_ld-1.29-clang.patch`](tools/makecode-import/esp/mpy_ld-1.29-clang.patch), the
  same in our TypeScript linker): constant data with relocations stays in `.rodata`, as clang
  has no `-fpic` for Xtensa (GCC's `-fpic` puts it in `.data.rel.ro`, which the loader
  relocates); literals against a section carry their offset in the addend (GCC keeps it in the
  word); `l32r` holds `0xffff` in its offset field (GCC 0), which `mpy_ld` added to instead of
  setting; and `mpy_init` can be the first function of the text, which made `mpy_ld` leave out
  the entry jump. Unpatched, `mpy_ld` stops on an assertion; patched, it writes GCC's modules
  byte for byte as before.
- **`mpy_ld` for `.mpy` version 6 in TypeScript** (`linkMpyV6`, `xtensawin`, with static
  libraries such as libgcc): byte for byte what the patched `mpy_ld.py` 1.29 writes for clang's
  objects and what the unpatched one writes for GCC's. `buildCModule()` compiles C with the
  Xtensa clang.wasm against a header bundle of the firmware's `py/` headers, newlib's and
  clang's (`scripts/make-esp.ts`: 130 files, 171 KB as `.tar.gz`) and links it; under Node
  the first build takes 0.9 s, later ones 30 ms.
- **Sizes against GCC (`.mpy`):** `features0` 163 bytes (GCC 156), `features1` 767 (733), an
  ABI test of ours with 64-bit division from libgcc 2,168 (2,083): about 5% bigger.
- **On the S3-1.28 LCD BOX** (by then running a MicroPython 1.29 build; `.mpy` 6.3 and
  `mp_fun_table` are the same as in 1.24.1, so a module builds against either tree's headers;
  `make-esp.ts` notices 1.29's `py/mpconfig.h` and leaves the integer types out of the config
  header, as 1.29's `mpy_ld` does), clang.wasm modules built against 1.29's and 1.24.1's headers
  and GCC's against 1.29's all give the same answers: `features0` and `features1` as before
  (`factorial(10)`, `fibonacci(20)` = 6765, `add`, constants, buffers), and our ABI test:
  `float` across the firmware (`mp_obj_get_float`, `mp_obj_new_float`), signed 64-bit division
  through libgcc's `__divdi3`/`__moddi3`, a jump table, function pointers in constant data, 50
  windowed calls deep with 7 arguments, `mp_printf` with varargs, a `.bss` counter, a
  `ValueError` raised from C, and two functions taken from a static library. `fibonacci(20)`
  20 times: 1.46 ms with clang, 1.51 ms with GCC.

2026-12-17, **MakeCode C++ on the ESP32 boards** (SpotPear ESP ABI 1, section 5.10):

- **Coverage** (`scripts/coverage.ts`, 192 surveyed extensions with C or C++, clang.wasm, the
  same numbers for the C3 and the S3). Before, none: the ESP32 target always said "needs the
  ESP32 runtime".

  | | C3 and S3 |
  |---|---|
  | Compile | 96 |
  | Link | 84 |
  | Expose every `//%` function | 75 |
  | Functions | 466 |

  The micro:bit links 88. The median module is 4.7 KB on the C3 and 3.3 KB on the S3.

  Why the others do not build:
  - **Compile errors (96)**, mostly headers we do not have:
    - `app_error.h` 7, `MicroBitBLEManager.h` 6, `nrf.h` and `nrf_gpio.h` 4 each, other BLE
      headers about 10;
    - `TimedInterruptIn`, `StreamRecording`, `mlrunner`, `ZSingleWireSerial`, 2 each.

    Missing APIs: `NRF52SPI` 4, `BitmapFont` 3, `uBit.log`/`DataFormat` 3, `uBit.power` 2, DAL's
    I2C `start`/`stop` 2, `MiNodeComponent` 3.
  - **Link errors (7):**
    - MakeCode's `pins::spi*` and `pins::digitalWritePin` called from C++;
    - `long double` (`sinl`, `__multf3`);
    - MakeCode's arrays (`Array_`, `RefCollection`);
    - `ReceiverIR`;
    - newlib's stdio (`__getreent`, `fputs`, `vfprintf`).
  - **No functions (5).**
- **Sizes:**
  - **C3:** the application is 2,826,112 bytes, +46,128 over the 1.29 build without the runtime.
    That leaves 319,616 bytes free in the 3 MB factory partition. The runtime itself is 13.4 KB
    of code, 3.7 KB of constant data, 44 bytes of data and 1,860 bytes of `.bss`. The rest is
    what the table keeps from libc, libm and libstdc++.
  - **S3 LCD BOX:** 2,618,752 bytes (+35,712). The runtime is 10.9 KB of code and 2.3 KB of
    constant data. It uses 52 bytes of data and 1,860 bytes of `.bss`.
  - **Heap:** loading the four modules of the test below took 13,952 bytes of the C3's
    MicroPython heap (160,240 free before) and about 3 KB on the BOX.
- **Found on the boards and fixed in `linkMpyV6`:**
  - **Xtensa:** the GOT keyed a literal to a section symbol by the section's name alone, so two
    objects' `.rodata` shared one entry. The probe's pointer table was then read from the wrong
    object, and ds18b20 picked "pin P34". The GOT now keys by file and section.
  - **RISC-V:** an `R_RISCV_PCREL_LO12_S` store kept the immediate's bits instead of the rest
    of the instruction. sen55's static constructor died on an illegal instruction. The fix
    keeps `0x01fff07f`, as `mpy_ld.py` does.

  Both fixes have regression tests.
- **On the C3 MiniTV** (image `c65a092c3f`, `c3-shim8.bin`, sha256 `26a54071e370...cb39fa`,
  flashed to the factory app partition; left on the board):
  - The Pybit's `IR.cpp` with no receiver: `ir_code()` returns 0 after its 100 ms wait, and
    `read_pulse_in(1)` returns -1. P1 and P9 were mapped to IO1 for the test, with a pull-up.
  - An unmapped P0 raises "the micro:bit's pin P0: not on this board".
  - **DFRobot ds18b20** with no sensor: 40959. That is the extension's own arithmetic on
    `0xFFFF`, and the micro:bit gives the same.
  - **bsiever sen55** on the C3's default I2C (IO6/IO7), no sensor: `nan` and "Read Sensor:
    Device Status Error"; the product name is empty.
  - The plain-C `features1` natmod still loads.
  - After a hard reset the display draws, and IR and sen55 still answer. `spotpear_board.info()`
    is unchanged. `main.py` and `boot.py` are byte for byte as before.
- **On the S3 LCD BOX** (image `f78ac7c4e1` with the 190-entry table, `box-shim2.bin`, sha256
  `07a76f034d4d...609812`, flashed to the running ota_0 slot; the 19 files on the board are
  unchanged):
  - `spotpear_abi` reports 1, 190, `xtensawin`.
  - The same IR, P0 and ds18b20 results as on the C3.
  - sen55 after `spotpear_engines.enable_i2c(1, 3, 4)`: `nan`, "Device Status Error". The BOX
    has no default I2C: without that call, `uBit.i2c` raises "I2C #1 is not enabled".
  - A probe that uses the last entries of the table answers 351 and 4, as expected:
    `strspn`, `strcspn` and `strpbrk` give 351, and `strtok` counts 4 tokens.
  - `features1` loads. The display, the IR and the sound all work.
  - The modules took 4,016 bytes of heap, and 8.08 MB was free after the display was set up.
- **In the editor** (the dev server, headless Chromium, the Pybit from the importer's fixtures):
  - With the C3 selected and last seen with SpotPear ESP ABI 1, the import builds
    `pybit_infrared.mpy` in the browser in 1.4 s. It is 1,284 bytes, byte for byte the module
    tested on the C3. The report says "Built in your browser for this board (ESP32C3, SpotPear
    ESP ABI 1)". The draft's `natives` entry names the board and `rv32imc`.
  - On the BOX the module is 1,068 bytes, for ESP32S3 and `xtensawin`.
  - The IR blocks are ✓. `irCallBack`, `sonar` and `trackbitStateValue` stay ✗ because they
    use fixed micro:bit pins.
  - Uploading to a fake C3 that states the ABI writes `/lib/mc_pybit.py`,
    `/lib/pybit_infrared.mpy` and `main.py`.
  - A fake C3 on an older firmware gets "Not built: ... your board runs an older firmware" and
    no module, and the IR blocks that do not need C++ still upload.

2026-12-17, **clang.wasm for the ESP32-C3 (RISC-V), and compiler-rt instead of libgcc**:

- **Upstream LLVM, not Espressif's fork:** RISC-V is a full upstream target, and the C3
  (`rv32imc`, `ilp32`, soft float) needs nothing from Espressif's fork, whose RISC-V changes are
  for the ESP32-P4's vector extension. So `build.sh WORK_DIR 6 riscv` takes the ARM build's
  source (YoWASP's LLVM 22.1.0) with `LLVM_TARGETS_TO_BUILD=RISCV`, default triple
  `riscv32-unknown-elf`: 25 minutes with 6 jobs, **68.4 MB, 19.3 MB with gzip, 12.6 MB with
  brotli** (the RISC-V back end is larger than ARM's 61.2 MB). Pinned in
  [`toolchain/clang-wasm-riscv.json`](toolchain/clang-wasm-riscv.json), released by the
  toolchain workflow with `backend` `riscv`.
- **Flags:** those of MicroPython's natmod Makefiles for `rv32imc` without the A extension (the
  C3 has none): `-march=rv32imc_zicsr_zifencei -mabi=ilp32 -mno-relax -fpic`. Against the
  ESP-IDF's GCC: `char` unsigned and `wchar_t` `int` in both; `int32_t` is `int` in clang and
  `long` in GCC (C++ names only, as on ARM and Xtensa); clang's code model is `medlow`, GCC's
  `medany`, which `-fpic` makes moot (everything is PC-relative or through the GOT).
- **`mpy_ld.py` links clang's RISC-V objects unchanged**, and `linkMpyV6` now does `rv32imc`
  too (HI20/LO12 pairs, calls, branches, label differences in jump tables, the
  `memset`/`memmove` stubs that jump through `mp_fun_table`), byte for byte what `mpy_ld.py`
  1.29 writes for GCC's and clang's objects. Two things `mpy_ld.py` gets wrong and ours refuses:
  a `static` variable in `.bss` (GCC and clang reach it PC-relative, but the loader puts `.bss`
  apart from the text, so the module hangs: make it global), and `mpy_init` in another object
  than the first (its jump is made before the layout; `buildCModule()` puts the object that
  defines `mpy_init` first). `mpy_ld.py` also takes library members in its sets' order, which
  changes from run to run; ours sorts.
- **compiler-rt's builtins instead of libgcc, for both chips:** `scripts/make-builtins.ts`
  compiles 70 of LLVM's compiler-rt builtins (64-bit integer helpers, `float` and `double` in
  software, complex multiply and divide) with the chip's clang.wasm in 2 seconds, into an 86 KB
  static library that `make-esp.ts --lib` puts in the header bundle (`/lib`) and the firmware
  JSON lists; `buildCModule()` links it. The browser download so carries no GPL file
  (compiler-rt is Apache-2.0 with LLVM exceptions); the bundles are 205 KB (C3, 1.29), 208 KB
  (S3, 1.29) and 196 KB (S3, 1.24.1; 171 KB without the library). On RISC-V, libgcc was not even an option: its `__divdi3` and `__moddi3`
  reach `__clz_tab` with absolute `lui`/`addi` addresses, which a `.mpy` cannot relocate
  (`mpy_ld.py` stops on an assertion), so 64-bit division did not link with GCC either; with
  compiler-rt it does, for GCC's objects too.
- **Sizes against GCC (`.mpy`, MicroPython 1.29 headers):** `features0` 194 bytes (GCC 186),
  `features1` 1,048 (1,017), our relocation test 990 (922), our ABI test 3,726 (GCC with
  compiler-rt 3,714; it pulls in software `float` multiply and add), a module with two functions
  from a library of its own 215 (215). In Node each module builds in about 0.46 s.
- **On the C3-1.44 MiniTV** (MicroPython 1.29, image 4e19a2042b, uploaded only), the clang.wasm
  modules and GCC's give the same answers, and the same as on the S3 BOX: `features0` and
  `features1`; the ABI test (`float` across the firmware and in software, signed 64-bit
  division, a jump table, function pointers, 50 calls deep with 7 arguments, `mp_printf`, a
  `.bss` counter, a `ValueError` from C); the relocation test (a dense `switch`, tables of
  function and string pointers in `.data.rel.ro`, `memset`/`memcpy`/`memmove`, a global through
  the GOT); the library user. `fibonacci(20)` 20 times: 3.05 ms with clang, 3.32 ms with GCC. On
  the S3 BOX the Xtensa modules linked with compiler-rt instead of libgcc (the ABI test, 2,169
  bytes against 2,168) give the same answers as before.

2026-12-17, **the ESP32 lineup** (section 5.11):

- **Targets:** read from ESP-IDF 5.5.1 and 6.1.1 (`-march` per target, `SOC_CPU_HAS_FPU`): 11
  supported targets in 5.5 and 6.1, the S31 new in 6.1, the H21 and H4 in preview. No "ESP32-P3".
- **Firmware:** MicroPython 1.29's generic boards built with ESP-IDF 5.5.1 for all nine chips
  that have one, 34 to 57 s each with 6 jobs: ESP32 1,781,648 bytes, S2 1,528,880, S3 1,775,952,
  C2 1,593,440, C3 1,746,768, C5 1,947,856, C6 1,954,000, H2 1,529,120, P4 1,674,240. Their ELF
  `e_flags` give soft float on every RISC-V chip but the P4 (single float, `ilp32f`), and none
  splits IRAM and DRAM with the PMP, so all load native modules.
- **Builtins and bundles:** five compiler-rt libraries (the ESP32's, the S2's, the S3's
  `xtensawin`, `rv32imc` and `rv32imafc`; 86 to 89 KB, the ESP32's identical to the S3's) and a header bundle and
  firmware JSON for each of the 13 chips (`make-esp.ts --chip`, 1.29's tree, ESP-IDF GCC 14.2's
  newlib, 165 static qstrs, 205 to 208 KB).
- **Modules:** `features0`, `features1`, our ABI test and our relocation test, for each of the 13
  chips, with clang.wasm and with GCC 14.2 (natmod flags, the same TypeScript linker and
  builtins): all 104 build and link. Sizes in bytes, clang (GCC):

  | Chips | `features0` | `features1` | ABI test | relocation test |
  |---|---|---|---|---|
  | ESP32, S3 (the same bytes) | 163 (156) | 833 (781) | 2,169 (2,080) | 814 (785) |
  | S2 (software `float`) | 163 (156) | 833 (781) | 3,498 (3,413) | 814 (785) |
  | C2, C3, C5, C6, C61, H2, H21 (the same bytes) | 194 (186) | 1,048 (1,017) | 3,726 (3,714) | 990 (918) |
  | P4, H4, S31 (hardware `float`) | 194 (186) | 1,048 (1,017) | 2,410 (2,398) | 990 (918) |

  `test/esp-targets.test.ts` repeats a smaller version of this for every chip when given the
  bundles and both clang.wasm builds (section 6.4); it also checks each object's float ABI.
- **In Espressif's QEMU** (esp_develop_9.0.0, machines `esp32`, `esp32s3`, `esp32c3` only): the
  ESP32 boots MicroPython 1.29, and its clang.wasm and GCC modules give the same, expected
  answers (`factorial(10)`, `fibonacci(20)`, the ABI test's `float`, 64-bit
  division, deep calls and exception, the relocation test's tables). The generic S3 build hangs at
  start-up looking for PSRAM ("PSRAM chip is not connected", also with 8 MB given), and the C3
  stops after the second-stage bootloader; both run on our boards instead.
- **Two linker bugs found on the way, fixed with tests:** `linkMpyV6` gave the `.literal`
  sections of two Xtensa objects one GOT entry when they had the same name and offset, so the
  second object read the first's constants; and its RISC-V `LO12_S` patch cleared a store's opcode
  and registers instead of its immediate. MicroPython's `mpy_ld.py` has the second bug too
  (1.29 and master).
- **Not tested on hardware:** ESP32, S2, C2, C5, C6, C61, H2, H21, P4, H4, S31 (no board here, and
  no QEMU machine but the ESP32's). The H21, H4 and S31 have no MicroPython board yet.

2026-12-18, **one translation unit per `.cpp` file** (sections 5.3 and 5.10):

- **The build** compiles each `.cpp` file that `pxt.json` lists as its own unit, with the
  bridges of that file's `//%` functions, as MakeCode does. Before, one unit included every
  file, so a `.cpp` file that opens with its header's include guard (`NNUtils.cpp` in
  `ferenc-hechler/pxt-neural-network` and `telekom/pxt-ki-in-schulen`) lost its own
  definitions, and two files with `static` helpers of the same name did not compile.
- **The linkers** (`linkMpyV6` for the ESP32 boards, `linkMpy` for the micro:bit) now read
  the objects' section groups. They keep the first copy of each COMDAT group (inline functions
  and their `static` locals) and drop the others, with an Xtensa `.literal.X` following its
  `.text.X`; a weak definition outside a group gives way to a strong one, and every reference
  binds to the definition kept. Every unit's `.init_array` is kept. `test/per-file.test.ts`
  checks this on RISC-V, Xtensa and ARM objects (`test/fixtures/per-file/`): an inline function
  with a `static` counter in two units, two static constructors, a weak and a strong `hook()`,
  and a `.cpp` file behind its header's include guard.
- **The glue** takes a `StringData *` parameter and an enum named with its scope, and leaves out
  internal helpers with a `void *` parameter (section 5.10). The build log says why each
  function was left out, and coverage records it (`skippedWhy`).
- **Coverage** builds the C and C++ files `pxt.json` lists (every surveyed extension has one; a
  folder without it would be searched, minus `node_modules`, `pxt_modules` and hidden folders):

  | | C3 and S3 | micro:bit |
  |---|---|---|
  | Compile | 96 → 95 | 126 → 126 |
  | Link | 84 → **85** | 87 → **88** |
  | Expose every `//%` function | 75 → **84** | 79 → **85** |
  | Functions | 466 → **487** | 417 → **427** |

  ("Compile" counts the extensions that compile, link or not, and those without `//%`
  functions. "Before" is the code before this change, run on the same sources and headers; for
  the micro:bit it links 87, where the entry for its firmware above says 88.)
  - **Every function now** (C3 and S3): `pisupply/pxt-oled-ssd1306`, xuefengedu's `oled_CN`,
    `labplus-cn/pxt-blueBitKit` (`StringData *`); the Obloq family (`DFRobot/pxt-Obloq1`,
    `BikesFox/obloq-iot-beebotte`, `dfrobot/pxt-dfrobot_bosonkit`, `emakefun/pxt-mqtt`:
    `StringData *`, and `forever_stubs` is an internal helper); `xinabox/pxt-SL25` (scoped
    enum); `tinkertanker/udriver_pca9585` (was a compile error from a test file `pxt.json`
    does not list); `DFRobot/pxt-DFRobot_IR` (its unlisted `NecIR.cpp` no longer counts).
  - **Changed for the files `pxt.json` lists:** `vernzbarreto/TK-IRremoteSmartCar` now fails to
    compile (`ReceiverIR.h` is not listed: broken upstream); `SEE1020s/softcam` has no `//%`
    function in its listed file; `microbit-experiments/2026-pxt-microbit-ml-runner` lists C
    files only; `lancaster-university/cloud-variables` and `ubirch/pxt-ubirch` now fail to
    compile (a dependency's header, `nrf_soc.h`) instead of having no functions.
  - **Now counted as left out:** a `StringData *` return in `calliope-mini/pxt-calliope-modem`,
    a `MicroBitPin *` return in `kx47g` (micro:bit).
  - **micro:bit:** `JackDunnCodes/pxt-mesh` links (6 functions); `youngjjlab`, `adamish/pxt-billy`
    and `bsiever/microbit-pxt-blehid` compile and stop at the link (`log`, `AnimatedDisplay`,
    BLE). The neural-network extensions now compile `NNUtils.cpp` and stop at `typetest.cpp`
    (`sprintf` without `<stdio.h>`); they did not link before either. No extension that linked
    before fails now.
  - **The neural-network extensions on the ESP32 boards** compile and lack only `time` and
    MakeCode's arrays (`telekom/pxt-ki-in-schulen` also `tanhf`).
- **Sizes**, for the extensions that link with the same functions in both runs: −2.0% in all on
  the C3 (75), −2.1% on the S3, −3.5% on the micro:bit (81); the median change is 0. The
  largest increase is `xinabox/pxt-SG35`, +345 bytes (+5.2%) on the C3, because no function is
  inlined across files.
- **On the C3-1.44 MiniTV and the S3-1.28 LCD BOX** (release 3c7260c556, ESP ABI 1, not
  flashed; the module copied, imported and removed): the per-file test module gives
  `17 28 0 7 17`, the expected values (one shared `static` counter, both constructors run, the
  strong `hook()`, `relu` from the include-guarded file). A `StringData *` probe gives the
  length, characters and an echo of the `str`, and the C3's heap is the same after 500 calls
  with 200-character strings.

2026-12-18, **the runtime headers for old micro:bit extensions, and 39 more firmware entries**
(section 5.10):

- **In the headers:** the nRF52 GPIO registers, timers and clocks on the ESP32's; mbed's `NC`,
  `error()` and `AnalogIn`; CODAL's `BitmapFont`; the DAL's byte-level I2C, components,
  `setPeriod`/`getPeriod` and `rotateTo`; `long double` (quad precision on RISC-V, with `sinl`
  and friends in the builtins library).
- **In the firmware** (table 190 → 229 entries, ABI 1): MakeCode's arrays, SPI, the data logger
  and storage on files, newlib's stdio streams, `time`, `tanh(f)` and `TimedInterruptIn`. The
  editor refuses a module that needs more entries than the connected board's firmware has.
- **Coverage** (every `//%` function exposed): C3 and S3 84 → **120** (linked 85 → 123,
  functions 487 → 698); the micro:bit is unchanged at 85.
- **Fixed on the way:** `uBit.i2c.redirect` and `uBit.serial.redirect` gave `spotpear_engines`
  GPIOs instead of pin ids; `spotpear_engines.enable_spi` with no MISO failed on the boards
  with software SPI (`machine.SoftSPI` needs a MISO pin); the firmware's pin event types were
  one less than CODAL's, so `eventOn(MICROBIT_PIN_EVENT_ON_EDGE)` gave pulse events, and its
  `DEVICE_NO_DATA` was `DEVICE_SERIAL_IN_USE`; an `InterruptIn` left its pin's interrupt on.
- **On the C3-1.44 MiniTV and the S3-1.28 LCD BOX** (the app slot flashed, then restored and
  verified): on the release firmwares the redirect raised "pin 6: this board's header pins
  are ..." and a module needing entry 206 raised `ImportError`; on the new firmware the
  redirect, arrays, SPI without MISO, the log, storage, stdio and `TimedInterruptIn` (edges
  from the pin's internal pull, nothing driven) work. Not tested: 1-wire timing (no DS18B20)
  and SPI with a device attached.

2026-12-18, **one compatibility layer for the micro:bit and the ESP32 boards, and CODAL's radio API
on both** ([`board-firmware/compat/`](board-firmware/compat)):

- **The layout:** `compat/include/` is header-only code written against CODAL's API that both
  families compile (mbed's `DigitalInOut`, `AnalogIn`, `Stream` and `error()`, the DAL's pin, I2C
  and serial members, `MicroBitRadio`). `compat/backends/microbit/` and `compat/backends/esp32/`
  hold what needs each firmware: a `spotpear_compat_port.h` per family, and the radio. Both header
  bundles carry the folder (`make-headers.ts`/`make-firmware.ts` and `make-esp.ts` take
  `--compat`) ahead of CODAL's. On the micro:bit the DAL members are added to CODAL's own classes
  (`backends/microbit/codal-hooks.txt`: inline, non-virtual members only, so the layout stays
  CODAL's); the ESP32 shim's behaviour is unchanged.
- **The radio:** one `MicroBitRadio` declaration (CODAL v0.2.43's, MIT notice kept); its members
  are written once in `spotpear_compat_radio.h` over six firmware functions
  (`spcompat_radio_enable/disable/config/send/recv/rssi`). On the micro:bit they use MicroPython's
  `radio` (the same queue, CODAL's frame format, Bluetooth and the radio exclusive until reset,
  `MICROBIT_RADIO_EVT_DATAGRAM` raised per frame); on the ESP32 they use `spotpear.radio_*`
  (ESP-NOW: the same group, channel and queue as Python; band n is Wi-Fi channel (n - 5) / 5,
  power n is 2 + 2n dBm, 2..20, for the whole Wi-Fi radio).
- **Tables:** micro:bit 277 → 329 entries (the radio, the NRF52Pin and NRF52I2C vtables, libc and
  libm functions the extensions call); ESP32 229 → 236 (the radio and `PacketBuffer::EmptyPacket`).
  ABI 1 stays on both. The `spotpear-ble` micro:bit build has 4,488 bytes free below the
  filesystem (5,748 before; the radio is about 400 bytes of it); `spotpear` 8,212.
- **Coverage** (every `//%` function exposed): micro:bit 85 → **116** (compiled 126 → 149, linked
  88 → 119); C3 and S3 unchanged at 120.
- **On hardware:** micro:bit V2: `uBit.radio` from an extension sends and receives with Python's
  `radio`, refuses Bluetooth afterwards, and returns -1002 when Bluetooth came first. C3-1.44
  MiniTV and S3-1.28 LCD BOX (app slot flashed, then restored and verified): the hardware suite
  40/40 on each, and an extension's `uBit.radio` against the other board's `spotpear.radio_*`
  in both directions, with groups, events, RSSI and band 50 (channel 9). Not tested: two
  micro:bits, and MakeCode's own radio blocks against ours.

2026-12-18, **CODAL's Bluetooth API in the shared compatibility layer** (`MicroBitBLEManager`,
`BLEDevice`, `ble_running()`, `MicroBitUARTService`, the standard services):

- **The layout:** `compat/include/MicroBitUARTService.h` (CODAL v0.2.43's public API, MIT notice
  kept) and `spotpear_compat_ble.h` (its members, written once) over seven firmware functions per
  family (`spcompat_ble_start/status/uart_send/uart_read/uart_event/advertise/wait`). A
  `spotpear_compat_ble_port.h` per family gives what they need.
- **micro:bit** (CODAL's own Bluetooth in `spotpear-ble`): the functions use the UART service
  `spotpear_ble` starts (the one Python's `spotpear_ble.uart_*` use). `MicroBitBLEManager::init`,
  `advertise` and `stopAdvertising`, `MicroBitBLEService`'s constructor and the LED and temperature
  services' constructors are table entries to wrappers that start Bluetooth first, through the
  on-demand start: the stored security mode applies, and after the radio they raise "Bluetooth
  unavailable: the radio was turned on since reset". CODAL's `MicroBitBLEService`, `MicroBitBLEChar`
  and manager members, and `pm_peer_id_list`/`pm_peer_count`, are plain entries. The `spotpear`
  firmware raises "Bluetooth is not in this firmware". The accelerometer, button, magnetometer and
  IO pin services were left out: each would cost 778 to 1,152 bytes and only one surveyed extension
  (jquepi/pxt-bluetooth-unsecure) uses them; the four together (about 3,900 bytes) do not fit.
- **ESP32** (MicroPython's `bluetooth`, peripheral only): `modules-common/spotpear_gatt.py` is the
  board's one GATT server, shared by `ble_serial` (BOX and AMOLED) and the UART service (Nordic's
  UUIDs, 20-byte indications, the micro:bit's buffer sizes, CODAL's events). Security modes 1-3 as on
  the micro:bit (`spotpear_gatt.set_security`). `uBit.bleManager` and `uBit.ble` are appended to the
  `MicroBit` class, so ABI 1's layout stays. The standard services compile and raise "... not on this
  board"; `MicroBitBLEService` (an extension's own service, nRF SoftDevice calls) is not declared.
- **Tables:** micro:bit 329 → 375 entries; ESP32 236 → 243. ABI 1 on both. Flash: `spotpear-ble`
  4,488 → 2,048 bytes free below the filesystem (roughly: the API 448, CODAL members 294, wrappers
  78, LED service 536, temperature service 714, entries 184); `spotpear` 8,212 → 6,352 (the
  services' code is left out of it). C3-1.44 app 2,873,072 → 2,878,368 bytes, S3-1.28 LCD BOX 2,735,392 →
  2,740,704.
- **Coverage:** micro:bit 116 → **119** (linked 119 → 122): jp-rad/amq-pxt-accelmagiq-service,
  jp-rad/pxt-ubit-bladv and mdrosiadis/pxt-MicroLab-Stick. Of the 14 Bluetooth link errors at the
  start, 4 remain: blehid (`pm_register`), aspara (`pm_init`), linebeacon (its own SoftDevice
  start) and bluetooth-unsecure (the services left out). Still not compiling: the 9 using the V1
  mbed BLE API, virtualride (peer manager headers), magnetics and mbit-more-v2. C3 and S3 stay at
  120 with every function; jquepi/pxt-bluetooth-unsecure now builds there (linked 123 → 124).
- **On hardware:** micro:bit V2 with an extension (`MicroBitUARTService`, `uBit.bleManager`,
  `ble_running()`, the BLE and UART events, the temperature service) and a C3 central, in each
  security mode: open, Just Works (no bond: not let in; bonded in pairing mode: encrypted) and
  passkey (printed on serial, typed by the central: authenticated): writes, `readUntil`, `read`,
  `send`, and Python's `spotpear_ble.uart_*` on the same service; the radio and Bluetooth stay one
  until reset in both orders, from Python and from extensions. S3-1.28 LCD BOX on the new firmware
  as the peripheral, `ble_serial` from boot and the extension's UART in one table, a C3 central:
  the same in modes 1-3 (unpaired writes refused with ATT error 5; the passkey from
  `spotpear_gatt.passkey()`), `ble_serial`'s INFO read beside it. The hardware suite 40/40 on the
  C3 and BOX images. Not tested: the C3 as a Bluetooth peripheral with a central (only on its own),
  and MakeCode's own Bluetooth blocks against ours.

2026-12-19, **MakeCode's SPI and CODAL's display animation on the micro:bit** (the shared layer's
micro:bit side):

- **SPI:** `pins::allocSPI`, `spiPins`, `spiFrequency`, `spiFormat`, `spiWrite` and `spiTransfer`
  (pxt-microbit's, MIT notice kept) are firmware entries in `compat/backends/microbit/spotpear_spi.cpp`,
  and `CODAL_SPI` is `NRF52SPI`. As on the ESP32 boards, MakeCode's default pins are P15 (MOSI),
  P14 (MISO) and P13 (SCK), `spiPins` takes a pin id or a pin number, and `spiTransfer` with buffers
  of different lengths raises ValueError. They use **SPIM2, the peripheral `microbit.spi` uses**
  (SPIM0 and SPIM1 share their hardware with the I2C buses): MakeCode and Python each have their own
  `NRF52SPI`, and **whichever transfers last owns the peripheral**: before a transfer, a user that
  isn't the owner sets its own pins, frequency and mode again. `spi.init()` and `spiPins` replace only
  their own user's object. `microbit.spi` is otherwise unchanged (`microbithal.cpp`).
- **Display:** `AnimatedDisplay`'s `scrollAsync(ManagedString)`, `print` and `printAsync` of an
  image, `animate` and `animateAsync`, and `stopAnimation` are entries; their code was already in
  the firmware. CODAL and MicroPython drive the same LEDs, so **the animation started last keeps the
  display**: Python's `display.show` and `scroll` stop a CODAL animation as they stop Python's own
  (`display.clear` stops neither; `spotpear_display.cpp`), and a CODAL animation stops Python's
  background one at Python's next display tick (`drv_display.c`). Left out for flash (bytes of
  code, each plus a 4-byte entry): `scroll(ManagedString)` 72, `print(ManagedString)` 104,
  `printAsync(ManagedString)` 92, `printChar` 64, `printCharAsync` 60, `scroll(Image)` 80,
  `scrollAsync(Image)` 96. With `print(ManagedString)` adamish/pxt-billy would build, leaving about
  1,344 bytes free. CODAL's blocking `scroll` is among those left out, so it was not tried.
- **Tables:** micro:bit 375 → 387 entries, ABI 1; the ESP32 table is unchanged. Flash: `spotpear-ble`
  2,048 → 1,452 bytes free below the filesystem (SPI about 490 with its strings and entries,
  `microbit.spi`'s init 76 smaller; the display about 104); `spotpear` 6,352 → 5,760.
- **Coverage:** micro:bit 119 → **122** (linked 122 → 125): bobyuhit/LU-Bit and
  brightwearables/pxt-microbit-brightboard (SPI), jp-rad/pxt-s3link-udk (`stopAnimation`, `print`
  of an image). C3 and S3 unchanged (120). Still not linking: ElectronicCats/pxt-lora, written for
  boards whose pin names (`LOOKUP_PIN`, `A8`, `D15`) pxt-microbit does not define;
  microbit-apps/display-shield (`pxt::redirectSamples`); ferenc-hechler/pxt-neural-network (MakeCode
  arrays and `scroll(ManagedString)`).
- **On hardware:** micro:bit V2 in the Pybit, SPI on P0 (MOSI), P1 (MISO) and P2 (SCK) with nothing
  attached, so no data was checked: `spiWrite`, `allocSPI()->write`, `spiTransfer` (4, 64 and
  write-only) return; buffers of different lengths raise ValueError; `microbit.spi`'s
  write, read and write_readinto work before and after the extension's SPI, after a second
  `spi.init()`, and the extension's after Python re-initialised it. Display: the extension's
  `scrollAsync` takes over from Python's `display.scroll(..., wait=False)`, which does not come back;
  `stopAnimation` mid-scroll leaves the display clear; blocking `print` of an image waits its delay
  (499 ms for 500) and leaves it; blocking `animate` waits (404 ms for 2 frames of 200); `printAsync`
  returns at once and a scroll started while it waits answers -1006 (`DEVICE_BUSY`), as in CODAL;
  Python's `display.show` and `display.scroll(wait=False)` stop the extension's scroll and keep the
  display; Python's blocking scroll works after them. Not tested: data through the bus (needs a
  loopback wire or a device), and MakeCode's default SPI pins (the Pybit uses P13-P15).

2026-12-19, **CODAL's `AnimatedDisplay` as a shim over MicroPython's display code, with its string
members** (micro:bit):

- **The shim:** `compat/backends/microbit/spotpear_display.cpp` defines every `AnimatedDisplay`
  member (codal-core's MIT notice kept), so the linker no longer takes codal-core's
  `AnimatedDisplay.cpp.o` out of `libcodal-core.a`: **no CODAL patch**, and the class layout stays
  as CODAL declares it (ABI 1). CODAL's frame logic (print a character, print text, scroll an
  image, animate) is `spotpear_codal_display_frame()`. An async call hands MicroPython's display
  tick one static iterator (`spotpear_display_shim` in `microbit_image.c`), so CODAL's animations
  run where Python's do; text is drawn by Python's own scroller, so CODAL's scrolled text now has
  Python's proportional spacing. A blocking call waits for a running CODAL animation, stops
  Python's, and steps the same iterator in the caller's fiber, which also works before MicroPython
  starts. Nothing allocates. As in step 3, the animation started last keeps the display: a CODAL
  animation stops Python's at once, Python's `display.show`/`scroll` stop CODAL's, an async CODAL
  call while a CODAL animation runs returns `DEVICE_BUSY`, and `display.clear()` stops neither.
  `DISPLAY_EVT_ANIMATION_COMPLETE` is raised when a CODAL animation ends or is stopped.
- **CODAL's own callers:** `MicroBitBLEManager::pairingMode` and the management-mode animation
  (`spotpear-ble`; they run inside `uBit.init()`, before MicroPython: the blocking path),
  `MicroBitCompassCalibrator::calibrateUX` (Python's `compass.calibrate()`: `scrollAsync` and
  `printAsync` of an image) and `MicroBitLEDService` (`scrollAsync`). `microbit_panic` and
  `MicroBit.cpp` do not use `AnimatedDisplay`.
- **New entries:** `scroll`, `print` and `printAsync` of a string, `printChar`, `printCharAsync`,
  `scroll` and `scrollAsync` of an image. Table 387 → 394 entries, ABI 1; ESP32 unchanged.
- **Flash:** `spotpear-ble` 1,452 → **1,424** bytes free below the filesystem; `spotpear` 5,760 →
  5,716. Removed: CODAL's animation code 758 (`updateScrollText` 182, `updateAnimateImage` 140,
  `animationUpdate` 100, `updatePrintText` 80, `updateScrollImage` 78, `fiberWait` 40, the
  complete event 34, `waitForFreeDisplay` 22, `Image::shiftLeft` 82), the old members 372
  smaller and step 3's display hooks 68. Added: the frame logic and helpers 836 (frame 268, the five helpers
  528, `ready` 40), MicroPython's side 178 (iterator 60, `spotpear_display_step` 16, done 36, the
  changed functions 66), the seven new members 168 and their entries 28.
- **Coverage:** micro:bit 122 → **123** (linked 125 → 126): adamish/pxt-billy. C3 and S3
  unchanged (120). Measured and left out: `atof` over MicroPython's parser (about 70 bytes with its
  entry, single precision only; finneyj/energy-in-schools) would leave about 1,354 bytes free, below
  the 1,400 kept free; MakeCode's arrays (`Array_::mk` and its members, for
  ferenc-hechler/pxt-neural-network, telekom/pxt-ki-in-schulen, Company-of-Things/pxt-deploii)
  would cost about 700 bytes of code and 68 of entries before any bridge to Python lists.
- **On hardware** (micro:bit V2 in the Pybit, `spotpear-ble`): Python's `display.show`, `scroll`
  (blocking and not), `clear`, images, `shift_left` and lists; every extension member with strings
  and images, blocking and async: blocking calls take their time (`scroll("HI")` 526 ms,
  `print("AB")` 905 ms, image scroll 403 ms, `animate` 402 ms) and leave the display as CODAL does,
  `print` of an image with alpha pastes over what is shown (read back with `get_pixel`), delays
  below the minimum return `DEVICE_INVALID_PARAMETER`, an async scroll while `printAsync` holds the
  display returns -1006 (`DEVICE_BUSY`), and a blocking one waits (1,283 ms); `stopAnimation` leaves
  the display clear; takeover both ways. One bug was found and fixed on the board: an extension's
  blocking scroll started over Python's background scroll came back after 42 ms with a partial
  frame, because Python's deferred stop ended the new animation; `async_stop` now ends only the
  shim's own. MakeCode's SPI tests from step 3 pass again. Pairing mode entered from
  `spotpear_ble.pairing_mode()`: the board reset into it, serial stayed silent, and MicroPython came
  back by itself 258 s later (CODAL's timeout), with Bluetooth off and security at its default.
  `microbit.panic(42)` stopped the board until reset. Not checked here: the LEDs by eye (pairing
  pattern, panic face), the Bluetooth side of pairing mode (no adapter on this PC), the compass
  calibration screen and the LED service.

2026-12-19, **the LED matrix on the ESP32 boards' screens, with CODAL's buttons, thermometer and touch**
(C3, S3 LCD BOX, S3 AMOLED):

- **A new coverage column, "runs, not only links":** an extension whose linked module reaches one of the
  firmware's refusals (`Missing{"..."}.fail()`, `spcodal_unsupported("...")`) builds, but stops with "...
  not on this board" when that code runs. `coverage.ts` reads the refusal texts out of the header bundle
  (`src/refusals.ts`), looks for them in each linked module, and reports `runs`, `reachesRefusal` and a
  tally per refusal. Before this step, on the C3 and the S3 alike: 15 extensions reached a refusal, buttons
  on pins (`MicroBitButton`) 9, serial events 4, the micro:bit's buttons 1, the LED matrix 1, and each of the
  six Bluetooth services 1 (jquepi/pxt-bluetooth-unsecure).
- **The display** (`cmodules/spotpear_codal/spotpear_display.cpp`, `include/spotpear_image.h`): codal-core's
  `AnimatedDisplay` and `Image` ported (MIT notices kept), with the same members, return values and timing
  rules: blocking calls wait for a running animation and then for their own, async calls return at once
  (`DEVICE_BUSY` while an animation runs), `DISPLAY_EVT_ANIMATION_COMPLETE` when one ends, CODAL's 5x5 font,
  black-and-white and greyscale modes, brightness 0..255, rotation, `enable`/`disable`, `stopAnimation`,
  `screenShot`; `readLightLevel` refuses. Images are copied, so a module's image may go away. An LVGL timer
  in the 25 Hz loop that draws the screen steps the animations (nothing threaded); blocking waits run
  MicroPython's scheduler, so the screen keeps updating.
- **The matrix** (`modules-common/spotpear_microbit.py`): 25 square LEDs in a square grid, objects of their
  own on LVGL's top layer, above the canvas, the sprites and the shapes. It never writes the canvas or the
  sprites, LVGL redraws what is under it, and the program keeps drawing. Unlit LEDs are black on a dark grey
  grid (0x202020); lit LEDs are red (0xFF0000) or white, scaled by the level from an eighth up so that the
  dimmest still shows lit. Nothing shows before an extension's first display call; it stays until the
  program ends; `disable()` hides it, `enable()` shows it, `clear()` turns every LED off and leaves the grid.
  Touches pass through it. Sizes: C3 113 px centred or 51 px at the top right; BOX 160 or 72 px; AMOLED 315
  or 139 px; on the round screens every corner of the grid stays inside the circle (94-96% of the radius).
- **Buttons** (`spotpear_buttons.c`): codal-core's `Button` and `MultiButton` (sigma debounce, click, long
  click after 1 s, hold after 1.5 s, A+B with A and B switched to simple events when A+B is listened to),
  polled every 6 ms by an `esp_timer`. The C3's A and B are K1 and K2 (GPIO 8 and 10); on the BOX and the
  AMOLED A is the BOOT button and B the touch screen (or nothing, a setting), and the touch logo is the touch
  screen; the C3 has no logo. `MicroBitButton` on pins takes the pin, the pull and the polarity. `uBit`'s
  buttons keep their 4-byte layout (ABI 1): the old `Missing` texts now name them to the firmware.
- **Thermometer and touch:** `uBit.thermometer` reads the chip's sensor (`esp32.mcu_temperature()`), with
  CODAL's calibration offset; `isTouched()` reads the S3's touch pins (GPIO 1-14, `spotpear.pin_touched`);
  the C3 has no touch pins and keeps refusing. The first touch read of a program said "touched" on the BOX
  (a new channel answered 60074 before its first measurement, then 13920): the board now waits 20 ms the
  first time it reads a pin as a touch pad, for the blocks too.
- **Board settings** (the step-2 mechanism, `spotpear_settings.py` in NVS namespace `spotpear`): "LED
  matrix size" (large and centred, the default, or small in a corner), "LED colour" (red, the default, or
  white), and on the BOX and the AMOLED "Button B" (the touch screen, the default, or none: an extension
  that uses B then stops with a message). Texts in the seven languages. A setting takes effect at the
  program's next start.
- **Table:** 12 entries appended on the ESP32 (243 → 255, ABI 1): `spcodal_display_data`, `_changed`,
  `_text`, `_char`, `_image`, `_stop`, `_set`, `spcodal_button_add`, `spcodal_button_remove`,
  `spcodal_button`, `spcodal_temperature`, `spcodal_pin_touched`. The micro:bit's table and firmware are
  unchanged. `Image(const char *)` is `explicit`, as in CODAL: without it `scroll("text")` was ambiguous and
  two extensions stopped compiling (caught by the coverage comparison).
- **Cost:** C3 application 2,878,368 → **2,891,008** bytes (+12,640; 254,720 left in the 3 MB slot), static
  RAM +592 bytes; S3 LCD BOX 2,740,704 → **2,752,352** (+11,648), static RAM +592. Of that, about 6.6 KB for
  the display engine, 2.3 KB for the buttons, 2.3 KB of frozen Python (`spotpear_microbit` 1,948 bytes,
  `spotpear_settings` 351) and 48 bytes of table. The grid costs 26 LVGL objects while it shows.
- **Coverage** (C3 and S3 identical; micro:bit unchanged):

  | | micro:bit | C3 / S3 before | C3 / S3 after |
  |---|---|---|---|
  | linked | 126 | 124 | 124 |
  | builds fully (every function) | 123 | 120 | 120 |
  | **runs, not only links** | 123 | 106 | **116** |
  | reaches a refusal | 0 | 15 | 5 |
  | functions linked | 693 | 709 | 709 |

  Now running: 4tronix/bitcommander, jimd80/pxt-coderdojo-controller, DFRobot/pxt-Micro-Diorama,
  kitronikltd/pxt-kitronik-game-controller, kitronikltd/pxt-kitronik-zip-64, MKleinSB/pxt-kitronik-zip64-old,
  sparkfun/pxt-gamer-bit, DFRobot/pxt-gamePad, DFRobot/pxt-joystick and Falkon353/pxt-exampel. Still
  refusing: serial events (4) and the Bluetooth services (1).
- **On hardware** (C3 MiniTV and S3 LCD BOX, the new images in their app slots; a test extension built with
  `build-module.ts`): with the pen drawing and a sprite moving while the extension scrolled and printed, the
  canvas's sha256 was the same as without the matrix (C3 `b400bdc74961acb6`, BOX `3e10c9e07a15de3a`), before
  and after every display call; the top layer had nothing before the first call. The first async call
  builds the grid (C3 213-240 ms, BOX 16-73 ms); the next returns at once, with -1006 while a scroll runs.
  `print("AB", 200)` waited for the running scroll, then took its time; `scroll("Hi", 40)` 916 ms on the C3,
  804 ms on the BOX; `animate` 126-162 ms; five `ANIMATION_COMPLETE` events for five animations. LVGL
  snapshots of single LEDs: lit `f800` (red), unlit `0000`; brightness 64 gave 0x570000; `disable()` hid the
  grid and `enable()` showed it; `clear()` left no LED lit and the grid shown. With "corner" and "white"
  stored, the next program's grid was at (75, 2) 51 px on the C3 and (128, 40) 72 px on the BOX (94% of the
  radius), lit white. Idle buttons read not pressed (A, B, and the BOX's logo); thermometer C3 40, BOX 55;
  the BOX's P2 touch pin read not touched after the fix. Hardware suite 40/40 on each new image; both boards
  back on their release images afterwards.
- **Not checked by us:** the grid by eye, and presses (buttons, A+B, long click, the touch screen as B and as
  the logo); the logic is tested on the host (`codal-host.test.ts`, `display-esp.cpp`) and with fakes. The
  AMOLED was not attached: its image was not built or run.
- **Left refusing, with estimates:** serial events (the 4 Obloq/MQTT extensions listen from TypeScript with
  `control.onEvent(32, 1)`, which the importer turns into a Python-only handler list: they need a receive
  buffer with delimiter events in the firmware, about 1.5 KB and 2 entries, and a bridge from the firmware's
  events to Python handlers in the importer; about 2 days); Eddystone over NimBLE (about 1 day, 1 KB; no
  surveyed extension reaches it); the Bluetooth button, LED, temperature and IO pin services over
  `spotpear_gatt` (about 3 days, 4-6 KB); sound and the microphone (CODAL's synthesiser and mixer 1-2 weeks
  and 20-40 KB; the BOX's microphone level about 2 days); the power manager and deep sleep (about 1 day, 1.5
  KB; USB serial drops while asleep); Bluetooth pairing mode (2-3 days over NimBLE bonding);
  `fiber_wait_for_event` (half a day, about 200 bytes, as a wait that runs the scheduler, with a deadlock
  risk inside a handler); motion and compass (no sensor on the C3 or the BOX; the AMOLED's hardware was not
  checked: nothing in this repository names a motion sensor on it); `readLightLevel` (no light sensor);
  the nRF registers; the accelerometer and magnetometer services (no sensors).

2026-12-19, **the SpotPear micro:bit firmware `2.1.2_spotpear3`** (label `spotpear`, as `2.1.2_spotpear2`; ABI 1,
394 entries, 117 more than `2.1.2_spotpear2`):

- **Sizes, from clean work dirs:** the code ends at `0x6b8bc`, **5,956 bytes** below the filesystem (3,772 fewer
  than `2.1.2_spotpear2`'s 9,728). The step above gave 5,716; a clean work dir at the merged commit gives 5,956
  (a reused work dir keeps old objects in its library archives, so its figures drift). `.hex` 1,283,682 bytes (+10,364); two clean builds are
  identical (`a6fc097d…`). Heap after boot 63,952 bytes (`gc.collect()` then `gc.mem_free()`, after a reset).
- **The header bundle** now carries the compatibility layer (`make-headers.ts --compat board-firmware/compat`):
  723 headers, 1,586,577 bytes (`b0b3c9aa…`, reproducible). The firmware description made the same way from the
  clean ELF is byte-identical to the committed `firmware/spotpear-microbit-abi1.json`. CI's clang.wasm tests take
  the bundle from this release (`toolchain/native-build-tests.json`); with it, the Pybit's `IR.cpp` builds.
- **On the micro:bit V2 in the Pybit** (the wheels never driven, no pin of the Pybit's driven): the banner and
  `spotpear_abi` (ABI 1, `COUNT` 394); a C++ module built against the new bundle scrolled with CODAL's blocking
  `scroll` (0, 842 ms) and `scrollAsync` (0, then -1006 while it ran); `import pybit` took 4,192 bytes of
  58,448 free, `pybit.version()` `V2`; the board's own `pybit_infrared.mpy` (the Pybit's `IR.cpp`, built
  earlier) still loads and gives `ir_code()` 0; no Bluetooth (`spotpear_ble` is not in this firmware). The
  board's five files were put back and read back with the same sha256.

### 6.4 Files and how to run them

| File | What it is |
|---|---|
| [`tools/makecode-survey/`](tools/makecode-survey/) | the survey: `fetch.sh` (find and download), `analyse.py`, `classify.py` (tiers), `update_readme.py` (section 8); the weekly importer regression's corpus: `corpus.tsv` (the surveyed repositories, each pinned to a commit), `corpus.py` (`pin` from a `fetch.sh` run, `fetch` at the pinned commits) and `regression-baseline.json` (the counts `scripts/regression.mjs --baseline` must not fall below; `.github/workflows/makecode-regression.yml`) |
| [`docs/makecode/`](docs/makecode/) | survey results as JSON, CSV and Markdown |
| [`openblocks/packages/spotpear-makecode-import/`](openblocks/packages/spotpear-makecode-import/) | `@spotpear/makecode-import`, the importer for the browser and Node: `fetchExtension()` (GitHub URL → files), `importExtension()` (files → `pack.json`, `blocks.json`, Python driver, translations, report), `scripts/regression.mjs` (runs it over the survey's extensions). The editor's "Add from URL" takes a GitHub URL and adds the result as a draft |
| [`tools/makecode-import/import.mjs`](tools/makecode-import/import.mjs) | the importer from the command line (an extension folder → `pack.json`, `blocks.json`, Python, translations, `report.md`); needs `npm run build` in the package above |
| [`tools/makecode-import/firmware/build.sh`](tools/makecode-import/firmware/build.sh) | builds micro:bit MicroPython v2.1.2, unchanged (`official`), with `.mpy` loading (`mpyload`) or as the SpotPear micro:bit firmware (`spotpear`) |
| [`tools/makecode-import/firmware/function-table.txt`](tools/makecode-import/firmware/function-table.txt), [`function-table.py`](tools/makecode-import/firmware/function-table.py) | the SpotPear firmware's function table (append only) and its tool: `gen` (C table), `check old new` (append-only check), `append` |
| [`tools/makecode-import/firmware/spotpear/`](tools/makecode-import/firmware/spotpear/) | `spotpear_abi.h` (the relocation ops and the table's layout), `spotpear_abi.c` (the loader hook and the `spotpear_abi` module), `spotpear_pxt.cpp` (MakeCode's runtime helpers, compiled against MakeCode's `pxt.h`), `spotpear_pxtmp.c` (their MicroPython side: conversions, `Action` calls, the event queue), `spotpear_pxtrt.h` (between the two) |
| [`tools/makecode-import/firmware/micropython-1.18-spotpear.patch`](tools/makecode-import/firmware/micropython-1.18-spotpear.patch), [`microbit-v2.1.2-spotpear.patch`](tools/makecode-import/firmware/microbit-v2.1.2-spotpear.patch) | the loader hook and `MICROPY_EMIT_NATIVE_COMPILE` in MicroPython; the port's settings, the `uname` marker and the module |
| [`tools/makecode-import/firmware/microbit-v2.1.2-mpy-load.patch`](tools/makecode-import/firmware/microbit-v2.1.2-mpy-load.patch) | the firmware change: three settings and the `.mpy` file reader |
| [`tools/makecode-import/cpp/mpy_ld-1.18-externs.patch`](tools/makecode-import/cpp/mpy_ld-1.18-externs.patch) | legacy (proof of concept): adds `--externs` to MicroPython 1.18's `mpy_ld`; not for the SpotPear firmware |
| [`tools/makecode-import/cpp/pxt.h`](tools/makecode-import/cpp/pxt.h) | replacement `pxt.h` for extension C++ |
| [`tools/makecode-import/cpp/build_module.py`](tools/makecode-import/cpp/build_module.py) | legacy (proof of concept): extension C++ → native `.mpy` linked against one firmware ELF's addresses; not for the SpotPear firmware (use `@spotpear/native-build`) |
| [`tools/makecode-import/esp/build_natmod.py`](tools/makecode-import/esp/build_natmod.py) | C → native `.mpy` for our ESP32 firmwares (`rv32imc` for the C3, `xtensawin` for the S3), linked with MicroPython 1.29's `mpy_ld` |
| [`tools/makecode-import/poc/`](tools/makecode-import/poc/) | `ir_py.py` and `ir_viper.py` (tests 1 and 2), `device_test.py` (runs tests 2 and 3 on the board), `listen.py` (decodes remote keys with all three decoders), `mb_upload.py` (copies files to the micro:bit and checks them) |
| [`tools/makecode-import/cpp/clang-compat.h`](tools/makecode-import/cpp/clang-compat.h) | included first when clang compiles for the micro:bit: GCC's integer types, so names mangle as in the firmware |
| [`tools/makecode-import/clang-wasm/build.sh`](tools/makecode-import/clang-wasm/build.sh) | builds clang.wasm (WASI) with one back end: `arm` and `riscv` from YoWASP's LLVM fork, `xtensa` from Espressif's with YoWASP's WASI patch ([`llvm-wasi-yowasp.patch`](tools/makecode-import/clang-wasm/llvm-wasi-yowasp.patch)); all with [`llvm-wasi-close.patch`](tools/makecode-import/clang-wasm/llvm-wasi-close.patch). [`package.sh`](tools/makecode-import/clang-wasm/package.sh) writes the pin: [`toolchain/clang-wasm.json`](toolchain/clang-wasm.json) (ARM), [`toolchain/clang-wasm-xtensa.json`](toolchain/clang-wasm-xtensa.json) (Xtensa), [`toolchain/clang-wasm-riscv.json`](toolchain/clang-wasm-riscv.json) (RISC-V) |
| [`tools/makecode-import/esp/mpy_ld-1.29-clang.patch`](tools/makecode-import/esp/mpy_ld-1.29-clang.patch) | lets MicroPython 1.29's `mpy_ld.py` link clang's Xtensa objects (RISC-V needs no change) |
| [`openblocks/packages/spotpear-native-build/`](openblocks/packages/spotpear-native-build/) | `@spotpear/native-build`: `buildNativeModule()` (the `//%` glue, clang.wasm, `mpy_ld` in TypeScript) for the browser and Node; `scripts/make-firmware.ts` (firmware ELF → its function table (ABI and entry names) or, without `--table`, its externs, with qstrs and flags, as JSON in `firmware/`), `scripts/make-headers.ts` (the header bundle), `scripts/build-module.ts` (builds a module from the command line); for the ESP32-S3 and ESP32-C3, `buildCModule()` and `linkMpyV6()` (plain C, `.mpy` version 6, `xtensawin` and `rv32imc`), `scripts/make-builtins.ts` (compiler-rt's builtins with clang.wasm, instead of libgcc), `scripts/make-esp.ts` (header bundle with those builtins, and `firmware/spotpear-esp32{s3,c3}-mp*.json`) and `scripts/build-natmod.ts` |

```sh
WORK=~/makecode-poc                       # any folder outside the repo
export PATH=$HOME/.local/node/bin:$PATH

# Test 6: import an extension (its source downloaded to ext/ by the survey)
node tools/makecode-import/import.mjs ext/siyeenove_pxt_pybit $WORK/import-pybit

# Firmware with .mpy loading, and mpy-cross 1.18
tools/makecode-import/firmware/build.sh $WORK mpyload
MPYC=$WORK/mpmb/lib/micropython/mpy-cross/mpy-cross
# Note: built with today's GCC, this native 1.18 mpy-cross segfaults on any Python error
# (syntax errors too); its .mpy output is correct. Build it with
# CFLAGS_EXTRA=-DMICROPY_NLR_SETJMP=1, or use @spotpear/mpy-cross, which reports the error.
$MPYC -march=armv7em -o $WORK/ir_viper.mpy tools/makecode-import/poc/ir_viper.py   # not armv7emsp: see 6.3
$MPYC -o $WORK/ir_py.mpy tools/makecode-import/poc/ir_py.py
$MPYC -o $WORK/pybit.mpy $WORK/import-pybit/pybit.py

# Test 3: the Pybit's IR.cpp as a native module (legacy Python route, proof-of-concept firmware only)
$WORK/venv/bin/python tools/makecode-import/cpp/build_module.py \
    --src ext/siyeenove_pxt_pybit/IR.cpp --module pybit_infrared \
    --firmware $WORK/mpmb --elf $WORK/MICROBIT-mpyload.elf --out $WORK/cpp-pybit

# On the board (after flashing MICROBIT-mpyload.hex): copy the modules, checked, then run the tests
$WORK/venv/bin/python tools/makecode-import/poc/mb_upload.py /dev/ttyACM1 $WORK/ir_py.mpy \
    $WORK/ir_viper.mpy $WORK/pybit.mpy $WORK/cpp-pybit/pybit_infrared.mpy
$WORK/venv/bin/mpremote connect /dev/ttyACM1 run tools/makecode-import/poc/device_test.py

# The SpotPear micro:bit firmware, and its description for the compiler
tools/makecode-import/firmware/build.sh $WORK/sp spotpear               # $WORK/sp/MICROBIT-spotpear.hex
python3 tools/makecode-import/firmware/function-table.py check old-function-table.txt \
    tools/makecode-import/firmware/function-table.txt                # before changing the table

# Test 3 with clang.wasm, as the browser does it (in openblocks/packages/spotpear-native-build)
tools/makecode-import/clang-wasm/build.sh $WORK/clang-wasm 12      # out/clang.wasm, out/clang-resource-headers
EXT=$PWD/ext/siyeenove_pxt_pybit
cd openblocks/packages/spotpear-native-build
node --experimental-strip-types scripts/make-firmware.ts --name "SpotPear micro:bit firmware" \
    --elf $WORK/sp/MICROBIT-spotpear.elf --table ../../../tools/makecode-import/firmware/function-table.txt \
    --tree $WORK/sp/mpmb --out firmware/spotpear-microbit-abi1.json
# --pxt: a folder with MakeCode's pxt.h, pxtcore.h, platform.h (microsoft/pxt-microbit 1e04a22, libs/core)
# and pxtbase.h, configkeys.h (microsoft/pxt-common-packages f5af667, libs/base)
node --experimental-strip-types scripts/make-headers.ts --tree $WORK/sp/mpmb \
    --gcc ~/.local/arm-gnu/gcc-arm-none-eabi-10.3-2021.10 \
    --clang-headers $WORK/clang-wasm/out/clang-resource-headers --spotpear ../../../tools/makecode-import/cpp \
    --pxt $WORK/pxt-headers --out $WORK/spotpear-microbit-abi1.headers.tar.gz
node --experimental-strip-types scripts/build-module.ts --clang-wasm $WORK/clang-wasm/out/clang.wasm \
    --headers $WORK/spotpear-microbit-abi1.headers.tar.gz --firmware firmware/spotpear-microbit-abi1.json \
    --module pybit_infrared --out $WORK/clang-pybit $EXT/IR.cpp
NATIVE_BUILD_CLANG_WASM=$WORK/clang-wasm/out/clang.wasm NATIVE_BUILD_HEADERS=$WORK/spotpear-microbit-abi1.headers.tar.gz \
    NATIVE_BUILD_CPP=$EXT/IR.cpp npm test   # the clang test is skipped without these
cd -

# A native C module for the ESP32-S3 with the Xtensa clang.wasm, as the browser does it
tools/makecode-import/clang-wasm/build.sh $WORK/clang-wasm-xtensa 6 xtensa   # 24 minutes with 6 jobs
cd openblocks/packages/spotpear-native-build
X=$WORK/clang-wasm-xtensa
node --experimental-strip-types scripts/make-builtins.ts --arch xtensawin --clang-wasm $X/out/clang.wasm \
    --clang-headers $X/out/clang-resource-headers --src $X/llvm-src/compiler-rt/lib/builtins \
    --out $WORK/libclang_rt.builtins-xtensawin.a
node --experimental-strip-types scripts/make-esp.ts --arch xtensawin --tree ../../../.tools/lv_micropython \
    --gcc ~/.espressif/tools/xtensa-esp-elf/esp-13.2.0_20230928/xtensa-esp-elf \
    --clang-headers $X/out/clang-resource-headers --lib $WORK/libclang_rt.builtins-xtensawin.a \
    --name "SpotPear ESP32-S3 firmware (MicroPython 1.24.1)" \
    --headers $WORK/spotpear-esp32s3-mp1.24.headers.tar.gz --firmware firmware/spotpear-esp32s3-mp1.24.json
    # MicroPython 1.29: --tree ~/.cache/spotpear/micropython-v1.29.0 (py/ is enough), spotpear-esp32s3-mp1.29.*
node --experimental-strip-types scripts/build-natmod.ts --clang-wasm $X/out/clang.wasm \
    --headers $WORK/spotpear-esp32s3-mp1.24.headers.tar.gz --firmware firmware/spotpear-esp32s3-mp1.24.json \
    --module features1 --out $WORK/s3 ../../../.tools/lv_micropython/examples/natmod/features1/features1.c
NATIVE_BUILD_XTENSA_CLANG_WASM=$X/out/clang.wasm \
    NATIVE_BUILD_XTENSA_HEADERS=$WORK/spotpear-esp32s3-mp1.24.headers.tar.gz npm test   # skipped without these
cd -

# The same for the ESP32-C3 with the RISC-V clang.wasm
tools/makecode-import/clang-wasm/build.sh $WORK/clang-wasm-riscv 6 riscv
cd openblocks/packages/spotpear-native-build
R=$WORK/clang-wasm-riscv
node --experimental-strip-types scripts/make-builtins.ts --arch rv32imc --clang-wasm $R/out/clang.wasm \
    --clang-headers $R/out/clang-resource-headers --src $R/llvm-src/compiler-rt/lib/builtins \
    --out $WORK/libclang_rt.builtins-rv32imc.a
node --experimental-strip-types scripts/make-esp.ts --arch rv32imc --tree ~/.cache/spotpear/micropython-v1.29.0 \
    --gcc ~/.espressif/tools/riscv32-esp-elf/esp-13.2.0_20230928/riscv32-esp-elf \
    --clang-headers $R/out/clang-resource-headers --lib $WORK/libclang_rt.builtins-rv32imc.a \
    --name "SpotPear ESP32-C3 firmware (MicroPython 1.29)" \
    --headers $WORK/spotpear-esp32c3-mp1.29.headers.tar.gz --firmware firmware/spotpear-esp32c3-mp1.29.json
NATIVE_BUILD_RISCV_CLANG_WASM=$R/out/clang.wasm \
    NATIVE_BUILD_RISCV_HEADERS=$WORK/spotpear-esp32c3-mp1.29.headers.tar.gz npm test   # skipped without these
cd -

# Every ESP32 chip (section 5.11): builtins per float ABI or Xtensa core, then a bundle per chip
cd openblocks/packages/spotpear-native-build
X=$WORK/clang-wasm-xtensa R=$WORK/clang-wasm-riscv
b() { node --experimental-strip-types scripts/make-builtins.ts --chip $1 --clang-wasm $2/out/clang.wasm \
    --clang-headers $2/out/clang-resource-headers --src $2/llvm-src/compiler-rt/lib/builtins --out $WORK/libs/$3; }
b esp32 $X libclang_rt.builtins-esp32.a; b esp32s2 $X libclang_rt.builtins-esp32s2.a
b esp32s3 $X libclang_rt.builtins-xtensawin.a; b esp32c3 $R libclang_rt.builtins-rv32imc.a
b esp32p4 $R libclang_rt.builtins-rv32imafc.a                  # the names of esp-targets.ts
node --experimental-strip-types scripts/make-esp.ts --chip esp32p4 --tree ~/.cache/spotpear/micropython-v1.29.0 \
    --gcc ~/.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf \
    --clang-headers $R/out/clang-resource-headers --lib $WORK/libs/libclang_rt.builtins-rv32imafc.a \
    --name "MicroPython 1.29 generic esp32p4" --headers $WORK/chips/esp32p4.headers.tar.gz --firmware $WORK/chips/esp32p4.json
    # and so on for each chip: Xtensa chips take the xtensa-esp-elf GCC and the Xtensa clang.wasm's headers
NATIVE_BUILD_ESP_CHIPS=$WORK/chips NATIVE_BUILD_XTENSA_CLANG_WASM=$X/out/clang.wasm \
    NATIVE_BUILD_RISCV_CLANG_WASM=$R/out/clang.wasm npx vitest run test/esp-targets.test.ts   # skipped without these
cd -

# A native C module for the ESP32-C3 (needs the ESP-IDF tools, and pyelftools and ar in the venv)
$WORK/venv/bin/pip install pyelftools ar
make -C board-firmware pin                     # the firmware's MicroPython tree in .tools/lv_micropython
$WORK/venv/bin/python tools/makecode-import/esp/build_natmod.py --arch rv32imc \
    --src .tools/lv_micropython/examples/natmod/features1/features1.c --module features1 \
    --firmware .tools/lv_micropython --out $WORK/natmod-c3 --python $WORK/venv/bin/python

# MakeCode C++ for the ESP32 boards (SpotPear ESP ABI 1, section 5.10): the firmware (board-firmware,
# MicroPython 1.29) and, per chip, the header bundle and firmware description, then a module and the coverage
make -C board-firmware pxt-headers               # MakeCode's pxt.h and friends in .tools/pxt-headers
cd openblocks/packages/spotpear-native-build
node --experimental-strip-types scripts/make-esp.ts --arch rv32imc --tree ../../../.tools/micropython \
    --gcc ~/.espressif/tools/riscv32-esp-elf/esp-14.2.0_20241119/riscv32-esp-elf \
    --clang-headers $WORK/clang-wasm-riscv/out/clang-resource-headers \
    --lib $WORK/libclang_rt.builtins-rv32imc.a --name "SpotPear ESP32-C3 firmware (SpotPear ESP ABI 1)" \
    --table ../../../board-firmware/cmodules/spotpear_codal/function-table.txt \
    --codal ../../../board-firmware/cmodules/spotpear_codal --compat ../../../board-firmware/compat \
    --pxt ../../../.tools/pxt-headers --spotpear ../../../tools/makecode-import/cpp \
    --headers $WORK/spotpear-esp32c3-abi1.headers.tar.gz --firmware firmware/spotpear-esp32c3-abi1.json
    # the S3: --arch xtensawin, xtensa-esp-elf, clang-wasm-xtensa, esp32s3
node --experimental-strip-types scripts/build-module.ts --clang-wasm $WORK/clang-wasm-riscv/out/clang.wasm \
    --headers $WORK/spotpear-esp32c3-abi1.headers.tar.gz --firmware firmware/spotpear-esp32c3-abi1.json \
    --module pybit_infrared --out $WORK/c3-pybit ext/siyeenove_pxt_pybit/IR.cpp
node --experimental-strip-types scripts/coverage.ts --survey ../../../docs/makecode/makecode-native-extensions.json \
    --src ext --clang-wasm $WORK/clang-wasm-riscv/out/clang.wasm \
    --headers $WORK/spotpear-esp32c3-abi1.headers.tar.gz --firmware firmware/spotpear-esp32c3-abi1.json \
    --out $WORK/coverage-c3.json
cd -
# The development server builds for a C3 or S3 with these folders (clang.wasm.gz, the chip's header bundle and a
# SHA256SUMS listing both): SPOTPEAR_TOOLCHAIN_DIR_RISCV=... SPOTPEAR_TOOLCHAIN_DIR_XTENSA=... npm start
```

## 7. Decisions and open questions

Decided:

1. Import MakeCode extensions by translation, not by running MakeCode's output.
2. Main route: TypeScript → Python → `.mpy` with `mpy-cross` in the browser.
3. C++ route: native `.mpy` compiled against the real CODAL headers and linked to our
   firmware's exported symbols.
4. micro:bit V2 only; the V1 cannot load `.mpy` files.
5. Catalogue packs are built from source and reviewed; no closed binaries for now.
6. A native module is linked against the function table of the SpotPear micro:bit firmware,
   not against addresses: it records the table's ABI (relocation op 125) and the entries it
   uses (op 126), and runs on every build of that ABI with at least those entries. The table
   only grows; removing or reordering an entry makes a new ABI, which refuses older modules
   with an ImportError. (The proof of concept's externs, bound to one ELF, stay for tests.)
7. In the browser, extension C++ is compiled by our own clang.wasm (ARM back end) with
   `-fshort-enums` and GCC's integer types (`clang-compat.h`), and linked by the TypeScript
   port of `mpy_ld` in `@spotpear/native-build`; each firmware build ships its externs JSON and
   header bundle. Clang and GCC objects link and run alike on the micro:bit (section 6.3).
8. Our own micro:bit V2 firmware, the **SpotPear micro:bit firmware** (2026-12-17): v2.1.2 with
   `.mpy` loading, the function table and without the on-board native emitter. It is an
   alternative in the manifest (`firmware.alternatives`, id `spotpear`), installed on request;
   the official firmware stays the default. It says `(SpotPear ABI <n>)` in
   `os.uname().machine`. Its `.hex` and header bundle are published in its own
   `fw-bbc-microbit-<version>` release.
9. MakeCode's runtime helpers live in the SpotPear firmware, compiled against MakeCode's own
   `pxt.h`, and map MakeCode values onto MicroPython objects: `String` ↔ `str`, `Buffer` ↔
   `bytes`/`bytearray`, `Action` ↔ any callable, numbers ↔ `int`/`float`. Callbacks from other
   fibers and CODAL events run through `mp_sched_schedule`, never in interrupt context. The
   new entries are appended to the table, so ABI 1 stays (2026-12-17).
10. Static constructors are run by the module's `mpy_init` (the linker gathers `.init_array`
   into the text), and a module whose static variables clang reaches PC-relative gets its
   `.bss` in the text: together they let 25 more extensions link (2026-12-17).

Open:

1. How much of CODAL's heap is free under MicroPython, and is it enough for tier 2?
2. Answered (section 6.3, 2026-12-17): yes, with `-fshort-enums`, GCC's integer types and
   a linker that accepts clang's long calls. Where should clang.wasm be hosted and built (CI
   job, release asset), and should it be made smaller (LTO, `wasm-opt`)?
3. Our ESP32-C3 firmware loads bytecode, native and viper `.mpy` files and native C modules
   (section 6.3), and so does the S3 LCD BOX for native C modules (`xtensawin`).
4. How should device-link recover when a program redirects the serial port?
5. The micro:bit firmware is MicroPython 1.18 (`.mpy` version 5); our ESP32 firmwares are
   v1.24.1 (version 6). Do we keep two `mpy-cross` builds and our `mpy_ld` patch, or wait for
   a micro:bit MicroPython on a newer base?
6. Answered (2026-12-17): the SpotPear firmware leaves the native emitter out and keeps the
   native runtime; 13.7 KB of flash stayed free for later table entries (9.7 KB after the
   runtime helpers of `2.1.2_spotpear2`, 5.8 KB (5,956 bytes) in `2.1.2_spotpear3`).
7. Answered (2026-12-17): the SpotPear micro:bit firmware, ABI 1 (decision 8), with MakeCode's
   runtime helpers and static constructors since `2.1.2_spotpear2` (decisions 9 and 10). Open:
   what the next entries should be with 5.8 KB left in `2.1.2_spotpear3` (the double maths, SPI,
   Bluetooth and the radio came with the compatibility layer; `pins::digitalWritePin` is still
   missing), and how
   the editor tells a board with `2.1.2_spotpear1` to update before uploading a module that
   needs a newer entry (the board refuses it with an ImportError today).

## 8. Appendix: all 195 extensions

Generated by [`tools/makecode-survey/classify.py`](tools/makecode-survey/classify.py);
also as [CSV](docs/makecode/makecode-native-extensions.csv) and
[JSON](docs/makecode/makecode-native-extensions.json). "Code lines" excludes comments and
lines holding only braces. "Uses" leaves out the heap, floats and `printf`, which are common.
Categories are guessed from names and descriptions.

To regenerate:

```sh
tools/makecode-survey/fetch.sh /tmp/makecode-survey
python3 -I tools/makecode-survey/analyse.py  /tmp/makecode-survey/src /tmp/makecode-survey/repos.txt /tmp/makecode-survey/native.json
python3 -I tools/makecode-survey/classify.py /tmp/makecode-survey/src /tmp/makecode-survey/native.json docs/makecode
python3 -I tools/makecode-survey/update_readme.py
```

<!-- survey-table:start -->
#### Tier 0: not needed (MicroPython has it) (5)

| # | Repository | Approved | Category | Code lines | Native files | Uses | Bundled libraries | Description |
|---|---|---|---|---|---|---|---|---|
| 1 | [dfrobot/pxt-dfrobot-microiot](https://github.com/dfrobot/pxt-dfrobot-microiot) | ✓ | IR remote | 50 | sendBuffer.asm | assembly, mbed-style API | NeoPixel sendBuffer | Add Wi-Fi connectivity to micro:bit and start your IoT project in 5 mi… |
| 2 | [dfrobot/pxt-dfrobot_environment_science](https://github.com/dfrobot/pxt-dfrobot_environment_science) | ✓ | LED strips | 56 | i2c.cpp, sendBuffer.asm | assembly, mbed-style API, nRF registers | NeoPixel sendBuffer |  |
| 3 | [dfrobot/pxt-dfrobot_iot_cloud_kit](https://github.com/dfrobot/pxt-dfrobot_iot_cloud_kit) | ✓ | LED strips | 56 | i2c.cpp, sendBuffer.asm | assembly, mbed-style API, nRF registers | NeoPixel sendBuffer |  |
| 4 | [microsoft/pxt-ws2812b](https://github.com/microsoft/pxt-ws2812b) | ✓ | LED strips | 52 | sendBuffer.asm, setBufferMode.asm | assembly, mbed-style API | NeoPixel sendBuffer | A driver for WS2812B programmable LEDs in MakeCode |
| 5 | [tomatoStudio-HK/pxt-tomatobit](https://github.com/tomatoStudio-HK/pxt-tomatobit) |  | LED strips | 83 | sendBuffer.asm, tomatobit.cpp | assembly, mbed-style API | NeoPixel sendBuffer | Extension which is suitable for Robot:bit and mBridge from KittenBot, … |

#### Tier 1: plain (66)

| # | Repository | Approved | Category | Code lines | Native files | Uses | Bundled libraries | Description |
|---|---|---|---|---|---|---|---|---|
| 6 | [4tronix/bitcommander](https://github.com/4tronix/bitcommander) | ✓ | Audio/speech | 14 | main.cpp |  |  | Microsoft MakeCode package for 4tronix BitCommander |
| 7 | [bsiever/microbit-pxt-i2cpins](https://github.com/bsiever/microbit-pxt-i2cpins) |  | Audio/speech | 21 | i2crr.cpp | I2C, V1/V2 split, nRF registers |  | Reroute External I2C Pins |
| 8 | [bsiever/microbit-pxt-timeanddate](https://github.com/bsiever/microbit-pxt-timeanddate) | ✓ | Audio/speech | 116 | timeanddate.cpp | V1/V2 split, busy-wait µs, interrupts, mbed-style API, nRF registers, serial, µs clock |  | Software based Real-Time Clock (Time & Date) |
| 9 | [jimd80/pxt-coderdojo-controller](https://github.com/jimd80/pxt-coderdojo-controller) | ✓ | Audio/speech | 47 | controller.cpp |  |  | CoderDojo DIY micro:bit Game Controller |
| 10 | [joernalraun/pxt-remember-int](https://github.com/joernalraun/pxt-remember-int) |  | Audio/speech | 403 | flash.cpp, flashmem.cpp, flashmem.h, logging.cpp +3 more | 5x5 display, flash/log, interrupts, nRF registers, serial |  | read and write to flash memory |
| 11 | [kingsdigitallab/dgh-pxt-digitalghosthunt](https://github.com/kingsdigitallab/dgh-pxt-digitalghosthunt) |  | Audio/speech | 139 | main.cpp | 5x5 display, nRF registers, serial |  |  |
| 12 | [lioujj/pxt-NFC](https://github.com/lioujj/pxt-NFC) |  | Audio/speech | 5 | main.cpp | serial |  | 這是專為micro:bit提供的NFC積木(This is the NFC blocks) |
| 13 | [preglow/pxt-synth-sim](https://github.com/preglow/pxt-synth-sim) |  | Audio/speech | 583 | MicroSynth.cpp, MicroSynth.h, BD_sample.h, CL_sample.h +5 more | C++ std, audio pipeline | drum samples/synth |  |
| 14 | [sparkfun/pxt-gator-rtc](https://github.com/sparkfun/pxt-gator-rtc) |  | Audio/speech | 407 | SparkFun_RV3028.cpp, SparkFun_RV3028.h, gatorRTC.cpp | I2C, V1/V2 split |  | SparkFun gator:RTC |
| 15 | [WEEEMAKE/Weeemake_Libraries_for_Microbit_on_Makecode](https://github.com/WEEEMAKE/Weeemake_Libraries_for_Microbit_on_Makecode) |  | Audio/speech | 958 | WeOneWire.cpp, WeOneWire.h, elfshield.cpp | interrupts | DS18B20 1-Wire | ELF Shield for MicroBit by Weeemake. |
| 16 | [CaptainCredible/pxt-syn2](https://github.com/CaptainCredible/pxt-syn2) |  | Bluetooth | 582 | MicroSynth.cpp, MicroSynth.h, BD_sample.h, CL_sample.h +5 more | C++ std, audio pipeline | drum samples/synth |  |
| 17 | [finneyj/microbit-power-meter](https://github.com/finneyj/microbit-power-meter) |  | Bluetooth | 6 | power-meter.cpp | motion sensors |  | Enables measurement of electrical power based on local magnetic field |
| 18 | [bsiever/microbit-pxt-rotate](https://github.com/bsiever/microbit-pxt-rotate) | ✓ | Displays | 6 | display.cpp | 5x5 display |  | Rotate the screen |
| 19 | [DFRobot/pxt-Micro-Diorama](https://github.com/DFRobot/pxt-Micro-Diorama) |  | Displays | 14 | LCD.cpp |  |  | LCD library |
| 20 | [imagimaker/pxt-imagimaker](https://github.com/imagimaker/pxt-imagimaker) | ✓ | Displays | 504 | MiNode.h, MiNodeComponent.cpp, MiNodeComponent.h, MiNodeConn.cpp +7 more | 5x5 display, C++ std, mbed-style API |  | Magibit package for Micro:bit |
| 21 | [pisupply/pxt-oled-ssd1306](https://github.com/pisupply/pxt-oled-ssd1306) | ✓ | Displays | 921 | Adafruit_GFX.cpp, Adafruit_GFX.h, Adafruit_GFX_Config.h, Adafruit_SSD1306.cpp +3 more | C++ std, I2C, mbed-style API, serial | Adafruit GFX, Adafruit SSD1306 | Pi Supply package for SSD1306 OLED controller |
| 22 | [xuefengedu/pxt-oled-ssd1306_CN](https://github.com/xuefengedu/pxt-oled-ssd1306_CN) |  | Displays | 914 | Adafruit_GFX.cpp, Adafruit_GFX.h, Adafruit_GFX_Config.h, Adafruit_SSD1306.cpp +3 more | C++ std, I2C, mbed-style API, serial | Adafruit GFX, Adafruit SSD1306 | SSD1306 OLED液晶micro:bit pxt扩展包 |
| 23 | [bsiever/pxt-micredirect](https://github.com/bsiever/pxt-micredirect) |  | IR remote | 50 | analog-mic.cpp | V1/V2 split, audio pipeline |  | Use an analog microphone on an edge connector pin as the audio input s… |
| 24 | [DFRobot/pxt-DFRobot_IR](https://github.com/DFRobot/pxt-DFRobot_IR) |  | IR remote | 56 | ReceiverIR.cpp | µs clock | mbed RemoteIR |  |
| 25 | [DFRobot/pxt-DFRobot_xia_mi_Board](https://github.com/DFRobot/pxt-DFRobot_xia_mi_Board) |  | IR remote | 80 | NecIR.cpp, i2c.cpp | serial, µs clock |  |  |
| 26 | [elecfreaks/pxt-cutebot](https://github.com/elecfreaks/pxt-cutebot) | ✓ | IR remote | 88 | IR.cpp | µs clock |  | ELECFREAKS cutebot car |
| 27 | [MKleinSB/pxt-serial-mp3](https://github.com/MKleinSB/pxt-serial-mp3) |  | IR remote | 9 | serialmp3.cpp | serial |  | The Serial MP3 package connects Microsoft MakeCode to the Catalex Seri… |
| 28 | [mworkfun/pxt_mcar](https://github.com/mworkfun/pxt_mcar) |  | IR remote | 79 | IR.cpp | µs clock |  | mCar robot designed by Siyeenove |
| 29 | [September535/microbit-car](https://github.com/September535/microbit-car) |  | IR remote | 80 | IR.cpp | serial, µs clock |  | ELECFREAKS cutebot car |
| 30 | [siyeenove/pxt_mcar](https://github.com/siyeenove/pxt_mcar) | ✓ | IR remote | 79 | IR.cpp | µs clock |  | mCar robot designed by Siyeenove |
| 31 | [siyeenove/pxt_mshield](https://github.com/siyeenove/pxt_mshield) | ✓ | IR remote | 87 | IR.cpp | µs clock |  | mShield designed by Siyeenove |
| 32 | [siyeenove/pxt_pybit](https://github.com/siyeenove/pxt_pybit) | ✓ | IR remote | 79 | IR.cpp | µs clock |  | Pybit robot designed by Siyeenove |
| 33 | [tangjie133/DFRobot_PinPong](https://github.com/tangjie133/DFRobot_PinPong) |  | IR remote | 130 | NecIR.cpp, sendBuffer.asm | assembly, mbed-style API, serial, µs clock | NeoPixel sendBuffer |  |
| 34 | [tangjie133/pxt-DFRobot_MaqueenPlus_v20](https://github.com/tangjie133/pxt-DFRobot_MaqueenPlus_v20) |  | IR remote | 132 | NecIR.cpp, sendBuffer.asm | V1/V2 split, assembly, mbed-style API, µs clock | NeoPixel sendBuffer |  |
| 35 | [TomasKazda/pxt-universal-ir-remote](https://github.com/TomasKazda/pxt-universal-ir-remote) |  | IR remote | 61 | IR.cpp | µs clock |  |  |
| 36 | [vernzbarreto/TK-IRremoteSmartCar](https://github.com/vernzbarreto/TK-IRremoteSmartCar) |  | IR remote | 289 | ReceiverIR.cpp | µs clock | mbed RemoteIR | Extension for Technokids SmartCar IR |
| 37 | [coolguy-official/pxt-coolguy](https://github.com/coolguy-official/pxt-coolguy) | ✓ | Input devices | 13 | buttons.cpp | V1/V2 split |  | Coolguy basic extension |
| 38 | [kitronikltd/pxt-kitronik-game-controller](https://github.com/kitronikltd/pxt-kitronik-game-controller) | ✓ | Input devices | 15 | controller.cpp |  |  | Blocks for driving the Kitronik :GAME Controller |
| 39 | [davidecosta-sardu/pxt-sardu-matrix](https://github.com/davidecosta-sardu/pxt-sardu-matrix) | ✓ | LED strips | 31 | font-v2.cpp | V1/V2 split |  | Configurable RGB LED matrices, text, graphics and effects |
| 40 | [coderdojoolney/pxt-olney](https://github.com/coderdojoolney/pxt-olney) | ✓ | Other | 3 | olney.cpp |  |  | Custom PXT package for CoderDojo Olney projects |
| 41 | [Falkon353/pxt-exampel](https://github.com/Falkon353/pxt-exampel) |  | Other | 7 | extension.cpp | 5x5 display |  |  |
| 42 | [JohnVidler/pxt-clip-bit](https://github.com/JohnVidler/pxt-clip-bit) |  | Other | 23 | ClipBit.cpp, ClipBit.h | V1/V2 split, flash/log, serial |  |  |
| 43 | [kitronikltd/pxt-kitronik-zip-64](https://github.com/kitronikltd/pxt-kitronik-zip-64) | ✓ | Other | 22 | zip64.cpp | V1/V2 split |  | Blocks for driving the Kitronik :GAME ZIP64 |
| 44 | [martinwork/pxt-cpp](https://github.com/martinwork/pxt-cpp) |  | Other | 58 | ext.cpp | V1/V2 split, serial |  | cpptest |
| 45 | [MKleinSB/pxt-kitronik-zip64-old](https://github.com/MKleinSB/pxt-kitronik-zip64-old) |  | Other | 17 | zip64.cpp |  |  | Blocks for driving the Kitronik :GAME ZIP64 on Calliope Mini |
| 46 | [SEE1020s/softcam](https://github.com/SEE1020s/softcam) |  | Other | 1 | extension.cpp |  |  | Extensao CODAL |
| 47 | [sparkfun/pxt-gamer-bit](https://github.com/sparkfun/pxt-gamer-bit) | ✓ | Other | 15 | gamerbit.cpp |  |  | Sparkfun gamer:bit blocks |
| 48 | [tfabworks/pxt-tp2](https://github.com/tfabworks/pxt-tp2) |  | Other | 476 | ds1820-pxt.cpp, DS1820.cpp, DS1820.h, LinkedList.cpp +1 more | busy-wait µs, mbed-style API |  |  |
| 49 | [xinabox/pxt-SL03](https://github.com/xinabox/pxt-SL03) |  | Other | 110 | sl03.cpp, sl03.h | I2C, V1/V2 split |  | XinaBox SL03 Line Follower |
| 50 | [DFRobot/pxt-ds18b20](https://github.com/DFRobot/pxt-ds18b20) |  | Robots/motors | 113 | ds18b20.cpp | busy-wait µs, µs clock | DS18B20 1-Wire | DFRobot pxt-ds18b20,read temperature by ds18b20 |
| 51 | [DFRobot/pxt-gamePad](https://github.com/DFRobot/pxt-gamePad) |  | Robots/motors | 15 | gamerpad.cpp |  |  | This library is DFRobot gamer:bit provides the game handle control fun… |
| 52 | [DFRobot/pxt-NFCUART](https://github.com/DFRobot/pxt-NFCUART) |  | Robots/motors | 17 | NFC.cpp | serial |  |  |
| 53 | [microsoft/microbit-robot](https://github.com/microsoft/microbit-robot) | ✓ | Robots/motors | 23 | storage.cpp | flash/log |  |  |
| 54 | [peanut-king-solution/pxt-pks-shield-v2](https://github.com/peanut-king-solution/pxt-pks-shield-v2) | ✓ | Robots/motors | 8 | pksdriver.cpp | I2C, V1/V2 split |  | This is a library for Peanut KING micro:bit Shield V2. micro:bit (V2) … |
| 55 | [spalix07/ext-gamepadV4](https://github.com/spalix07/ext-gamepadV4) |  | Robots/motors | 0 |  |  |  | Extension pour le GamePad V4 DFRobot (micro:bit). Gestion des boutons … |
| 56 | [sunyong6666/ICreateRobot-Microbit](https://github.com/sunyong6666/ICreateRobot-Microbit) |  | Robots/motors | 546 | MAX30105.cpp, MAX30105.h, heart.cpp | I2C, V1/V2 split, mbed-style API | SparkFun MAX3010x |  |
| 57 | [tinkertanker/pxt-ds1820-temperature-sensor](https://github.com/tinkertanker/pxt-ds1820-temperature-sensor) |  | Robots/motors | 468 | ds1820-pxt.cpp, DS1820.cpp, DS1820.h, LinkedList.cpp +1 more | busy-wait µs, mbed-style API |  | Tinkercademy PXT CPP Template Package |
| 58 | [tinkertanker/udriver_pca9585](https://github.com/tinkertanker/udriver_pca9585) | ✓ | Robots/motors | 256 | udriver_pca9685.cpp, udriver_pca9685.h | I2C, serial |  | PCA9685 Driver for the Microbit |
| 59 | [joy-it/pxt-rb-joypi-advanced](https://github.com/joy-it/pxt-rb-joypi-advanced) | ✓ | Sensors | 100 | DS18B20.cpp | busy-wait µs, µs clock |  | This package provides an all-in-one library which unites all sensors a… |
| 60 | [pauldfoster/pxt-microbit-gy521](https://github.com/pauldfoster/pxt-microbit-gy521) | ✓ | Sensors | 353 | I2Cdev.cpp, I2Cdev.h, extension.cpp, smallMPU6050.cpp +1 more | I2C, mbed-style API |  | A PXT package to use the MPU-6050/GY-521. |
| 61 | [rebeccaclavier/pxt-bmp280](https://github.com/rebeccaclavier/pxt-bmp280) | ✓ | Sensors | 160 | BMP280.cpp, BMP280.h, extension.cpp | I2C | Bosch BMx |  |
| 62 | [SGBotic/pxt-SGBotic-ds18b20](https://github.com/SGBotic/pxt-SGBotic-ds18b20) |  | Sensors | 344 | ds18b20.cpp | C++ std, busy-wait µs, interrupts, mbed-style API | DS18B20 1-Wire | Makdecode block for ds18b20 termperature sensor |
| 63 | [sparkfun/pxt-gator-light](https://github.com/sparkfun/pxt-gator-light) | ✓ | Sensors | 7 | gatorlight.cpp |  |  | SparkFun gator:light Temperature Sensor |
| 64 | [sparkfun/pxt-gator-microphone](https://github.com/sparkfun/pxt-gator-microphone) | ✓ | Sensors | 226 | SparkFun_ADS1015_Arduino_Library.cpp, SparkFun_ADS1015_Arduino_Library.h, gatormicrophone.cpp | I2C, V1/V2 split, mbed-style API |  | SparkFun gator:Microphone Gate and Envelope Sensor |
| 65 | [sparkfun/pxt-gator-particle](https://github.com/sparkfun/pxt-gator-particle) | ✓ | Sensors | 548 | MAX30105.cpp, MAX30105.h, gatorparticle.cpp | I2C, V1/V2 split, busy-wait µs, mbed-style API | SparkFun MAX3010x | SparkFun gator:Particle Sensor |
| 66 | [tinnal/pxt-gator-particle](https://github.com/tinnal/pxt-gator-particle) |  | Sensors | 549 | MAX30105.cpp, MAX30105.h, gatorparticle.cpp | I2C, V1/V2 split, busy-wait µs, mbed-style API | SparkFun MAX3010x | SparkFun gator:Particle Sensor（modified by fengfuqiu） |
| 67 | [xinabox/pxt-SL25](https://github.com/xinabox/pxt-SL25) |  | Sensors | 569 | sl25.cpp, sl25.h | I2C, V1/V2 split |  | XinaBox SL25 Time of Flight Sensor: Distance |
| 68 | [kitronikltd/pxt-kitronik-fischertechnik](https://github.com/kitronikltd/pxt-kitronik-fischertechnik) | ✓ | Utilities | 19 | calculateC.cpp |  |  | Blocks to simplify using Kitronik interface for fischertechnik in PXT |
| 69 | [sparkfun/pxt-gator-temp](https://github.com/sparkfun/pxt-gator-temp) | ✓ | Utilities | 9 | gatortemp.cpp |  |  | SparkFun gator:temp |
| 70 | [dfrobot/pxt-dfrobot_huskylens](https://github.com/dfrobot/pxt-dfrobot_huskylens) | ✓ | Vision/AI | 6 | i2c.cpp | nRF registers |  |  |
| 71 | [SGBotic/pxt-SGBotic-myIoT-Beta](https://github.com/SGBotic/pxt-SGBotic-myIoT-Beta) |  | Wi-Fi/IoT | 9 | myIoT.cpp | serial |  | Makdecode extension for IoT Module |

#### Tier 2: needs MakeCode helpers (66)

| # | Repository | Approved | Category | Code lines | Native files | Uses | Bundled libraries | Description |
|---|---|---|---|---|---|---|---|---|
| 72 | [bobyuhit/LU-Bit](https://github.com/bobyuhit/LU-Bit) |  | Audio/speech | 187 | radio_control.cpp | Buffer, SPI, busy-wait µs |  | Microbit Extension @ LingNan University |
| 73 | [bsiever/pxt-grove-switch](https://github.com/bsiever/pxt-grove-switch) |  | Audio/speech | 141 | groveswitch.cpp | I2C, String, V1/V2 split, callbacks |  | Support for the Seeed Grove 6-Position DIP Switch (I2C) |
| 74 | [ferenc-hechler/pxt-neural-network](https://github.com/ferenc-hechler/pxt-neural-network) |  | Audio/speech | 786 | Mat.cpp, Mat.h, NN.cpp, NN.h +10 more | 5x5 display, String, serial | neural network |  |
| 75 | [JohnVidler/pxt-paged-data-log](https://github.com/JohnVidler/pxt-paged-data-log) |  | Audio/speech | 39 | extension.cpp, extension.h | String, V1/V2 split, flash/log |  |  |
| 76 | [jp-rad/amq-pxt-accelmagiq-estimator](https://github.com/jp-rad/amq-pxt-accelmagiq-estimator) |  | Audio/speech | 274 | accelmagiq.cpp, AccelMagiQLibConfig.h, AccelMagiQLibCoordinateSpaceFilter.cpp, AccelMagiQLibCoordinateSpaceFilter.h +2 more | C++ std, V1/V2 split, motion sensors, µs clock |  | A Simplified Analytic Attitude Determination Algorithm Using Accelerom… |
| 77 | [martinwork/pxt-audio-recording](https://github.com/martinwork/pxt-audio-recording) |  | Audio/speech | 158 | recording.cpp | String, V1/V2 split, audio pipeline |  | Record sound clips. micro:bit (V2) only |
| 78 | [microbit-experiments/2026-pxt-microbit-ml-runner](https://github.com/microbit-experiments/2026-pxt-microbit-ml-runner) |  | Audio/speech | 631 | filterdataprocessor.c, ml4f.c, ml4f.h, mldataprocessor.c +3 more | callbacks | neural network | Extension to run ML4F models in micro:bit MakeCode |
| 79 | [microbit-foundation/pxt-microbit-ml](https://github.com/microbit-foundation/pxt-microbit-ml) | ✓ | Audio/speech | 216 | pxtextension.cpp | Buffer, V1/V2 split, callbacks, motion sensors, serial, µs clock |  | Machine learning extension to support micro:bit CreateAI |
| 80 | [microbit-foundation/pxt-sound-level-db](https://github.com/microbit-foundation/pxt-sound-level-db) | ✓ | Audio/speech | 55 | soundleveldb.cpp | V1/V2 split, audio pipeline, callbacks |  | Get the micro:bit V2 sound level in decibels (dB) - beta |
| 81 | [microsoft/pxt-ml](https://github.com/microsoft/pxt-ml) | ✓ | Audio/speech | 94 | binstore.cpp, ml4f.cpp | Buffer | neural network | Run compiled ML models in MakeCode - beta |
| 82 | [Paddsladd/audio-radio](https://github.com/Paddsladd/audio-radio) |  | Audio/speech | 329 | audioradio.cpp | Buffer, V1/V2 split, audio pipeline, interrupts |  | Talk live or send recorded audio clips over radio. micro:bit (V2) only |
| 83 | [brightwearables/pxt-microbit-brightboard](https://github.com/brightwearables/pxt-microbit-brightboard) | ✓ | Bluetooth | 64 | brightboard.cpp, brightboard.h | Buffer, SPI |  | MakeCode extensions for BrightBoard |
| 84 | [martinferreiraHCA/pxt-fisicabit](https://github.com/martinferreiraHCA/pxt-fisicabit) |  | Bluetooth | 833 | shims.cpp | Buffer, I2C, assembly, audio pipeline, busy-wait µs, callbacks, interrupts, motion sensors, nRF registers, pin events, µs clock |  | micro:bit (V2) only. Physics experiments: sensors, photogates, precisi… |
| 85 | [Arya11111/pxt-OLED](https://github.com/Arya11111/pxt-OLED) |  | Displays | 942 | Adafruit_GFX.cpp, Adafruit_GFX.h, Adafruit_GFX_Config.h, Adafruit_SSD1306.cpp +3 more | C++ std, I2C, String, mbed-style API, serial | Adafruit GFX, Adafruit SSD1306 |  |
| 86 | [ivyteen/pxt-magiceco-finedust](https://github.com/ivyteen/pxt-magiceco-finedust) |  | Displays | 892 | Adafruit_GFX.cpp, Adafruit_GFX.h, Adafruit_GFX_Config.h, Adafruit_SSD1306.cpp +3 more | C++ std, I2C, String, mbed-style API, serial | Adafruit GFX, Adafruit SSD1306 |  |
| 87 | [microbit-apps/display-shield](https://github.com/microbit-apps/display-shield) | ✓ | Displays | 967 | arcadegamepad.h, arcadesound.h, config_nrf.h, controllerbuttons.cpp +7 more | Buffer, SPI, String, busy-wait µs, interrupts, pin events | Jacdac | Display shield extension for MakeCode micro:bit and Calliope mini |
| 88 | [pimoroni/pxt-inkybit](https://github.com/pimoroni/pxt-inkybit) | ✓ | Displays | 182 | display.cpp, font.cpp | Buffer, C++ std, SPI, V1/V2 split |  | Pimoroni Inky:Bit |
| 89 | [alsrobot-microbit-makecode-packages/minicruise](https://github.com/alsrobot-microbit-makecode-packages/minicruise) | ✓ | IR remote | 588 | ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h, TransmitterIR.cpp +2 more | C++ std, callbacks, mbed-style API | mbed RemoteIR | CruiseE Education Robot is developed and maintained by Harbin Aosong R… |
| 90 | [d3jd/ir](https://github.com/d3jd/ir) |  | IR remote | 362 | ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h, ir.cpp | C++ std, callbacks, mbed-style API | mbed RemoteIR | 第三基地 红外遥控扩展 |
| 91 | [DFRobot/pxt-Obloq1](https://github.com/DFRobot/pxt-Obloq1) |  | IR remote | 27 | Obloq.cpp | String, callbacks, pin events, serial |  | Add Wi-Fi connectivity to micro:bit and start your IoT project in 5 mi… |
| 92 | [elecfreaks/pxt-planetx](https://github.com/elecfreaks/pxt-planetx) | ✓ | IR remote | 348 | dstemp.cpp | String, V1/V2 split, busy-wait µs, callbacks, interrupts, nRF registers, serial | DS18B20 1-Wire | The micro:bit new sensor series PlanetX(行星X) with RJ11 connection port… |
| 93 | [League-Microbit/pxt-leagueir](https://github.com/League-Microbit/pxt-leagueir) |  | IR remote | 191 | ir.cpp | String, interrupts, mbed-style API, µs clock |  | LeagueIR Transmitter and Receiver |
| 94 | [liliang9693/pxt-DFRobot-Maqueenplus-old](https://github.com/liliang9693/pxt-DFRobot-Maqueenplus-old) |  | IR remote | 371 | ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h, maqueenIR.cpp | C++ std, callbacks, mbed-style API, serial | mbed RemoteIR |  |
| 95 | [onionstack/pxt-ir](https://github.com/onionstack/pxt-ir) |  | IR remote | 577 | ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h, TransmitterIR.cpp +2 more | C++ std, callbacks, mbed-style API | mbed RemoteIR | Tinkercademy package for ElecFreaks IR receiver module |
| 96 | [osoyoo/OSOYOO_IR_BLACK_V1.5](https://github.com/osoyoo/OSOYOO_IR_BLACK_V1.5) |  | IR remote | 584 | ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h, TransmitterIR.cpp +2 more | C++ std, callbacks, mbed-style API | mbed RemoteIR | Extension for OSOYOO IR receiver module |
| 97 | [ouki-wang/pxt-keyboardabc](https://github.com/ouki-wang/pxt-keyboardabc) |  | IR remote | 597 | ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h, TransmitterIR.cpp +2 more | C++ std, callbacks, mbed-style API, serial | mbed RemoteIR | Affordable mini robot designed by DFRobot |
| 98 | [RobSenseTech/makecode-carbot](https://github.com/RobSenseTech/makecode-carbot) |  | IR remote | 411 | ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h, microbit_IR.cpp +1 more | C++ std, assembly, callbacks, mbed-style API | mbed RemoteIR | carbot-v1 |
| 99 | [sckk168/cBit_IR_V2](https://github.com/sckk168/cBit_IR_V2) |  | IR remote | 427 | NecIR.cpp, ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h +1 more | C++ std, callbacks, mbed-style API, serial, µs clock | mbed RemoteIR |  |
| 100 | [tangjie133/pxt-DFRobot-maqueenplus](https://github.com/tangjie133/pxt-DFRobot-maqueenplus) |  | IR remote | 370 | ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h, TransmitterIR.cpp +2 more | C++ std, callbacks, mbed-style API | mbed RemoteIR |  |
| 101 | [tangjie133/pxt-DFRobot_Maqueen](https://github.com/tangjie133/pxt-DFRobot_Maqueen) |  | IR remote | 654 | ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h, TransmitterIR.cpp +3 more | C++ std, callbacks, mbed-style API, serial, µs clock | mbed RemoteIR | Affordable mini robot designed by DFRobot |
| 102 | [tangjie133/pxt-DFRobot_MaqueenPlus](https://github.com/tangjie133/pxt-DFRobot_MaqueenPlus) |  | IR remote | 428 | ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h, maqueenIR.cpp +1 more | C++ std, callbacks, mbed-style API, serial, µs clock | mbed RemoteIR |  |
| 103 | [tinkertanker/pxt-ir-receiver](https://github.com/tinkertanker/pxt-ir-receiver) | ✓ | IR remote | 350 | ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h, ir.cpp | C++ std, callbacks, mbed-style API | mbed RemoteIR | Tinkercademy package for ElecFreaks IR receiver module |
| 104 | [umi-academy/ir](https://github.com/umi-academy/ir) |  | IR remote | 362 | Mbit_IR.cpp, ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h | C++ std, callbacks, mbed-style API | mbed RemoteIR | Extension for ABC 2.0 UMI_REMOTE |
| 105 | [YahboomTechnology/Hellobot_IR](https://github.com/YahboomTechnology/Hellobot_IR) |  | IR remote | 418 | Mbit_IR.cpp, ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h | C++ std, callbacks, mbed-style API, serial, µs clock | mbed RemoteIR | Extension for YahBoom HelloBot_IR V2.0.1 |
| 106 | [YahboomTechnology/Mbit_IR](https://github.com/YahboomTechnology/Mbit_IR) |  | IR remote | 362 | Mbit_IR.cpp, ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h | C++ std, callbacks, mbed-style API | mbed RemoteIR | Extension for YahBoom Mbit_IR |
| 107 | [YahboomTechnology/Module_World_IR](https://github.com/YahboomTechnology/Module_World_IR) |  | IR remote | 441 | Module_World_IR.cpp, ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h | C++ std, callbacks, mbed-style API, µs clock | mbed RemoteIR | Extension for Module_World_IR |
| 108 | [YahboomTechnology/YB_IR](https://github.com/YahboomTechnology/YB_IR) |  | IR remote | 418 | Bit_IR.cpp, ReceiverIR.cpp, ReceiverIR.h, RemoteIR.h | C++ std, callbacks, mbed-style API, serial, µs clock | mbed RemoteIR | Extension for YahBoom YB_IR V2.0.3 |
| 109 | [youngjjlab/pxt-ezmakershield-microbit](https://github.com/youngjjlab/pxt-ezmakershield-microbit) | ✓ | LED strips | 458 | bmp280.cpp, bmp280.h, custom.cpp, dht11.cpp +4 more | Buffer, I2C, V1/V2 split, assembly, busy-wait µs, interrupts, nRF registers, µs clock | Bosch BMx, NeoPixel sendBuffer | EZmaker Shield for micro:bit |
| 110 | [calliope-mini/pxt-calliope-modem](https://github.com/calliope-mini/pxt-calliope-modem) |  | Other | 11 | ext_serial.cpp | String, serial |  | Modem AT Functions |
| 111 | [kitronikltd/pxt-kitronik-zip-tile](https://github.com/kitronikltd/pxt-kitronik-zip-tile) | ✓ | Other | 43 | zip_tile.cpp | Buffer, V1/V2 split |  | Blocks for driving the Kitronik ZIP Tile |
| 112 | [kx47g/makecode_kx47g](https://github.com/kx47g/makecode_kx47g) |  | Other | 260 | MakeCodePins.cpp | Buffer, I2C, V1/V2 split, audio pipeline, callbacks, pin events, µs clock |  |  |
| 113 | [pimoroni/pxt-scrollbit](https://github.com/pimoroni/pxt-scrollbit) | ✓ | Other | 64 | font.cpp, gamma.cpp | Buffer, V1/V2 split |  | Pimoroni Scroll:Bit |
| 114 | [TrungKuro/MakerEDU](https://github.com/TrungKuro/MakerEDU) |  | Other | 118 | pxt-ds18b20.cpp, pxt-ds3231.cpp | String, busy-wait µs, µs clock | DS18B20 1-Wire |  |
| 115 | [tuxie-tech/pxt-edge-serial](https://github.com/tuxie-tech/pxt-edge-serial) |  | Other | 123 | edge_serial.cpp | Buffer, String, V1/V2 split, callbacks, nRF registers, pin events, serial |  |  |
| 116 | [vengit/pxt-sbrick](https://github.com/vengit/pxt-sbrick) | ✓ | Other | 102 | extension.cpp | callbacks, motion sensors |  |  |
| 117 | [xinabox/pxt-RL0x](https://github.com/xinabox/pxt-RL0x) |  | Other | 595 | SC18IS602.cpp, SC18IS602.h, parallel.cpp, parallel.h +2 more | I2C, String, V1/V2 split |  |  |
| 118 | [xinabox/pxt-SG35](https://github.com/xinabox/pxt-SG35) |  | Other | 407 | ix03.cpp, ix03.h, parallel.cpp, parallel.h +2 more | I2C, V1/V2 split, callbacks |  |  |
| 119 | [dfrobot/pxt-dfrobot-naturalscience](https://github.com/dfrobot/pxt-dfrobot-naturalscience) | ✓ | Robots/motors | 334 | ds18b20.cpp | String, V1/V2 split, busy-wait µs, callbacks, interrupts, nRF registers, serial | DS18B20 1-Wire |  |
| 120 | [DFRobot/pxt-joystick](https://github.com/DFRobot/pxt-joystick) |  | Robots/motors | 18 | joystick.cpp | callbacks |  | This library is DFRobot joystick provides the game handle control func… |
| 121 | [kittenbot/pxt-sugar](https://github.com/kittenbot/pxt-sugar) | ✓ | Robots/motors | 337 | dstempSugar.cpp | String, V1/V2 split, busy-wait µs, callbacks, interrupts, nRF registers, serial | DS18B20 1-Wire | Extension for Kittenbot Sugar |
| 122 | [kittenbothk/pxt-SensorPlus](https://github.com/kittenbothk/pxt-SensorPlus) |  | Robots/motors | 450 | ds18b20.cpp, dstemp.cpp | String, V1/V2 split, busy-wait µs, callbacks, interrupts, nRF registers, serial, µs clock | DS18B20 1-Wire | KittenbotHK ModulesPlus |
| 123 | [RoboticsBrno/pxt-rbcx](https://github.com/RoboticsBrno/pxt-rbcx) |  | Robots/motors | 47 | main.cpp | 5x5 display, V1/V2 split, callbacks, serial |  |  |
| 124 | [tinkertanker/pxt-tinkercademy-microbot](https://github.com/tinkertanker/pxt-tinkercademy-microbot) | ✓ | Robots/motors | 177 | car.cpp | callbacks, mbed-style API |  | Tinkercademy package for controlling our car |
| 125 | [bsiever/microbit-dstemp](https://github.com/bsiever/microbit-dstemp) | ✓ | Sensors | 337 | dstemp.cpp | String, V1/V2 split, busy-wait µs, callbacks, interrupts, nRF registers, serial | DS18B20 1-Wire | Dallas/Maxim DS18B20 Temperature Probe |
| 126 | [bsiever/microbit-dstemp-2wire](https://github.com/bsiever/microbit-dstemp-2wire) | ✓ | Sensors | 334 | dstemp.cpp | String, V1/V2 split, busy-wait µs, callbacks, interrupts, nRF registers, serial | DS18B20 1-Wire | Dallas/Maxim DS18B20 Temperature Probe; 2-Wire (Parasitic Power) |
| 127 | [bsiever/pxt-sen55](https://github.com/bsiever/pxt-sen55) | ✓ | Sensors | 272 | sen55.cpp | I2C, String, V1/V2 split, callbacks |  | Support for Sensirion SEN55 Air Quality Sensor |
| 128 | [bsiever/pxt-sen66](https://github.com/bsiever/pxt-sen66) | ✓ | Sensors | 278 | sen66.cpp | I2C, String, V1/V2 split, callbacks |  | Support for Sensirion SEN66 Air Quality Sensor (PM, VOC, NOx, RH/T, CO… |
| 129 | [kwleung-cityu/drone-imu](https://github.com/kwleung-cityu/drone-imu) |  | Sensors | 386 | droneIMU.cpp, imu.cpp, imu.h, ringBuffer.cpp +1 more | Buffer, I2C, V1/V2 split, busy-wait µs, callbacks, interrupts, pin events, serial |  | Drone IMU V3 C++ burst-read timing test for DSO validation |
| 130 | [seeed-studio/pxt-grove](https://github.com/seeed-studio/pxt-grove) | ✓ | Sensors | 284 | DHT11.cpp | Buffer, V1/V2 split, interrupts, mbed-style API, µs clock |  | A Microsoft MakeCode package for Seeed Studio Grove module |
| 131 | [tim2anna/pxt-microblue](https://github.com/tim2anna/pxt-microblue) |  | Sensors | 337 | blueSensor.cpp | String, V1/V2 split, busy-wait µs, callbacks, interrupts, nRF registers, serial |  | micro:blue micro:bit--微蓝课堂配套扩展软件包，学习交流请关注公众号 |
| 132 | [chrispkraemer/ice-t](https://github.com/chrispkraemer/ice-t) |  | Utilities | 268 | ice_t.cpp | C++ std, String, V1/V2 split, assembly, flash/log, serial |  | Checkpoint and Restore functionality for ice_t |
| 133 | [labplus-cn/pxt-blueBitKit](https://github.com/labplus-cn/pxt-blueBitKit) |  | Utilities | 302 | blueBitKit.cpp | I2C, String, serial |  |  |
| 134 | [BikesFox/obloq-iot-beebotte](https://github.com/BikesFox/obloq-iot-beebotte) |  | Wi-Fi/IoT | 27 | Obloq.cpp | String, callbacks, pin events, serial |  | DFRobot Obloq @THYCoding </> |
| 135 | [dfrobot/pxt-dfrobot_bosonkit](https://github.com/dfrobot/pxt-dfrobot_bosonkit) | ✓ | Wi-Fi/IoT | 27 | obloq.cpp | String, callbacks, pin events, serial |  | DFRobot Boson Kit is a set of coding-free electronic building blocks f… |
| 136 | [ElectronicCats/pxt-lora](https://github.com/ElectronicCats/pxt-lora) |  | Wi-Fi/IoT | 372 | lora.cpp | C++ std, String |  | Library for Lora |
| 137 | [emakefun/pxt-mqtt](https://github.com/emakefun/pxt-mqtt) |  | Wi-Fi/IoT | 23 | MQTT.cpp | String, callbacks, pin events, serial |  | Emakefun company Self-developed mqtt module base on esp8266 |

#### Tier 3: probably too big (16)

| # | Repository | Approved | Category | Code lines | Native files | Uses | Bundled libraries | Description |
|---|---|---|---|---|---|---|---|---|
| 138 | [adamish/pxt-billy](https://github.com/adamish/pxt-billy) |  | Audio/speech | 2528 | billy.cpp, billy.h, ReciterTabs.h, RenderTabs.h +10 more | 5x5 display, C++ std, String, audio pipeline |  | A text to speech extension for Micro:bit using Makecode (Micro:bit V2 … |
| 139 | [bsiever/pxt-freq](https://github.com/bsiever/pxt-freq) |  | Bluetooth | 8081 | arm_bitreversal2.c, arm_cfft_q15.c, arm_cfft_radix4_q15.c, arm_common_tables.h +17 more | assembly, audio pipeline, callbacks |  | Frequency Detection Library |
| 140 | [Arya11111/pxt-NaturalScience](https://github.com/Arya11111/pxt-NaturalScience) |  | Displays | 1286 | Adafruit_GFX.cpp, Adafruit_GFX.h, Adafruit_GFX_Config.h, Adafruit_SSD1306.cpp +4 more | C++ std, I2C, String, busy-wait µs, interrupts, mbed-style API, serial | Adafruit GFX, Adafruit SSD1306, DS18B20 1-Wire |  |
| 141 | [BCoMak3r/pxt-calliope-oled-ssd1306](https://github.com/BCoMak3r/pxt-calliope-oled-ssd1306) |  | Displays | 1184 | Adafruit_GFX.cpp, Adafruit_GFX.h, Adafruit_GFX_Config.h, Adafruit_SSD1306.cpp +4 more | C++ std, I2C, mbed-style API, serial | Adafruit GFX, Adafruit SSD1306 | Handles OLED using controller chip SSD1306 for calliope mini (micro:bi… |
| 142 | [BikesFox/WSLCD1in8](https://github.com/BikesFox/WSLCD1in8) |  | Displays | 1542 | LCD1in8.cpp, LCD_Driver.cpp, LCD_Driver.h, SPI_RAM.cpp +1 more | SPI, mbed-style API | SPI RAM, Waveshare LCD driver | waveshare electronics |
| 143 | [waveshare/WSLCD1in8-v0](https://github.com/waveshare/WSLCD1in8-v0) |  | Displays | 1538 | LCD1in8.cpp, LCD_Driver.cpp, LCD_Driver.h, SPI_RAM.cpp +1 more | SPI, mbed-style API | SPI RAM, Waveshare LCD driver | waveshare electronics |
| 144 | [imq-open/pxt-icm42670p](https://github.com/imq-open/pxt-icm42670p) |  | Robots/motors | 3439 | ErrorHelper.c, ErrorHelper.h, InvError.h, InvExport.h +19 more | Buffer, I2C, V1/V2 split, busy-wait µs, callbacks, mbed-style API, pin events, serial, µs clock |  | BBC Micro:bit MakeCode extension for TDK ICM-42670-P/ICM-42607-P motio… |
| 145 | [tinkertanker/pxt-microsd-microbit](https://github.com/tinkertanker/pxt-microsd-microbit) |  | Robots/motors | 1147 | FATDirHandle.cpp, FATDirHandle.h, FATFileHandle.cpp, FATFileHandle.h +12 more | String, mbed-style API |  | Tinkercademy package for SD card support |
| 146 | [telekom/pxt-ki-in-schulen](https://github.com/telekom/pxt-ki-in-schulen) |  | Sensors | 1793 | logUtils.cpp, logUtils.h, DebugJsonParser.cpp, DebugJsonParser.h +22 more | 5x5 display, String, serial | neural network | This extensions add blocks for neurol network computations. |
| 147 | [AITosee/pxt-sengo1](https://github.com/AITosee/pxt-sengo1) |  | Vision/AI | 1459 | Sengo1.cpp, Sengo1.h, SentryFactory.cpp, SentryFactory.h +7 more | Buffer, I2C, String, V1/V2 split, serial | AITosee Sengo SDK, AITosee Sentry SDK | Sengo1 Vision Sensor |
| 148 | [AITosee/pxt-sengo2](https://github.com/AITosee/pxt-sengo2) |  | Vision/AI | 1491 | Sengo2.cpp, Sengo2.h, SentryFactory.cpp, SentryFactory.h +7 more | Buffer, I2C, String, V1/V2 split, serial | AITosee Sengo SDK, AITosee Sentry SDK |  |
| 149 | [AITosee/pxt-sentry2](https://github.com/AITosee/pxt-sentry2) |  | Vision/AI | 1504 | Sentry2.cpp, Sentry2.h, SentryFactory.cpp, SentryFactory.h +7 more | Buffer, I2C, String, V1/V2 split, serial | AITosee Sentry SDK | Sensor designed for the AI education. |
| 150 | [alsrobot-microbit-makecode-packages/cruisebit](https://github.com/alsrobot-microbit-makecode-packages/cruisebit) | ✓ | Vision/AI | 1300 | MuVisionSensor.cpp, MuVisionSensor.h, extension.cpp, mu_vision_sensor_i2c_hw_interface.cpp +11 more | I2C, serial | Morpx MU Vision SDK | Cruise Education Robot is developed and maintained by Harbin Aosong Ro… |
| 151 | [mu-opensource/pxt-muvision](https://github.com/mu-opensource/pxt-muvision) | ✓ | Vision/AI | 2097 | morpx_debug_tool.h, SimpleList.h, morpx_protocol_analysis.cpp, morpx_protocol_analysis.h +17 more | I2C, String, V1/V2 split, serial | Morpx MU Vision SDK | MU Vision Sensor designed for the AI education. |
| 152 | [Wolfloiz/pxt-fuzzyMakers](https://github.com/Wolfloiz/pxt-fuzzyMakers) |  | Vision/AI | 1491 | Sengo2.cpp, Sengo2.h, SentryFactory.cpp, SentryFactory.h +7 more | Buffer, I2C, String, V1/V2 split, serial | AITosee Sengo SDK, AITosee Sentry SDK | Uma extensão para o micro:bit dos kits Fuzzy Makers. |
| 153 | [minodekit/pxt-minode](https://github.com/minodekit/pxt-minode) | ✓ | Wi-Fi/IoT | 1214 | MiNode.h, MiNodeComponent.cpp, MiNodeComponent.h, MiNodeConn.cpp +21 more | 5x5 display, C++ std, callbacks, mbed-style API, pin events |  | mi:node IoT Starter Kit - A micro:bit accessories Kit with 10 sensor m… |

#### Tier 4: conflicts with MicroPython (42)

| # | Repository | Approved | Category | Code lines | Native files | Uses | Bundled libraries | Description |
|---|---|---|---|---|---|---|---|---|
| 154 | [bsiever/pxt-microbit-powerUtils](https://github.com/bsiever/pxt-microbit-powerUtils) |  | Audio/speech | 9 | powerUtils.cpp | power |  | Power Source utilities for the micro:bit |
| 155 | [JackDunnCodes/pxt-mesh](https://github.com/JackDunnCodes/pxt-mesh) |  | Audio/speech | 449 | MeshRadio.cpp, MeshRadio.h, MeshRadio_NRF52.cpp, MeshRadio_NRF52.h +4 more | Buffer, V1/V2 split, callbacks, interrupts, nRF registers, radio |  | Mesh |
| 156 | [JohnVidler/pxt-rib-bit](https://github.com/JohnVidler/pxt-rib-bit) |  | Audio/speech | 19 | hooks.cpp | V1/V2 split, power |  |  |
| 157 | [microbit-foundation/pxt-microbit-v2-power](https://github.com/microbit-foundation/pxt-microbit-v2-power) | ✓ | Audio/speech | 108 | power.cpp | V1/V2 split, callbacks, power |  | Power saving. micro:bit (V2) only. |
| 158 | [NightGamingTTV/fnv1-pxt](https://github.com/NightGamingTTV/fnv1-pxt) |  | Audio/speech | 31 | myhash.cpp | Buffer, String, V1/V2 split, power |  |  |
| 159 | [yokobond/pxt-scratch-microbit-more](https://github.com/yokobond/pxt-scratch-microbit-more) |  | Audio/speech | 629 | MbitMoreService.cpp, MbitMoreService.h, extension.cpp | 5x5 display, Bluetooth, String, callbacks, motion sensors, nRF registers, pin events |  |  |
| 160 | [bsiever/microbit-lowpower-utils](https://github.com/bsiever/microbit-lowpower-utils) |  | Bluetooth | 255 | lowpower.cpp | Bluetooth, V1/V2 split, nRF registers, power |  | Sleep / low power for the micro:bit V2: configurable wake-up (buttons,… |
| 161 | [bsiever/microbit-pxt-blehid](https://github.com/bsiever/microbit-pxt-blehid) | ✓ | Bluetooth | 964 | AbsMouseReporter.cpp, AbsMouseReporter.h, GamepadReporter.cpp, GamepadReporter.h +18 more | 5x5 display, Bluetooth, String, callbacks, serial | HID (USB/BLE) | BLE HID Support |
| 162 | [bsiever/pxt-blelog](https://github.com/bsiever/pxt-blelog) |  | Bluetooth | 345 | BLELogService.cpp, BLELogService.h, blelog.cpp | Bluetooth, String, V1/V2 split, callbacks, flash/log, µs clock |  | Data Logger Bluetooth Service. micro:bit (V2) only. |
| 163 | [EmmetBrickHacker/pxt-microbit2-i2c-slave](https://github.com/EmmetBrickHacker/pxt-microbit2-i2c-slave) |  | Bluetooth | 36 | i2c_slave.cpp | Buffer, callbacks |  | Hardware-level I2C Slave extension for BBC micro:bit v2 (processor nRF… |
| 164 | [ggstephenlau/aspara-smart-grower](https://github.com/ggstephenlau/aspara-smart-grower) |  | Bluetooth | 779 | aspara-smart-grower-service.cpp, aspara-smart-grower-service.h, aspara-smart-grower.cpp, debug.h | Bluetooth, Buffer, String, callbacks, serial |  | The aspara micro:bit MakeCode extension, for micro:bit (V2) only. |
| 165 | [jp-96/pxt-ubit-virtualride](https://github.com/jp-96/pxt-ubit-virtualride) |  | Bluetooth | 1210 | VirtualRide.cpp, BLEFitnessMachineService.cpp, BLEFitnessMachineService.h, struct.h +3 more | Bluetooth, V1/V2 split, callbacks |  |  |
| 166 | [jp-rad/amq-pxt-accelmagiq-service](https://github.com/jp-rad/amq-pxt-accelmagiq-service) |  | Bluetooth | 148 | accelmagiq.service.cpp, AccelMagiQService.cpp, AccelMagiQService.h, AccelMagiQServiceBase.cpp +1 more | Bluetooth, V1/V2 split |  | A Simplified Analytic Attitude Determination Algorithm Using Accelerom… |
| 167 | [jp-rad/pxt-s3link-udk](https://github.com/jp-rad/pxt-s3link-udk) |  | Bluetooth | 312 | S3LinkUDK.cpp, S3LinkBLEService.cpp, S3LinkBLEService.h | 5x5 display, Bluetooth, String, V1/V2 split, callbacks, µs clock |  | S3Link micro:bit developer kit(UDK) for Scratchers. |
| 168 | [jp-rad/pxt-ubit-bladv](https://github.com/jp-rad/pxt-ubit-bladv) |  | Bluetooth | 191 | bladv.cpp, bladvlib.cpp, bladvlib.h | Bluetooth, String, V1/V2 split |  | Accumulate the Complete list of 16-bit Service UUIDs as an AD structur… |
| 169 | [jquepi/pxt-bluetooth-unsecure](https://github.com/jquepi/pxt-bluetooth-unsecure) |  | Bluetooth | 44 | extension.cpp, main.cpp | 5x5 display, Bluetooth, String, callbacks, motion sensors |  |  |
| 170 | [kshoji/pxt-bluetooth-gamepad](https://github.com/kshoji/pxt-bluetooth-gamepad) |  | Bluetooth | 361 | BluetoothGamepadService.cpp, BluetoothGamepadService.h, HIDBatteryService.h, HIDDeviceInformationService.h +2 more | Bluetooth, mbed-style API | HID (USB/BLE) | A Bluetooth Gamepad service |
| 171 | [kshoji/pxt-bluetooth-keyboard](https://github.com/kshoji/pxt-bluetooth-keyboard) |  | Bluetooth | 625 | BluetoothKeyboardService.cpp, BluetoothKeyboardService.h, USBHID_Types.h, keyboard.cpp | Bluetooth, String, mbed-style API | HID (USB/BLE) | A Bluetooth Keyboard service |
| 172 | [kshoji/pxt-bluetooth-mouse](https://github.com/kshoji/pxt-bluetooth-mouse) |  | Bluetooth | 273 | BluetoothMouseService.cpp, BluetoothMouseService.h, USBHID_Types.h, mouse.cpp | Bluetooth, String, mbed-style API | HID (USB/BLE) | A Bluetooth Mouse service |
| 173 | [laboratoryforplayfulcomputation/pxt-blockytalkyble](https://github.com/laboratoryforplayfulcomputation/pxt-blockytalkyble) | ✓ | Bluetooth | 119 | KeyValueService.cpp, KeyValueService.h, extension.cpp | Bluetooth, Buffer, String |  | A key-value pair Bluetooth service for BlockyTalky |
| 174 | [letssteam/pxt-magnetics-microbit](https://github.com/letssteam/pxt-magnetics-microbit) |  | Bluetooth | 371 | AdvertisingReport.cpp, AdvertisingReport.h, BLEAddress.h, BLEAdvertising.cpp +3 more | 5x5 display, Bluetooth, C++ std, String |  | Magnetics project |
| 175 | [mdrosiadis/pxt-MicroLab-Stick](https://github.com/mdrosiadis/pxt-MicroLab-Stick) |  | Bluetooth | 130 | MicrolabStickControllerService.cpp, MicrolabStickControllerService.h, microlabstick.cpp | Bluetooth, V1/V2 split, callbacks |  | Provides a Service to be used with MicroLab Stick |
| 176 | [microbit-more/pxt-mbit-more-v2](https://github.com/microbit-more/pxt-mbit-more-v2) |  | Bluetooth | 1442 | MbitMore.cpp, MbitMoreCommon.h, MbitMoreDevice.cpp, MbitMoreDevice.h +6 more | 5x5 display, Bluetooth, String, V1/V2 split, audio pipeline, callbacks, flash/log, motion sensors, pin events, serial |  |  |
| 177 | [microsoft/pxt-bluedot](https://github.com/microsoft/pxt-bluedot) |  | Bluetooth | 111 | BlueDotService.cpp, BlueDotService.h, extension.cpp | Bluetooth, callbacks |  |  |
| 178 | [microsoft/pxt-bluetooth-midi](https://github.com/microsoft/pxt-bluetooth-midi) | ✓ | Bluetooth | 106 | BluetoothMIDIService.cpp, BluetoothMIDIService.h, midi.cpp | Bluetooth, Buffer |  | A Bluetooth MIDI service |
| 179 | [microsoft/pxt-bluetooth-temperature-sensor](https://github.com/microsoft/pxt-bluetooth-temperature-sensor) | ✓ | Bluetooth | 90 | TemperatureSensorService.cpp, TemperatureSensorService.h, extension.cpp | Bluetooth, callbacks |  | A Bluetooth service to expose a temperature reading. |
| 180 | [orklann/bluetooth-gamepad-aaron](https://github.com/orklann/bluetooth-gamepad-aaron) |  | Bluetooth | 362 | BluetoothGamepadService.cpp, BluetoothGamepadService.h, HIDBatteryService.h, HIDDeviceInformationService.h +2 more | Bluetooth, mbed-style API | HID (USB/BLE) | A Bluetooth Gamepad service |
| 181 | [pizayanz/pxt-linebeacon](https://github.com/pizayanz/pxt-linebeacon) | ✓ | Bluetooth | 190 | LineBeaconService.cpp, LineBeaconService.h, linebeacon.cpp | 5x5 display, Bluetooth, String, V1/V2 split |  | LINE Beacon |
| 182 | [ruthsarian/pxt-swge-beacon](https://github.com/ruthsarian/pxt-swge-beacon) |  | Bluetooth | 140 | SwgeBeacon.cpp, SwgeBeaconService.cpp, SwgeBeaconService.h | Bluetooth, C++ std, String |  | Advertise SWGE Beacons with the micro:bit. |
| 183 | [samelhusseini/pxt-goosci](https://github.com/samelhusseini/pxt-goosci) |  | Bluetooth | 90 | TemperatureSensorService.cpp, TemperatureSensorService.h, extension.cpp | Bluetooth, callbacks |  | A Bluetooth service to expose a temperature reading. |
| 184 | [finneyj/energy-in-schools](https://github.com/finneyj/energy-in-schools) |  | Displays | 865 | CarbonService.cpp, CarbonService.h, EnergyService.cpp, EnergyService.h +19 more | 5x5 display, String, V1/V2 split, motion sensors, pin events, radio, serial |  | Energy in Schools |
| 185 | [Company-of-Things/pxt-deploii](https://github.com/Company-of-Things/pxt-deploii) |  | IR remote | 3464 | cmp.c, cmp.h, deploii.cpp, deploii_config.h +6 more | Bluetooth, Buffer, String, V1/V2 split, callbacks, serial |  | Connect your micro:bit to Deploii (deploii.no) over Bluetooth |
| 186 | [hensonm1/intercept-jd](https://github.com/hensonm1/intercept-jd) |  | LED strips | 865 | adc.cpp, adc.h, gpio.cpp, gpio.h +12 more | I2C, busy-wait µs, callbacks, nRF registers, serial |  | Intercept GPIO to Jacdac |
| 187 | [RBilsland/pxt-meshradio](https://github.com/RBilsland/pxt-meshradio) |  | Radio/networking | 157 | meshRadio.cpp | Buffer, V1/V2 split, callbacks, radio |  | The mesh radio services |
| 188 | [robotgyms/pxt-robotpu](https://github.com/robotgyms/pxt-robotpu) | ✓ | Robots/motors | 213 | i2c.cpp, watchdog.cpp | Buffer, busy-wait µs, callbacks, interrupts, nRF registers, power |  | MakeCode extension (micro:bit (V2) only) for the advanced Robot PU API… |
| 189 | [jaustin/pxt-group-party](https://github.com/jaustin/pxt-group-party) |  | Utilities | 258 | parties.cpp | Buffer, C++ std, String, callbacks, radio |  |  |
| 190 | [jacdac/pxt-jacdac](https://github.com/jacdac/pxt-jacdac) | ✓ | Wi-Fi/IoT | 1518 | JacdacBLE.cpp, JacdacBLE.h, app.cpp, hw-esp32.c +10 more | Bluetooth, Buffer, V1/V2 split, busy-wait µs, callbacks, interrupts, nRF registers, pin events, µs clock | Jacdac | Jacdac for MakeCode |
| 191 | [jacdac/pxt-jacdac-test](https://github.com/jacdac/pxt-jacdac-test) | ✓ | Wi-Fi/IoT | 1518 | JacdacBLE.cpp, JacdacBLE.h, app.cpp, hw-esp32.c +10 more | Bluetooth, Buffer, V1/V2 split, busy-wait µs, callbacks, interrupts, nRF registers, pin events, µs clock | Jacdac | Jacdac for MakeCode |
| 192 | [lancaster-university/cloud-variables](https://github.com/lancaster-university/cloud-variables) |  | Wi-Fi/IoT | 54 | cloud-variables.cpp | String, callbacks, radio |  | The cloud variable IoT library |
| 193 | [lancaster-university/samsung-weather](https://github.com/lancaster-university/samsung-weather) |  | Wi-Fi/IoT | 22 | weather.cpp | String, radio |  | The weather IoT library |
| 194 | [League-Robotics/pxt-nezha-diffdrive](https://github.com/League-Robotics/pxt-nezha-diffdrive) |  | Wi-Fi/IoT | 9645 | config_fields.h, emit_queue.h, protocol.cpp, protocol.h +69 more | C++ std, I2C, String, V1/V2 split, assembly, busy-wait µs, callbacks, flash/log, interrupts, motion sensors, nRF registers, radio, serial, µs clock |  | Closed-loop differential drive for the Nezha brick: encoder-servoed wh… |
| 195 | [ubirch/pxt-ubirch](https://github.com/ubirch/pxt-ubirch) |  | Wi-Fi/IoT | 82 | ubirch.cpp | Bluetooth, String |  | ubirch NB-IoT Messaging |

<!-- survey-table:end -->

## 9. Sources

- Microsoft MakeCode: [`microsoft/pxt`](https://github.com/microsoft/pxt)
  (`pxtlib/cpp.ts`, `pxtlib/shared/extensioninfo.ts`, `pxtcompiler/emitter/`),
  [`microsoft/pxt-microbit`](https://github.com/microsoft/pxt-microbit)
  (`pxtarget.json`, `targetconfig.json`, `libs/core/pxt.h`)
- micro:bit MicroPython V2:
  [`microbit-foundation/micropython-microbit-v2`](https://github.com/microbit-foundation/micropython-microbit-v2)
  (`src/codal_app/codal.json`, `src/codal_app/main.cpp`, `src/codal_port/mpconfigport.h`,
  `src/codal_port/main.c`, `src/codal_port/filesystem.ld`, `.github/workflows/build.yml`)
- CODAL: [`lancaster-university/codal-microbit-v2`](https://github.com/lancaster-university/codal-microbit-v2)
  (`model/MicroBit.cpp`, `inc/compat/`)
- MicroPython: [`micropython/micropython`](https://github.com/micropython/micropython)
  (`py/mpconfig.h`, `py/persistentcode.c`, `tools/mpy_ld.py`, `mpy-cross/main.c`),
  [native modules](https://docs.micropython.org/en/latest/develop/natmod.html)
- Pybit: [`siyeenove/pxt_pybit`](https://github.com/siyeenove/pxt_pybit),
  [`siyeenove/M1C0001`](https://github.com/siyeenove/M1C0001)
- Compilers in the browser: [`@yowasp/clang`](https://www.npmjs.com/package/@yowasp/clang),
  [`@pybricks/mpy-cross-v6`](https://www.npmjs.com/package/@pybricks/mpy-cross-v6),
  [RFC: Building LLVM for WebAssembly](https://discourse.llvm.org/t/rfc-building-llvm-for-webassembly/79073)
- WebAssembly on microcontrollers: [`wasm2mpy`](https://github.com/vshymanskyy/wasm2mpy),
  [WAMR for ESP-IDF](https://components.espressif.com/components/espressif/wasm-micro-runtime),
  [Wasm3](https://github.com/wasm3/wasm3),
  [custom page sizes](https://github.com/WebAssembly/custom-page-sizes)
