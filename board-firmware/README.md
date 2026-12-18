# board-firmware — MicroPython + LVGL images for the SpotPear boards (WS7)

The ESP32 boards on one pinned tree: upstream MicroPython with the LVGL binding as a user C module. This branch is
the **1.30 preview**: MicroPython master at a pinned commit with ESP-IDF 6.1.1 and GCC esp-15.2.0 (see
[MicroPython master](#micropython-master-the-130-preview)); the released images are MicroPython 1.29.0 with ESP-IDF
5.5.1 ([MicroPython 1.29](#micropython-129)); until 2026-12-17 they were lv_micropython, MicroPython 1.24.1:

| Board | Directory | Chip | Panel | Status |
|---|---|---|---|---|
| `SPOTPEARC3` | `boards/SPOTPEARC3/` | ESP32-C3, 16 MB flash | ST7735 128×128 (`st77xx.py`) | rebuild of the shipped MiniTV image with the bootloader hook and pinned deps |
| `SPOTPEARS3AMOLED143` | `boards/SPOTPEARS3AMOLED143/` | ESP32-S3-PICO-1-N8R8 (8 MB flash, 8 MB octal PSRAM) | CO5300 466×466 AMOLED over QSPI (`cmodules/co5300` + `amoled.py`) | new port: display, touch, audio, battery, BLE direct mode, OTA — build-verified only |
| `SPOTPEARS3AIDOG` | `boards/SPOTPEARS3AIDOG/` | ESP32-S3 (16 MB flash, 8 MB octal PSRAM assumed, to verify) | SSD1306 or SH1106 128×64 mono OLED over I2C (`oled.py`, LVGL flushed to 1 bit) | **work in progress**: written before the dog arrived, build-verified and host-tested only; `make stage-`/`release-SPOTPEARS3AIDOG` refuse it (`WIP_BOARDS`). `../README.ESP32-S3-AI-Dog.md` |

Hardware facts for the AMOLED board: `docs/amoled-143c-hardware.md`. Plan context: `../docs/README.SpotPearPlan.md`
§2.4 (4–6), §3.5, §4.4, §6 (6–8).

## Layout

```
board-firmware/
  Makefile                  pinned build entry points (below)
  boards/SPOTPEARC3/        mpconfigboard.{h,cmake}, sdkconfig.c3usb, partitions.csv, manifest.py,
                            _boot.py, modules/{spotpear.py, st77xx.py, spotpear_board.py, ...}
  boards/SPOTPEARS3AMOLED143/
                            mpconfigboard.{h,cmake}, sdkconfig.board, partitions.csv, manifest.py,
                            _boot.py, modules/{spotpear.py, amoled.py, cst820.py, es8311.py, es7210.py,
                            battery.py, button.py, led.py, power.py, spotpear_board.py, ble_serial.py,
                            ota.py, flashbdev.py, inisetup.py}
  boards/SPOTPEARS3LCD128BOX/
                            the ESP32-S3-LCD-1.28-BOX (docs/design-lcd-128-box.md): mpconfigboard.{h,cmake},
                            sdkconfig.board (16 MB), partitions.csv, manifest.py, _boot.py (power hold, /sd),
                            modules/{spotpear.py, lcd128.py, cst820.py, es8311.py, battery.py, button.py,
                            led.py (WS2812), power.py, spotpear_board.py, ble_serial.py, ota.py, ...}
  boards/SPOTPEARS3AIDOG/    the ESP32-S3 AI Dog, work in progress (../README.ESP32-S3-AI-Dog.md): the BOX's build
                            files, _boot.py (no power hold, no SD), modules/{spotpear.py, oled.py (SSD1306/SH1106,
                            LVGL RGB565 thresholded to the OLED's pages), dog.py (four leg servos, poses, gait),
                            battery.py, power.py, button.py, spotpear_board.py, ble_serial.py, ota.py, ...}
  modules-common/           Python shared by the boards, symlinked into each modules/ and frozen by every
                            manifests: spotpear_draw.py (the canvas every drawing block paints into)
  cmodules/co5300/          user C module: esp_lcd_panel_io_spi in quad mode for the AMOLED
  cmodules/gc9a01/          user C module: esp_lcd_panel_io_spi (4-wire) for the 1.28 BOX's GC9A01A
  cmodules/spotpear_pdm/    user C module: the I2S PDM transmitter, sampled sound and sine tones on one pin (both images)
  cmodules/spotpear_adpcm/  user C module: IMA ADPCM block decoder + PCM gain for the sound files (both images)
  cmodules/spotpear_lvgl_iram/
                            LVGL's software renderer hot path in IRAM (a linker fragment), on the S3 boards
  cmodules/spotpear_codal/  the runtime for MakeCode extensions' C++ (CODAL-shaped headers in include/, C and C++),
                            its append-only function-table.txt (SpotPear ESP ABI 1) and spotpear_abi (the C3, the
                            S3 LCD BOX and the S3 AMOLED)
  tests/                    MicroPython test set (run-tests.sh, *.py + *.py.exp, fakes/)
  tools/gen_api.py          api.json + frozen spotpear_api.py from the board modules (ast)
  tools/check_api_compat.py append-only check between two api.json files
  tools/stage.py            copies images + api.json, writes firmware.json, updates the board manifest
  tools/serial_ready.py     puts the port back in the state the browser can read (after esptool)
  microbit/sources.json     the official MicroPython .hex files for the BBC micro:bit: address, size, sha256
  tools/stage_microbit.py   downloads and checks them, makes the universal hex, writes the provenance README
  tools/universal_hex.mjs   combines the two .hex files and checks the result against them
  tools/tests/              pytest for the tools
  hw-tests/                 checks on real boards before a release (run.sh <board> <suite>, through the board lock;
                            never flashes): hw-tests/README.md
  docs/                     hardware notes
```

The work tree is `../.tools/micropython` (git-ignored, ~2 GB with submodules; the LVGL binding is cloned into its
`user_modules/lv_binding_micropython`, where the manifests' `$(MPY_DIR)/user_modules/...` find it); `boards/*` are
symlinked into `ports/esp32/boards/` there. Generated (ignored) files under `boards/<BOARD>/`: `spotpear_version.h`,
`api.json` and `modules/spotpear_api.py` (both from `make api-<BOARD>`). Previous staged images go
to `.staged/` (ignored).

## Pinned versions

| What | Value |
|---|---|
| MicroPython | master at `483a622c44df09ef52c32381fddf0a32d605b9fd` (`v1.30.0-preview-503-g483a622c4`; `MICROPYTHON_BRANCH` / `MICROPYTHON_SHA`, `MICROPYTHON_TAG` empty; from github.com/micropython/micropython). The released images: `v1.29.0` = `0fd6c573ea815774668bbb16b8e197c8822368b2` |
| LVGL binding | master at `032dda4b7e8419702a4b9c4c8748a4d85d51be61` (`LV_BINDING_SHA`, github.com/lvgl/lv_binding_micropython, 2026-09-06; still LVGL v9.3.0), cloned into `user_modules/lv_binding_micropython`. It builds the same machine code as the released images' `f33add088fb69b41fd01f0a9e5f3424005bf04f2` (the commit lv_micropython 1.24.1 carried): its `LV_USE_ASSERT` and RGB565-default settings do not exist in LVGL 9.3, and its "enable optimizations" only adds the IDF's `-O2` that MicroPython already passes to user C modules. Both `patches/lv_binding/` patches still apply |
| ESP-IDF | `v6.1.1` (`ESP_IDF_TAG`) at `IDF_PATH` (default `~/TOOLS/esp/v6.1.1/esp-idf`) with its tools in `IDF_TOOLS_PATH` (default `~/TOOLS/esp/v6.1.1/tools`): GCC `esp-15.2.0_20251204` (`ESP_GCC_VERSION`, also for the header bundles), the Python env `idf6.1_py3.<n>_env`; see [ESP-IDF](#esp-idf). The released images: `v5.5.1`, GCC `esp-14.2.0_20241119` |
| Host build | GCC 16: `HOST_CFLAGS_EXTRA=-Wno-unterminated-string-initialization` (new -Werror warning in `py/emitinline*.c`) |
| Parallel jobs | `JOBS` (default: the core count, at most 6). idf.py has no option for it, so the esp32 targets put `tools/ninja-jobs/ninja` first on `PATH`, which runs the real ninja with `-j $JOBS` |

`make check-idf` refuses to build if `IDF_PATH` is not exactly at the tag; `make pin` checks both SHAs, and the tag when
`MICROPYTHON_TAG` names one. A pin on a branch (`MICROPYTHON_TAG` empty) fetches the commit by its SHA, one commit
deep in a shallow clone (CI clones the branch with `--depth 1`).
The 1.24.1 images (release `cc2a7b7c11` and before) came from lv_micropython `acfeb7b7ead9eedc636d2d82c8a8d9908ea5ffac`
with ESP-IDF 5.2.2 and the 1.24.1 patch set (git history of `patches/`).

### ESP-IDF

Each ESP-IDF version gets a folder of its own, with its tools (compilers, Python env) inside it rather than in the
shared `~/.espressif`: an IDF's `install.sh` rewrites the Python constraints file in its tools folder, which broke
the IDF 5.5.1 environment when 6.1.1 was installed next to it there. To install 6.1.1 where the Makefile looks:

```
mkdir -p ~/TOOLS/esp/v6.1.1 && cd ~/TOOLS/esp/v6.1.1
git clone -b v6.1.1 --depth 1 --recursive --shallow-submodules https://github.com/espressif/esp-idf.git
IDF_TOOLS_PATH=~/TOOLS/esp/v6.1.1/tools ./esp-idf/install.sh esp32c3,esp32s3
IDF_TOOLS_PATH=~/TOOLS/esp/v6.1.1/tools python3 ./esp-idf/tools/idf_tools.py install cmake   # optional, see below
```

`IDF_PYTHON_ENV_PATH` is then found in `IDF_TOOLS_PATH/python_env`. IDF 6.1's `install.sh` installs no CMake;
`CMAKE_BIN` takes the one in `IDF_TOOLS_PATH/tools/cmake` if there is one, otherwise one an IDF 5.5 install left in
`~/.espressif/tools/cmake` (3.30.2 builds 6.1.1); give `CMAKE_BIN` for any other. An IDF somewhere else is a matter of
overrides, for example the copy used on the development machine:

```
make build-SPOTPEARC3 IDF_PATH=~/.cache/spotpear/idf/v6.1.1 IDF_TOOLS_PATH=~/.cache/spotpear/idf/tools-v6.1.1
```

(`ESP_IDF_ROOT=<dir>` moves both defaults at once when the layout is `<dir>/esp-idf` and `<dir>/tools`.)

### Patches to the pinned trees

`patches/*.patch` apply to the MicroPython tree, `patches/lv_binding/*.patch` to the LVGL binding, once, by `make patch`
(idempotent: each patch is skipped when `git apply --check -R` says it is already in). `link-boards`, and so every
build, depends on it. Each file starts with a few lines on why it exists; "1.24.1 set" gives its number before 1.29.

| Patch | Why |
|---|---|
| `0001-esp32-lvgl-forget-state-on-soft-reset.patch` (1.24.1 set: 0001) | LVGL allocates on the MicroPython heap (`LV_STDLIB_MICROPYTHON`). After a soft reboot `lv_is_initialized()` is still true while every display, screen and callback is garbage, and the next `init_display()` faults (`Guru Meditation Error: Load access fault`, reproduced on the C3 on every soft reboot after the display was used, which is what an upload does). `ports/esp32/main.c` zeroes LVGL's globals before `gc_sweep_all()`. |
| `0002-esp32-spotpear-pdm-soft-reset.patch` (0003) | `ports/esp32/main.c` calls `spotpear_pdm_soft_reset()` in the soft-reset teardown (next to `machine_pwm_deinit_all()`): the PDM output's I2S channel and its ISR outlived the reset and the handler root pointer (not cleared by `mp_init`) pointed into the swept heap, so the first DMA callback of the next upload printed garbage into the REPL stream or rebooted the board (seen by the user 2026-09-10 uploading a second sound program). |
| `0003-esp32-usb-serial-jtag-drain.patch` (0004; not upstream in 1.29, worth offering) | `ports/esp32/usb_serial_jtag.c`: a packet that reaches the USB-Serial-JTAG in the first ~0.45 s after a reset (the editor probing a board it has just reset, a host write left pending) sat in the RX FIFO with its interrupt already cleared; nothing ever read it, the peripheral NAKed every later packet and the board was deaf until a bootloader round trip. `usb_serial_jtag_init()` drains the FIFO once the interrupt is armed. The ISR also reads a packet when the 260-byte stdin ring buffer is full (a program that never reads stdin while the host keeps sending): the interrupt character still counts, the other bytes are dropped, so Ctrl-C always stops a program (measured on the C3 2026-09-10, TODO 74). |
| `0005-esp32-dupterm-before-heap-sweep.patch` (new) | `ports/esp32/main.c` empties the `os.dupterm()` slots at the start of the soft-reset teardown. The S3 boards attach BLE serial (`ble_serial.py`, a Python stream object on the heap) with `os.dupterm()` in `_boot.py`; the `MPY: soft reboot` line is written after `gc_sweep_all()`, through the freed object. 1.24.1 had the same order and got away with it (the freed block still held the object); on 1.29 the S3 LCD BOX panicked (`LoadProhibited` in `mp_os_dupterm_tx_strn`) on the soft reset of most uploads from the editor, which then timed out (found 2026-12-17). A candidate for upstream. |
| `0007-spotpear-native-table-and-soft-reset-hook.patch` (new) | `py/persistentcode.c` and `ports/esp32/main.c` for `cmodules/spotpear_codal`. A board that defines `MICROPY_PORT_NATIVE_RELOC` gets the `.mpy` loader's relocation ops from `MICROPY_PORT_NATIVE_RELOC_FIRST_OP` on: 125 checks the module's SpotPear ESP ABI, and 126 adds the address of a function-table entry. 1.29 and master use ops 0 to 8 and 9+n, so these are free (master's `py/persistentcode.c`, `nativeglue.h` and
`dynruntime.h` are unchanged since 1.29; the patch applies as it is). A board that defines `MICROPY_PORT_SOFT_RESET_HOOK` has it called before the heap is swept, which stops the runtime's timers and pin interrupts and frees what modules allocated. Boards that define neither build as before. Ours only. |
| `lv_binding/0001-lv_conf-spotpear-fonts.patch` (0002) | The font set of the images in the binding's `lv_conf.h` (docs/design-display-drawing.md, decision 11): Montserrat 14/16 (4 bpp) off, UNSCII 8/16 on, `LV_FONT_CUSTOM_DECLARE` for the three fonts of `cmodules/spotpear_fonts/`, `LV_FONT_DEFAULT` = our 2-bit Montserrat 14. |
| `lv_binding/0002-gen_mpy-micropython-1.29-int-to-bytes.patch` (new) | `gen/gen_mpy.py`: MicroPython 1.29 replaced `mp_obj_int_to_bytes_impl()` with `mp_obj_int_to_bytes()` (other argument order, signed and overflow flags); the generated `mp_obj_get_ull()` calls the one the MicroPython version has. |

Dropped with master, because upstream has them now (the numbers of the other patches are kept):

| 1.29 patch | Upstream |
|---|---|
| `0004-esp32-machine-i2s-mck` (`machine.I2S(..., mck=Pin(n))` for the ES8311's MCLK) | `682e3f1` "esp32: Allow I2S pins to be None": `MICROPY_PY_MACHINE_I2S_MCK` on, `mck` passed to the driver |
| `0006-esp32-machine-timer-repr-mode` (`Timer` printed the two modes swapped) | `997044d` "esp32/timer: Fix mode print" |

Dropped with 1.29, because upstream has them now:

| 1.24.1 patch | Upstream |
|---|---|
| `0006-esp32-sdcard-sdmode-gpio-matrix-pins` | `machine.SDCard(..., cmd=, data=)` since 1.25; the BOX's `_boot.py` call is unchanged |
| `0007-esp32-machine-timer-virtual-timers` | `Timer(-1)` on `esp_timer` (micropython#19163, merged 2026-07-15, instead of the user's #18263): each virtual timer its own, microsecond resolution, deleted by its finaliser on a soft reset; `value()` gives the time elapsed, not left (we do not call it) |
| `0008-esp32-user-c-modules-idf-compile-options` | since 1.28 (`e8a3ee034`): LVGL, the binding and `cmodules/*` build with the IDF's options (`-O2`, `-ffunction-sections`) |

What lv_micropython added to upstream is now in our files: the binding as a user C module (each
`mpconfigboard.cmake` appends `user_modules/lv_binding_micropython/micropython.cmake`) and its three settings
(`MICROPY_ENABLE_SCHEDULER`, `MICROPY_MODULE_BUILTIN_INIT`, `MICROPY_PY_SYS_SETTRACE 0`) in each `mpconfigboard.h`.
Its bigger default partition tables do not matter: every board has its own `partitions.csv`.

### MicroPython master (the 1.30 preview)

A preview branch, not staged or released (the board manifests stay on `3c7260c556`): MicroPython master at
`483a622c44` (`os.uname().release` `1.30.0-preview`, `sys.implementation.version` `(1, 30, 0, 'preview')`) with ESP-IDF
6.1.1 and GCC esp-15.2.0, and the board changes the IDF measurement found worth keeping. Built and tested
2026-12-17 as `2ff062aa04`.

- **Same `.mpy` format and native ABI.** `sys.implementation._mpy` is `12038` (`0x2F06`) on the C3 and `11014`
  (`0x2B06`) on the BOX, as on 1.29 and 1.24.1. `py/persistentcode.c`, `nativeglue.h`, `dynruntime.h`,
  `makeqstrdata.py`'s static qstrs and `tools/mpy_ld.py` are unchanged since 1.29, so `@spotpear/native-build`, patch
  0007 and SpotPear ESP ABI 1 (190 entries) carry over as they are: `make headers-<BOARD>` from this tree and GCC
  15.2 writes firmware descriptions equal to the committed `spotpear-esp32{c3,s3}-abi1.json`, and every module of
  `hw-tests/natmods` rebuilds byte for byte with the new header bundles. Master's `mpy-cross` differs from 1.29's
  only in the names of arguments without one (`MP_QSTRnull` instead of `*`, for PEP 570 positional-only parameters,
  which it also compiles); 1.29's files load on master and the other way round (checked on the unix port), so the
  editor keeps compiling for these boards with `@spotpear/mpy-cross` 1.29 (`compileTarget()` gives 1.29 for 1.29
  and later) and there is no master build in the package.
- **Newlib, not picolibc.** IDF 6 links picolibc by default; each board's sdkconfig selects newlib
  (`CONFIG_LIBC_NEWLIB=y`): the function table hands newlib's functions to native modules compiled against newlib's
  headers, and picolibc's `putc()` macro breaks `MicroBit.h`. The IDF measurement found newlib costs the C3 about
  20 KB of flash and no speed.
- **C3: FreeRTOS in IRAM** (`CONFIG_FREERTOS_IN_IRAM=y`; IDF 6 puts it in flash, which made the 24-widget redraw
  ~7 % slower).
- **S3 boards: LVGL's renderer hot path in IRAM** (`cmodules/spotpear_lvgl_iram`, ~20 KB of internal RAM): the
  BOX renders the 24 widgets in 21.7 ms instead of 30.0 (without the flush). The AMOLED includes it too (built
  only; its static internal RAM is then the BOX's).
- `_boot.py` still runs: master runs the frozen `MICROPY_BOARD_FROZEN_BOOT_FILE`, `_boot.py` by default (0c9b385).
- The boards' IDF 5.2.2 bootloader boots the IDF 6.1 app (app partition only written, as below).

Sizes (`hw-tests/sizes.py`; static RAM from `esp_idf_size`, `.text` = code in IRAM):

| Board | 1.29 + IDF 5.5.1 (`3c7260c556`) | master + IDF 6.1.1 (`2ff062aa04`) |
|---|---|---|
| C3: image, free in the 3 MB slot | 2,826,048 B, 319,680 B | 2,863,632 B, 282,096 B |
| C3: static DRAM (IRAM `.text` / `.bss` / `.data`) | 148,540 B (102,212 / 32,872 / 13,456) | 145,792 B (98,000 / 34,224 / 13,568) |
| BOX: image, free in the 4 MB slot | 2,618,688 B, 1,575,616 B | 2,727,600 B, 1,466,704 B |
| BOX: static DIRAM (IRAM `.text` / `.bss` / `.data`) | 169,079 B (114,619 / 31,808 / 21,624) | 181,215 B (125,455 / 33,168 / 21,564) |
| AMOLED: image, free in the 3 MB slot | 2,623,872 B, 521,856 B | 2,732,752 B, 412,976 B (2,731,584 B without the LVGL IRAM module) |
| AMOLED: static DIRAM | 169,079 B | 181,215 B (161,115 B without the LVGL IRAM module) |

On the boards (`hw-tests/run.sh <board> all`, the master image written to the running app slot and the release
image put back afterwards): every `info`, `abi` and `natmod` check passed on both (C3 61 of 61; BOX 58 of 60,
the two failures being the internal RAM the LVGL IRAM module takes, against `reference.json`'s 10 %), the boards'
files unchanged. Bench, the release `3c7260c556` measured the same evening first:

| | C3 `3c7260c556` | C3 master | BOX `3c7260c556` | BOX master |
|---|---|---|---|---|
| full redraw, 24 widgets | 100.7 ms | 105.3–105.6 ms | 64.5 ms | 54.9–56.7 ms |
| full redraw, arc | 32.4 ms | 30.3–32.6 ms | 38.9 ms | 39.0 ms |
| split: 24 widgets without the flush | 86.2 ms | 90.7 ms | 30.5 ms | 21.7 ms |
| Python loop, 100k (`bench.py`) | 2,235 ms | 1,881 ms | 2,354 ms | 1,643 ms |
| heap after boot | 105,008 B | 103,968–104,000 B | 8,152,608 B | 8,151,872 B |
| IDF internal free after boot | 81,044 B | 81,388 B | 132,855 B | 117,355 B |
| C3: memcpy 8 KB (`dst[:] = src`) | 0.492 ms | 0.045 ms | | |
| BOX: `Meow.wav` played | | | | 914 ms |

Master's Python is 16 % (C3) and 30 % (BOX) faster. The C3 draws 4–5 % slower than on 1.29/IDF 5.5.1 even with
FreeRTOS back in IRAM (the render part, not the SPI flush, which is faster); the BOX draws 12–15 % faster with the
renderer in IRAM, for 15.5 KB less internal heap.

### MicroPython 1.29

Moved on 2026-12-17 (TODO 112). For the boards and the editor:

- **Same `.mpy` format** (6.3): `sys.implementation._mpy` is `0x2F06` on the C3 (rv32imc), `0x2B06` on the S3
  boards (xtensawin), as on 1.24.1. Native modules built for 1.24.1 (`tools/makecode-import/esp/build_natmod.py`)
  load and run unchanged. The editor compiles pack drivers with the mpy-cross of the board's own MicroPython
  (`@spotpear/mpy-cross` has 1.18, 1.24 and 1.29; device-link's `readMpyFormat` reports `sys.implementation.version`
  with the format, and the VM picks 1.29 for 1.29 and later, 1.24 for older ESP32 firmware).
- `os.uname().release` and `spotpear_board.info()["micropython"]` say `1.29.0`; `os.uname().version` is
  `v1.29.0-dirty on <date>` (the patched tree), which `info()["built"]` still reads. The API version is unchanged.
- Board configuration: `sdkconfig.spiram_sx` became `sdkconfig.spiram_quad` (the S3 boards list it before
  `sdkconfig.spiram_oct` as before); `SDKCONFIG_IDF_VERSION_SPECIFIC` is gone. The builds warn about two kconfig
  symbols upstream sets for newer IDFs (`BT_NIMBLE_STATIC_TO_DYNAMIC`, `XTAL_FREQ_AUTO`); harmless.
- 1.29 freezes a Python `machine` wrapper (`machine.Counter` / `machine.Encoder` on PCNT) through the port's
  manifest; our manifests do not include that one, so `machine` stays the built-in module and those two classes are
  not in our images.
- App-only updates boot under the ESP-IDF 5.2.2 bootloader already on a board (checked on the C3 MiniTV and the
  S3 LCD BOX); a full flash from the editor writes the 5.5.1 bootloader with the image.

**C3: `-O2`, not `-Os`.** Upstream builds RISC-V boards with `-Os` (`boards/sdkconfig.riscv`); our C3 board does not
include it. Measured on the C3 MiniTV with the same bench (`full redraw` = 20 frames of `lv.refr_now()` after
`invalidate()`, Python = `for i in range(100000): s += i*i`; 1.24.1 + 0008 is the dev image `6b74dcd4b1`, 1.29
ranges are two to three runs of the dev images and of the final sources, staged as `4e19a2042b`):

| C3 MiniTV | 1.24.1 + 0008 (`-O2`) | 1.29 `-O2` (chosen) | 1.29 `-Os` |
|---|---|---|---|
| image (3 MB app partition) | 2,637,584 (508 KB free) | 2,779,984 (366 KB free) | 2,384,048 (762 KB free) |
| redraw, 24 widgets | 102.8 ms | 103–106 ms | 110.4 ms |
| redraw, one arc | 30.3 ms | 32–33 ms | 36–38 ms |
| Python loop, 100k | 2,889 ms | 2,236–2,244 ms | 2,931 ms |
| heap free after the bench | 79,360 | 74,112–74,208 | 73,000 |

`-Os` saves 396 KB we do not need yet and gives back the whole Python speed-up of 1.29 (30 % slower than `-O2`).
`make build-SPOTPEARC3 CMAKE_ARGS=-DSPOTPEAR_OPT_SIZE=1 BUILD=build-SPOTPEARC3-Os` builds the small one. The C3 has
5.2 KB less heap than on 1.24.1 (static RAM of the newer MicroPython and IDF).

| S3 LCD BOX | 1.24.1 + 0008 | 1.29 |
|---|---|---|
| image (4 MB OTA slots) | 2,480,848 | 2,583,040 |
| redraw, 24 widgets | 64.5 ms | 57–60 ms |
| redraw, one arc | 40.9 ms | 41.4–41.6 ms |
| Python loop, 100k | 2,617 ms | 2,354–2,576 ms |
| heap free after the bench | 8,085,408 | 8,075,264–8,085,392 |
| `Meow.wav` played | 902 ms | 903–944 ms |

S3 AMOLED: 2,457,360 → 2,588,224 bytes (3 MB OTA slots); built only, the board was not connected.

Checked on the C3 MiniTV and the S3 LCD BOX with the 1.29 images (2026-12-17): board info and API version,
drawing, LVGL redraw, a sound (BOX), Ctrl-C out of a drawing loop (0.2 s, REPL answers), two virtual timers and a
one-shot at once, `machine.I2S(mck=)` (BOX), native `.mpy` modules (`features0` / `features1`, rv32imc and
xtensawin), and uploads through the editor's path from Node (the VM's Web Serial link socket, device-link and the
1.29 mpy-cross wasm): a generated program plus a pack driver compiled to `.mpy`, repeated on each board.
Not checked: the SD card (no card answered in the BOX: `ESP_ERR_TIMEOUT` from `SDCard()`, which is what an empty
slot gives), BLE direct mode from a browser, OTA, the AMOLED.

If a build stops at the link with `undefined reference to mp_module_lvgl` / `mp_lv_roots`, the binding's generated
`build-<BOARD>/lv_mp.c` is empty: delete that file and build again. The cause is the binding's `micropython.cmake`,
which runs `file(WRITE ${LV_MP} "")` on every CMake reconfigure (for example after a cmake file changes); the empty
file is then newer than its inputs, so ninja never makes it again.

**MakeCode C++ (SpotPear ESP ABI 1).** `cmodules/spotpear_codal` and patch 0007 let the C++ of an imported
MakeCode extension run as a native module (README.MakeCode.md, section 5.10).
- The images say `(SpotPear ESP ABI 1)` at the end of `os.uname().machine`, and `import spotpear_abi` gives
  `ABI`, `COUNT` and `ARCH`.
- `function-table.txt` is append-only. Adding entries keeps the ABI. Removing or reordering entries needs a new
  ABI. CI checks it (`tools/check-function-tables.sh`) against `function-table.baseline.txt`, the table as of the
  last firmware release: copy `function-table.txt` over the baseline when the firmware is released.
- `make pxt-headers` fetches MakeCode's `pxt.h` and the headers it includes, checked by sha256, into
  `../.tools/pxt-headers`. `link-boards` depends on it.

The runtime's cost:
- **C3:** the application grows from 2,779,984 to 2,826,112 bytes, leaving 319,616 free in the 3 MB partition.
  The runtime is 13.4 KB of code and 3.7 KB of constant data, with 1.9 KB of RAM. The rest is the libc, libm and
  libstdc++ functions the table keeps.
- **S3 LCD BOX:** 2,583,040 → 2,618,752 bytes.
- With the LED matrix and buttons (2026-12-19): C3 2,878,368 → 2,891,008 bytes (254,720 free), S3 LCD BOX
  2,740,704 → 2,752,352; 592 bytes more static RAM on each.

Behaviour on the boards:
- The micro:bit's pin Pn is `spotpear.PIN_MAP[n]`, looked up once per pin until a soft reset.
- The BOX has no default I2C, so an extension's `uBit.i2c` raises "I2C #1 is not enabled" until
  `spotpear_engines.enable_i2c(1, sda, scl)` runs. On the C3, I2C #1 is IO6/IO7.
- The display path: after a soft reset, the BOX's `init_display()` resets the board by design. Test the display
  after a hard reset (`mpremote resume exec`).

The micro:bit's LED matrix and buttons (`spotpear_display.cpp`, `spotpear_buttons.c`, `modules-common/
spotpear_microbit.py`; README.MakeCode.md, log entry "the LED matrix on the ESP32 boards' screens"):
- An extension's first display call (scroll, print, animate, a pixel, an image, the brightness) brings up the
  screen if the program has not, and puts a 5x5 grid of square LEDs on LVGL's top layer: its own objects,
  above the canvas, the sprites and the shapes, never drawn into them. Unlit LEDs are black, lit ones red or
  white at the brightness. It stays until the program ends; `disable()` hides it, `clear()` turns the LEDs
  off. Large and centred, or small at the top right; inside the circle on the BOX and the AMOLED. An LVGL
  timer in the 25 Hz loop (`LOOP_MS`) steps CODAL's animations; blocking calls run the scheduler while they
  wait.
- Buttons: A and B are the C3's K1 and K2 (`spotpear._CODAL_BUTTONS`); on the BOX and the AMOLED A is BOOT, and
  B and the touch logo are the touch screen (`_touch.last`, read in LVGL's loop). An `esp_timer` polls them
  every 6 ms, with CODAL's debounce and events. `MicroBitButton` on a pin uses the same poll.
- Board settings live in NVS (namespace `spotpear`) through `spotpear_settings.set/get/reset`: `matrix-size`
  (`full`, `corner`), `matrix-color` (`red`, `white`), `button-b` (`touch`, `none`). The editor stores them
  at every upload (the manifests' `settings`); the firmware reads them when the grid or the buttons start.
- Tests: `tests/c3_microbit_matrix.py`, `box_microbit_matrix.py`, `amoled_microbit_matrix.py` (the fake
  `lvgl` has `layer_top()` and timers, the fake `esp32` has `NVS`); the C++ runs on the host in
  `@spotpear/native-build`'s `codal-host.test.ts` (`display-esp.cpp`).

If a cmake reconfigure leaves `build-<BOARD>/lv_mp.c` empty, delete it (and its `.pp`/`.json`) and build again.
After a qstr change in a user C module, also delete `frozen_content.c`.

**Next update.** Change `MICROPYTHON_TAG` / `MICROPYTHON_SHA` (and `LV_BINDING_SHA` / `ESP_IDF_TAG` if needed),
`make mrproper setup`, re-make each patch against the new tree (drop the ones upstream took), then `make test`, the
three builds, the bench on the boards, stage, and a release; add the new version to `@spotpear/mpy-cross`
(`scripts/build-wasm.sh`) and to the VM's `compileTarget()` if its `.mpy` output changes.

## Commands

```
make setup                        # clone + pin MicroPython and the LVGL binding, apply patches/, build mpy-cross
make unix                         # host micropython (ports/unix, standard variant) for the tests; MicroPython only
make test                         # tools pytest + tests/run-tests.sh (53 board tests) + upstream tests/basics
make test-board                   # the same without the tools pytest (what CI's board-firmware job runs)
make api-SPOTPEARC3               # boards/SPOTPEARC3/{api.json, modules/spotpear_api.py} (build-* does this first)
make check-api                    # committed api.json == fresh generation, append-only vs the committed one
make build-SPOTPEARC3             # -> .tools/micropython/ports/esp32/build-SPOTPEARC3/
make build-SPOTPEARS3AMOLED143
make build-SPOTPEARS3AIDOG        # the AI Dog (work in progress): builds; stage-/release-SPOTPEARS3AIDOG refuse it
make deploy-<BOARD> PORT=/dev/ttyACM0
make monitor-<BOARD> PORT=/dev/ttyACM0
make erase-<BOARD>  PORT=...
make headers-<BOARD>              # the header bundle MakeCode extension C++ is compiled against for the board (see below)
make stage-<BOARD>                # copy images + header bundle + api.json + firmware.json into the GUI (see below)
make release-<BOARD> [DRY_RUN=1]  # publish the staged images as GitHub release firmware.release (see below)
make clean / make mrproper        # drop build dirs / drop the whole work tree
```

Each `build-<BOARD>` first writes `boards/<BOARD>/spotpear_version.h` with
`#define SPOTPEAR_FW_VERSION "<git rev-parse --short=10 HEAD>"` (only when it changes), which
`mpconfigboard.h` folds into `MICROPY_HW_BOARD_NAME` as `"... (version <sha>)"`. The editor compares
that part of the banner (`os.uname().machine`) with `firmware.json`.

The images carry no build time: each board's sdkconfig fragment sets `CONFIG_APP_COMPILE_TIME_DATE=n` and
`CONFIG_BOOTLOADER_COMPILE_TIME_DATE=n`, so the app's and the bootloader's description structures have empty time
and date fields. What is left is MicroPython's build date in the banner (`MICROPY_BUILD_DATE`, a date only) and
the version strings Espressif's prebuilt libraries carry with their own build times (`libphy.a` and `libbtbb.a` of
`components/esp_phy/lib/<chip>`, e.g. `15:36:21 Mar  3 2025`), which are not ours to change.

`stage-<BOARD>` copies `bootloader.bin`, `partition-table.bin`, `micropython.bin` (plus any other
image in the build's `flasher_args.json`, e.g. `ota_data_initial.bin`) into a folder per version in
`@spotpear/boards` (`../openblocks/packages/spotpear-boards/boards/<board-id>/firmware/<version>/`, under the
folder the editor serves as `static/boards/<board-id>/`; ignored by git: images are published as GitHub releases,
docs/design-repo-migration.md 4-7), writes `firmware.json` there, copies the
board's `api.json` next to the manifest, and sets `firmware.version`, `firmware.built` (the image's MicroPython
build date, read from the banner string in `micropython.bin`; the board reports the same date in
`info()["built"]`), `firmware.apiVersion`, the
flash settings of the build, `firmware.images` (each with its `size` and `sha256`: the editor refuses a download
that does not match, before it touches the board) and `firmware.release` (`fw-<board id>-<api>-<version>`) in that
board's `manifest.json` (every other key is left alone; the file keeps its prettier formatting). A manifest that
reuses the board's images through `../<board-id>/firmware/` (example-blink) gets the same firmware section
(`--shared-by`):

```json
{"version": "0399752360", "apiVersion": "1.0.0", "board": "SPOTPEARC3", "chip": "esp32c3",
 "flashSize": "16MB", "flashMode": "dio", "flashFreq": "80m",
 "images": [{"name": "bootloader.bin", "addr": 0, "url": "firmware/0399752360/bootloader.bin", "size": 17376,
             "sha256": "…"}, ...]}
```

Board ids: `SPOTPEARC3` → `spotpear-c3-minitv-144`, `SPOTPEARS3AMOLED143` → `spotpear-s3-amoled-143`.
The version in the descriptor is read out of `micropython.bin` (the HEAD at build time); the stager
warns if HEAD has moved since, and if `api.json` is newer than the image (rebuild). Images of a
different version already in the board folder (another version's folder, or the flat `firmware/*.bin` layout of
before) are moved to `board-firmware/.staged/<BOARD>/previous-<version>/` (with a copy of the manifest and
api.json of that version) first; nothing is deleted and nothing old stays inside the boards package.

`headers-<BOARD>` makes the board's header bundle, `spotpear-esp32c3-abi1.headers.tar.gz` for the C3 and
`spotpear-esp32s3-abi1.headers.tar.gz` for the S3 boards (README.MakeCode.md 5.10): `@spotpear/native-build`'s
`scripts/make-esp.ts` in table mode over this tree, `cmodules/spotpear_codal` and its `function-table.txt`, the
compatibility layer shared with the micro:bit (`compat/`), MakeCode's
`pxt.h` (`make pxt-headers`), the ESP-IDF GCC's headers (`ESP_GCC_VERSION`), clang.wasm's resource headers
(`CLANG_HEADERS_riscv`, `CLANG_HEADERS_xtensa`) and the chip's compiler-rt builtins (`BUILTINS_DIR`), into the build
folder. The tar entries have mtime 0 and the gzip header no time, so the same inputs give the same bytes. The
firmware description it writes next to it must equal the editor's copy in `@spotpear/native-build/firmware/`, or the
target fails. `stage-<BOARD>` runs it, puts the bundle next to the images (the editor fetches it from there, checked
against the `SHA256SUMS` of the release) and names it in `firmware.json` (`headers`: file, size, sha256); it refuses
a bundle that carries a file time.

**Work-in-progress boards.** `WIP_BOARDS` (today `SPOTPEARS3AIDOG`, the AI Dog, written before it arrived) lists
the boards whose image has never run on the hardware. `stage-<BOARD>` and `release-<BOARD>` stop with a message for
them (the `wip-check-<BOARD>` prerequisite), so no untested image reaches the editor's board folder, a manifest's
`firmware` block or a GitHub release; `ALLOW_WIP=1` overrides it on the day the board is being brought up. Building,
`api-<BOARD>`, `check-api` and the host tests work as for every board, and the editor's manifest of such a board has
`"status": "wip"` and no `firmware` block (`../openblocks/packages/spotpear-boards/README.md`, "Work-in-progress
boards"). `site_firmware.py` skips a manifest without `firmware.release`, so the site's deploy downloads nothing for
it. When the board has been tested: drop it from `WIP_BOARDS`, stage, release, and remove `status` from the manifest.

`release-<BOARD>` (`tools/release.py`) checks every staged file against the manifest's sha256 and publishes the
images, `firmware.json`, the header bundle, `SHA256SUMS` and the licences of MicroPython, LVGL and ESP-IDF as the GitHub release
`firmware.release` in `FIRMWARE_REPO` (default `Spotpear-Scratch/nextgen-spotpear-scratch`). A release that exists
already is never replaced; `DRY_RUN=1` checks and prints the command only. The site's deploy copies the current
image and the 5 before it from the releases onto the site (decision 6).

### The BBC micro:bit: official MicroPython, not built here

Nothing is compiled for the micro:bit. `make stage-microbit` downloads the two files `microbit/sources.json`
names (MicroPython v1.1.1 for V1, v2.1.2 for V2, from their projects' own GitHub releases), refuses one whose
size or SHA-256 differs from that file, and writes into
`openblocks/packages/spotpear-boards/boards/bbc-microbit/firmware/<version>/`: the two .hex files unchanged, the
universal hex of both (made with `@microbit/microbit-universal-hex` and checked against its two sources), the
licence text of each build, `firmware.json`, and a `README.md` that says where each file came from and how to
check it. It then writes the manifest's `firmware` block. `MICROBIT_FROM=<dir>` takes files that are already
downloaded. `make release-microbit [DRY_RUN=1]` publishes the folder, README and licences included, as the
release `fw-bbc-microbit-<version>`. To take a new upstream release: change `sources.json` (address, size,
sha256, `version`), stage, release.

## What was built (2026-09-08, version `0399752360`, API 1.0.0)

| | C3 (`SPOTPEARC3`) | S3 AMOLED (`SPOTPEARS3AMOLED143`) |
|---|---|---|
| `micropython.bin` | 2,979,056 B (166,672 left in the 3 MB slot) | 2,637,072 B (508,656 left in each 3 MB OTA slot) |
| `bootloader.bin` / `partition-table.bin` | 17,376 / 3,072 | 19,152 / 3,072 (+ `ota_data_initial.bin` 8,192 at 0xd000) |
| Flash | 16 MB, DIO, 80 MHz (same as the shipped image) | 8 MB, QIO (esptool mode `dio`), 80 MHz |
| Partitions | nvs, phy_init, factory 3 MB @0x10000, vfs 960 K @0x310000 | nvs, otadata, phy_init, ota_0/ota_1 3 MB, assets 512 K, vfs 1472 K (LittleFS) |
| Console | UART0 + USB-Serial-JTAG | UART0 + USB-Serial-JTAG (VID 303A PID 1001; TinyUSB off) |
| Radio | BLE (NimBLE) + WiFi | BLE (NimBLE) + WiFi, `ble_serial` direct mode started by `_boot.py` |

The C3 partition layout is the one decoded from the staged `partition-table.bin` of `51c793e3bd`
(the old overlay's own `partitions.csv` was never selected: `CONFIG_PARTITION_TABLE_CUSTOM_FILENAME`
was commented out, so the build used `partitions-4MiB.csv`). It is now explicit and unchanged so a
firmware update keeps the user's vfs. The other 12 MB stay unused until a major image (plan
decision 7).

## API conventions (docs/design-packs-and-capabilities.md section 1)

* One API, ours: snake_case functions in `spotpear.py`, numeric indices for pins, buttons and
  timers (`set_pin(1, 1)`, `get_button(2)`, `set_timer(3, ...)`), options as keyword arguments
  with defaults (`set_pwm(n, duty, freq=1000)`), plain return types (`int`, `str`, `bool`, tuples of
  those). No device objects and no micro:bit shims: the block templates are retargeted to these
  names instead.
* Append-only: a function or parameter is never removed or reordered, a new parameter always has a
  default, a removal becomes a shim that warns. Newer firmware runs older programs.
* `API_VERSION` (semver, in `spotpear.py`, both boards): MINOR for additions (a new function or
  parameter), PATCH for behaviour fixes, MAJOR never in normal operation. Generated programs
  start with `require_api("1.0")`; an older board raises
  `RuntimeError("This program needs firmware API 1.2, this board has 1.0: update the firmware from the editor")`
  (same major and at least the requested minor.patch pass). `spotpear_board.info()` reports it as
  `api`, `spotpear_board.api_lines()` hands the frozen table over as string pieces of at most 120
  characters (`api()` is their join, kept for API 1.0 callers).
* `api.json` flow: `make api-<BOARD>` (part of every `build-<BOARD>`) runs `tools/gen_api.py`,
  which walks the board modules with the host `ast` (`spotpear`, `spotpear_board`, `power`,
  `cst820`, `es8311`, `es7210`, `battery`, `button`, `led`, `ble_serial`, `ota`, `amoled` —
  whichever exist) and writes `boards/<BOARD>/api.json` plus `modules/spotpear_api.py`. The frozen
  module holds **string constants only** (`API_VERSION`, `BOARD`, `API_JSON` = the compact JSON in
  pieces of at most 120 characters): strings of a frozen module live in flash, whereas a dict
  literal is rebuilt on the heap at every import (6.8 KB on the C3) and serialising it needs as
  much again, which a running display program cannot spare (about 4 KB free) — that is how
  `api()` came to fail with MemoryError and the editor to report "not a compatible API" on a
  healthy board. `spotpear_board.api_lines()` returns the pieces (272 bytes to import, measured)
  and the editor prints them one per line; `api()` joins them. Public
  names only: functions with `params` (name, `default` as source text), `required`, `varargs`,
  `kwargs`; classes with their `functions` (`__init__` included, `self` listed) and `constants`;
  module `constants` (public names bound by assignment, source order). `make stage-<BOARD>`
  copies the file to `openblocks/packages/spotpear-boards/boards/<board-id>/api.json`, the
  committed baseline that `@spotpear/boards` audits every template call against.
  `make check-api` regenerates, runs `tools/check_api_compat.py <committed> <fresh>` (append-only:
  nothing removed, no parameter removed/reordered, no default dropped, no new parameter without
  a default, version not backwards, major unchanged; a warning when additions come without a
  minor bump) and then fails unless the two files are identical, so an API change without a
  rebuild + restage cannot land.
* Wireless is ESP-NOW on the Wi-Fi radio (`radio_on/off/send/receive/set_channel/config`): every
  frame is one group byte plus the payload (so 249 payload bytes; longer messages are truncated
  with a printed warning), sent to the broadcast peer `ff:ff:ff:ff:ff:ff`; frames from another
  group are ignored so classes can share a channel. Received messages queue up to 16 entries
  (oldest dropped, `radio_dropped()` counts). `radio_on()` activates the station interface without
  joining anything; `radio_off()` deactivates it again only if `radio_on()` started it. The channel
  (1..13) can only be set while the station is not joined to an access point: a joined station
  follows its AP's channel, so `radio_set_channel()` raises `RuntimeError` then (proper Wi-Fi
  blocks are TODO 42, BLE board-to-board TODO 43). The S3 manifest freezes the port's `espnow.py`
  wrapper (the C3 overlay carries its own copy); `_espnow` is linked in both images.

## Board API (what generated programs call)

Both `spotpear.py` modules expose the same names; the S3 keeps the C3 semantics unless noted.

| Function | C3 MiniTV | S3 AMOLED 1.43 |
|---|---|---|
| `API_VERSION`, `api_version()`, `require_api(spec)` | `"1.5.0"` (1.1 added `api_lines()`; 1.2 the canvas, the pen extras and `rgb()`; 1.3 fonts; 1.4 sprites and shapes; 1.5 engines, sound outputs, notes and tones); see above | same |
| `board_setup()` | hard reset on soft reset, display, blue screen, buttons, LED off | same, plus `ota.mark_valid()` |
| `set_timer(1..5, ms, cb)`, `sleep(ms)` | five `machine.Timer(-1)` one-shots | same |
| `init_display()` | ST7735 over `machine.SPI(1)` | CO5300 via `co5300.Display` + `amoled.AMOLED`, CST820 attached as LVGL pointer |
| `clear_screen`, `set_screen_background_color`, `draw_pixel/rectangle/line/circle`, `draw_rectangle_outline`, `draw_circle_outline`, `draw_rounded_rectangle`, `draw_arc`, `display_text_at_position`, `rgb(r, g, b)` | every one paints into the full-screen canvas that `init_display()` creates (`spotpear_draw.Canvas`, 128×128 RGB565 = 32 KB, one LVGL object; framebuf in C for fill/pixel/rect/circle/1-px lines, LVGL's draw API through a canvas layer for text, thick lines, outlines, rounded corners and arcs); nothing is allocated per call and the functions return None. `clear_screen` fills the canvas and deletes every widget above it; `set_screen_background_color` (the "fill screen with" block) fills the canvas. Colours are `0xRRGGBB` through `rbg_to_rgb()` → `spotpear_draw.to_rgb()`, the one place the order is decided (`SWAP_GB = False` on the C3 and the BOX, whose panels show 0xRRGGBB as sent; the shared default `True` is what the AMOLED runs with, not yet checked on its panel; TODO 49, `tests/c3_colors.py`). `docs/design-display-drawing.md` | identical code on a 466×466 canvas (434 KB, PSRAM) |
| `parse_matrix`, `draw_grid(grid, border, colour, w, h)` | lit cells filled with a 1-px border, painted into the canvas (16×16 heart: 4.7 ms, 0 bytes) | identical; a request at exactly 128×128 (the generator's constant) is scaled to 466×466 (`SCALE_LEGACY_GRID`) |
| `set_led(0/1)` | GPIO11 | GPIO5, active low per the schematic (`led.py`, `ACTIVE_HIGH = False`; the pin is taken over high) |
| `set_pin(1..5, level)` | `PIN_MAP` = GPIO 1/6/21/20/7 (silk names IO1, IO6, IO21, IO20, IO7 in `PIN_NAMES`; IO20/IO21 are UART0's pads, where the ROM bootloader prints its banner at reset — the REPL itself is on USB-Serial-JTAG), 1 = high (`PIN_INVERT = False`); takes the pin back from PWM | raises `RuntimeError` — no user pads; `PIN_MAP` can map a pad, everything below then works on it |
| `set_pwm(n, duty_0_1023, freq=1000)` | `machine.PWM`, 1023 = always high, one object per pin | same when mapped |
| `read_pin(n)` | 0/1 (pin switched to input) | same when mapped |
| `read_analog(n)` | 0..4095 over 0..3.3 V, `ADC_PINS = (1,)` only (ESP32-C3 ADC1 = GPIO0..4), others `RuntimeError` | `ADC_PINS = ()` |
| `pin_touched(n)` | `RuntimeError("no touch pads on this board")` (no touch peripheral) | 0/1 from `machine.TouchPad` when the mapped GPIO is 1..14 (`TOUCH_THRESHOLD`), else the same error |
| `get_button(n, event="pressed")`, `set_button_callback(n, cb)` | 0/1 ints, one per debounced *change of state* (`"pressed"`: the pad went down, `"released"`: it came back up), consumed by the read; two buttons K1 = GPIO8, K2 = GPIO10, "other" = both within 200 ms; the first call registers the interrupts on both edges (a generated program calls `init_display()`, never `board_setup()`). The pads have no external resistor: internal pull-up, active-low (`BUTTON_PULL`, `BUTTON_ACTIVE_LEVEL`; swap to `PULL_DOWN` + `1` if a board's buttons short to 3.3 V); the handler waits `BUTTON_SETTLE_MS` = 5 for the contact, edges within `BUTTON_DEBOUNCE_MS` = 50 of an accepted change are bounce, a same-state edge is a glitch (API 1.7.0) | `"released"` is the debounced release of the one BOOT button whatever `n`; the rest as before | one BOOT button: 1 = click, 2 = long press (≥ 0.8 s), other = double click (`button.py`) |
| `radio_on(channel=None)`, `radio_off()`, `radio_send(text)`, `radio_receive()`, `radio_set_channel(n)`, `radio_config(group=0)`, `radio_dropped()` | ESP-NOW broadcast, see the conventions above | identical |
| `fs_rm/fs_write/fs_ls/fs_cat`, `freemem()` | | identical |
| `touch_get()` → `(pressed, x, y, gesture)`, `set_touch_callback(fn)` | — | CST820 on I2C0 (47/48), INT GPIO17 |
| `set_brightness(0..100)` | — | CO5300 command 0x51 |
| `pin_gpio(pin)`, `pin_name(gpio)`, `engines()`, `disable(kind, n)` | a header pad by silk name (`"IO6"`) or logical id (2) → GPIO; every engine in existence as `(kind, n, {role: pad})`; release one (`spotpear_engines`, docs/design-engines-and-packs.md) | same; no pads, so `pin_gpio` raises |
| `enable_i2c(n, sda, scl, freq)`, `i2c(n)`, `i2c_scan(n)`, `i2c_write(n, addr, data)`, `i2c_read(n, addr, nbytes)` | I2C #1 = the hardware controller (implicit on SDA IO6 / SCL IO7 at 100 kHz without an enable), #2.. `machine.SoftI2C`; `i2c(n)` is the shared `machine.I2C` object packs take; hex text in and out (`"0x38 0x76"`) | `i2c(1)` is the internal bus (touch, codecs); `enable_i2c` raises |
| `enable_uart(n, tx, rx, baud)`, `uart(n)`, `uart_write(n, data)`, `uart_read(n, max_bytes)`, `uart_readline(n)`, `uart_any(n)` | UART #1 = UART1 on any two pads, #2 = UART0 (the console pads) | raises (no pads) |
| `enable_spi(n, sck, mosi, miso, baud)`, `spi(n)`, `spi_write(n, data)`, `spi_read(n, nbytes, write)` | `machine.SoftSPI` (the display owns SPI2) | raises (no pads) |
| `enable_pwm(n, pin, freq)`, `pwm(n)`, `pwm_set(n, duty_0_1023, freq)`, `pwm_freq(n, freq)` | six LEDC channels, duty 0 until `pwm_set` | raises (no pads) |
| `enable_buzzer(n, pin)`, `register_sound_output(kind, n, backend)`, `set_sound_output(kind, n)` / `("buzzer:1")`, `sound_output()`, `sound_output_name()` | a passive buzzer (PWM square wave) as sound output "buzzer #n"; a pack registers its own backend (`tone(freq, ms)`, `set_volume(v)`, optional `tone_start/tone_stop`, `start(rate, ch)/write(buf)/stop()`); the first registered output is used until a program routes the Sound blocks | the codec is the built-in output "codec #1"; a pack output can take over and hand back |
| `play_tone(hz, ms)`, `play_note(note, ms)`, `tone_start(hz)`, `tone_stop()`, `set_volume(0..100)`, `stop_all_sounds()`, `note_frequency(note)` | through the sound output; `play_note` takes `C4`, `F#5`, `Bb3`, `R` (rest) or a frequency; `RuntimeError("no sound output")` without a buzzer | `play_tone` keeps its `rate` parameter and its sine through the ES8311 unless routed elsewhere; `codec_play_tone`, `codec_volume` are the codec-only functions |
| `play_wav(path)`, `audio_off()` | — | ES8311 + NS4150 on I2S0 (MCLK38/BCLK39/WS40/DOUT41); `audio_off` stops I2S and powers the codecs down |
| `mic_level()`, `record_wav(path, ms)` | — | ES7210 on I2S0 DIN42 (exclusive with playback: same BCLK/WS) |
| `battery_voltage()`, `battery_percent()`, `is_charging()` | — | ADC1 ch3 (GPIO4 ×2), ETA6098 STAT GPIO7 |
| `board_info()` / `spotpear_board.info()` | `{"board":"spotpear-c3-minitv-144", ...}` | `{"board":"spotpear-s3-amoled-143", ...}` |
| `spotpear_board.api_lines()`, `api()`, `spotpear_board.probe(request)` | frozen `api.json` as pieces / one line; bus probe (below) | identical |

`spotpear_board.info()` returns one JSON line: `board`, `machine` (banner), `version` (parsed from the
banner), `micropython` (release), `api` (`API_VERSION`), `features` (list).

### `spotpear_board.probe(request)`

Generic and data-driven (the pack's peripheral entries drive it; the firmware knows no chips):
only the buses named in the request are touched, errors are reported per bus / per id and never
raised. `request` is a JSON string or dict, the result one JSON line (`probe_dict()` returns the
dict):

```json
{"i2c": [{"bus": 0, "sda": 6, "scl": 7, "freq": 100000, "ids": [{"addr": 118, "reg": 208, "len": 1}]}],
 "onewire": [{"pin": 1}], "sd": false}
```
```json
{"i2c": [{"bus": 0, "addrs": [21, 24, 118], "ids": [{"addr": 118, "reg": 208, "value": [88]}], "error": null}],
 "onewire": [{"pin": 1, "roms": ["28ff640e7c1c0327"], "error": null}], "sd": {"present": false}, "ms": 87}
```

* `i2c`: a bus without `sda`/`scl` is opened on the board's default pins (the S3's internal I2C0
  with touch + codecs; the board manifest marks those addresses as internal); `"soft": true` uses
  `machine.SoftI2C` on any pins. Ids are read only for addresses found by the scan (`"error":
  "no device"` otherwise); `reg` omitted reads raw bytes. `value` is a list of ints.
* `onewire`: `onewire.OneWire(Pin(pin)).scan()`, ROMs as hex strings.
* `sd`: `false`/absent → `{"present": false}`; an object of `machine.SDCard` keywords tries to
  open the card (`size`, `blockSize` when present; both images are built without SD support, so
  the answer is `{"present": false, "error": "no SD card support in this firmware"}`).
* `ms`: time spent. A malformed request yields `{"error": "...", "ms": n}`.

### Drivers (S3), hardware only through `machine.*`

`cst820.py` (decode + gestures + INT callback), `es8311.py` (esp_codec_dev 1.5.4 register sequence:
open / set_fs / start / suspend, volume = default 0..100 → −50..0 dB curve minus 6 dB PA gain into
register 0x32, mute), `es7210.py` (open / set_fs / start / stop, MIC1+MIC2, 30 dB, gain codes, mute),
`battery.py`, `button.py` (debounce 30 ms, double 300 ms, long 800 ms), `led.py`, `power.py`
(codec LDO GPIO18, PA GPIO46, light/deep sleep), `amoled.py`, `ble_serial.py`, `ota.py`.

### The serial port and the browser (TODO 47)

`esptool` and every other pyserial program set the tty's `VMIN` to 0. A read with no data waiting
then *succeeds with zero bytes* instead of failing with EAGAIN, and Chromium's serial backend --
which tries one read immediately after opening -- treats a zero-byte read as `DEVICE_LOST`. The
page sees `NetworkError: The device has been lost` on a board that is perfectly healthy, and
because `VMIN` belongs to the tty rather than to the open file, it stays broken for every later
opener until the device is unplugged. That is why a replug was the only known cure.

    python3 tools/serial_ready.py            # VMIN back to 1: the browser can read the port again
    python3 tools/serial_ready.py --reset    # pulse EN first, for a board that has gone quiet
    make serial-ready PORT=/dev/ttyACM0      # the same, and run after deploy-/monitor-/erase-

Flashing from the *editor* (esptool-js in the browser) never causes this; flashing from this
machine always does. A board that has stopped answering altogether is a different fault: the
USB-Serial-JTAG has gone quiet or the chip is held in reset, and a reset pulse revives it.

### Drawing (both boards)

`modules-common/spotpear_draw.py` is the only drawing code: `Canvas(parent, w, h)` owns a
`bytearray(w*h*2)`, wraps it in `framebuf.FrameBuffer(RGB565)` and hands the same bytes to an
`lv.canvas` (`set_buffer`). framebuf paints what it can in C; the LVGL draw path is
`canvas.init_layer(layer)` → `lv.draw_rect/draw_line/draw_arc/draw_label(layer, dsc, …)` →
`canvas.finish_layer(layer)` (which invalidates the canvas); descriptors and the layer are created
once and reused. The board module keeps the `Canvas` in `_canvas`: LVGL only holds a raw pointer
to the buffer and the collector must not free it. The C3 driver runs with one quarter-frame draw
buffer (`doublebuffer=False`). Nothing forces a refresh: the 25 Hz `lv_utils.event_loop` composites
the canvas into the strips (measured on the MiniTV: 42 ms for a full frame, 4.7 ms to paint the
16×16 heart, 34.7 KB for canvas + framebuf, heap flat over repeated redraws).

**Fonts.** `spotpear_draw.FONTS` maps `(family, size)` to an `lv` font attribute: Montserrat 12
(1 bpp), 14 (2 bpp) and 16 (1 bpp) are our own hinted builds in `cmodules/spotpear_fonts/`
(regenerate with `tools/gen_fonts.sh`, a user C module both `mpconfigboard.cmake` files pull in),
Montserrat 24 and Unscii 8/16 are LVGL built-ins switched on by `patches/0002-lvgl-fonts.patch`.
`font_for(size, font)` is case-insensitive on the family and returns Unscii-8 for anything else;
`display_text_at_position(text, x, y, color, size=14, font="Montserrat")` and `fonts()` are the API
(1.3.0). The 4-bit Montserrat 14/16 are not compiled in any more: `lv.font_montserrat_14` does not
exist on the board (the fake `tests/fakes/lvgl.py` mirrors that).

**Sprites and shapes.** `modules-common/spotpear_sprites.py` (both boards) keeps one registry of
named widgets above the canvas: sprites are `lv.image` objects fed from `/assets/sprites/<name>/
<costume>.bin` (LVGL indexed images the editor uploads, ordered by the folder's `index.json`) through
the binding's `fs_driver` with a 4 KB read cache; shapes are `lv.obj` / `lv.label`. Sprites take
Scratch coordinates, shapes and text the panel's. `clear_screen()` empties the registry. API 1.4.0:
`sprite_*` and `shape_*` in `spotpear.py` (docs/design-sprites-and-sound.md). Measured on the
MiniTV: 22 ms per 32×32 sprite move with the cache, 108 ms without.

**Backdrops** (API 1.9.0, docs/design-sprites-and-sound.md decisions 9–13): the stage's costumes,
converted by the editor to the display's size, live in `/assets/backdrops/` with the same
`index.json`; `switch_backdrop(name)` / `next_backdrop()` paint one into the pen canvas through
`spotpear_draw.Canvas.image` (`lv.draw_image` into the canvas layer, the file streamed by LVGL's
decoder), so pen blocks draw over it and sprites stay above; `clear_screen()` repaints the current
backdrop after its fill, `set_screen_background_color()` covers and forgets it; `backdrop_name()`.

**Flush and Ctrl-C.** Both flush callbacks call `flush_ready()` in a `finally`: the editor's Ctrl-C
before an upload can land inside the SPI write of a busy panel (a sprite loop), and without it LVGL
waited for that flush forever, its timer never returned and the board went quiet (USB writes from
the host block when MicroPython stops reading). Seen on the MiniTV 2026-09-09, fixed in `17d7a92`.
The timer pass itself runs with `micropython.kbd_intr(-1)` (`spotpear_draw.guard_event_loop`); a
Ctrl-C that arrives meanwhile is a plain 0x03 byte in stdin, and `cmodules/spotpear_stdin`
`pending_ctrl_c()` removes exactly those bytes from the port's ring buffer after the pass (the
loop is then frozen so the editor's next Ctrl-C reaches the program). Draining stdin from Python
to find them ate the REPL's input whenever a program had ended and the board sat at the prompt
with the display loop running (seen on the MiniTV 2026-09-10, TODO 67).

### Engines and sound outputs (both boards)

`modules-common/spotpear_engines.py` (docs/design-engines-and-packs.md) keeps one table of numbered
engines per protocol. `enable_i2c(1, "IO6", "IO7")` claims the two pads for "I2C #1" and builds the
`machine.I2C`; `i2c(1)` hands the same object to every block and pack driver; a second claim of a
pad raises (`IO7 is the SCL of I2C #1`) before anything is touched. The first numbers of a
protocol are the hardware controllers the board module lists (`HW`), the rest software
(`SoftI2C`, `SoftSPI`). Pads are named by silk screen (`PIN_NAMES`) and accepted as the Pins
blocks' logical ids as well; the generator emits the ids. Sound outputs share one small backend
interface: `tone(freq, ms)` and `set_volume(percent)`, optional `tone_start(freq)`/`tone_stop()`
for held tones, and `start(rate, channels)` / `write(buf)` → bytes taken / `stop()` for sampled
sound (not streamed by the firmware yet, TODO 63). The buzzer (`Buzzer`, PWM square wave at 50 %
duty scaled by the volume) and the AMOLED codec (`_CodecOutput` in its `spotpear.py`) are the
built-in backends; a pack registers its own with `register_sound_output(kind, n, backend)`, which
becomes the output when none was selected. The board module configures the module once at import
(`spotpear_engines.configure(pin_names, pin_map, hw, defaults, builtin_outputs, pwm_channels)`).

**The PDM output and project sounds (API 1.6.0, decisions 12–17).** `cmodules/spotpear_pdm` (both
images, measured on the MiniTV 2026-09-10) is the sampled output the MiniTV lacks otherwise: the
I2S PDM transmitter driven through the IDF driver directly (`machine.I2S` stays compiled out).
`start(dout, rate, clk=-1, port=0)` claims the I2S controller and the pin(s), 16-bit mono at
8000–48000 Hz; `write(buf, timeout_ms=0)` copies into the DMA ring (8 × 256 frames, 128 ms at
16 kHz, auto-cleared when starved) and returns the bytes taken; `irq(handler)` schedules a Python
callable (`micropython.schedule`) whenever a DMA buffer frees, which is how the player pumps
without a timer and without Python in interrupt context; `tone_start(freq)` / `tone_stop()` are
a sine generated in C from the same callback (at most 3 buffers ahead, so a stopped tone tails off
within 50 ms); `set_volume()`, `queued()` (bytes not yet sent), `stop()`, `active()`. Without a clock
pin it uses the DAC line mode (PDM clock 6.144 MHz: a piezo or an RC filter + amplifier), with one
the codec line mode (PDM clock 128 × rate: PDM-input amplifiers). The three wirings and what a
bare piezo sounds like are in `openblocks/packages/spotpear-boards/README.md` ("Sampled sound on
the MiniTV").

`enable_pdm(n, pin, clk=None)` (`spotpear_engines.PdmOutput`, `HW["pdm"]` = the I2S controllers:
one on the C3, none on the AMOLED whose I2S feeds the codec) claims DATA and optionally CLK and
registers "PDM output #n" as a sampled output; `sampled_output()` picks it for sounds even while a
buzzer is the routed output for notes. `modules-common/spotpear_sound.py` plays
`/assets/sounds/<sprite>/<name>.wav`: `sound_play(name, wait=False)` opens the WAV (mono IMA ADPCM
0x11 with 256-byte blocks, or 16-bit PCM), starts the output at the file's rate (a new rate restarts
the transmitter), registers `_pump` as the output's `on_need` handler (a 20 ms `machine.Timer` for
an output without one) and pumps: read one block, `spotpear_adpcm.decode_block(raw, buf, volume)`
(`scale()` for PCM), write what the ring takes, keep the rest; `wait=True` pumps and sleeps until
`sound_playing()` is false (file done and the ring drained). One voice (decision 14): a new sound,
a note or a tone stops the playing sound (`spotpear_engines._sampled_stop`) and a sound stops a
tone; `sound_stop()` / `stop all sounds` tear the transmitter down so nothing tails.
`cmodules/spotpear_adpcm`: `decode_block(src, dst, gain=100)`, `samples_per_block(block_align)`,
`scale(buf, gain)`; `tests/fakes/spotpear_adpcm.py` is the same decoder in Python plus the
reference encoder (`encode_block`, `encode_wav`) the tests and the editor's golden fixtures use.

### Display path (S3)

`cmodules/co5300/co5300.c` wraps `esp_lcd_panel_io_spi` (SPI2_HOST, quad, 40 MHz, 32-bit command
words: `0x02<<24|cmd<<8` for parameters, `0x32<<24|0x2C<<8` for pixels, `0x3C` for continued
chunks) and the init table from the hardware notes. `co5300.Display(...)` has `init()`,
`brightness()`, `set_window()`, `flush(x0,y0,x1,y1,buf, swap=, wait=)`, `wait()`, `done()`,
`sleep()`, `wake()`, `alloc_buffer(n)`, `write_cmd()`. `amoled.py` creates
`lv.display_create(466, 466)` with two partial RGB565 buffers (24 rows, internal DMA RAM if
available, else PSRAM with chunked transfers) and the 2-pixel INVALIDATE_AREA rounder the vendor
uses. `x_gap` defaults to 8 (`co5300.X_GAP`): every vendor demo passes 8 to
`esp_lcd_panel_set_gap` and the run-time CASET overrides the init table's columns 6..471 — if the
picture is shifted by two columns on real hardware, construct with `x_gap=6`. The per-GPIO wiring,
the chips on each bus and their id registers are in `../README.ESP32-S3-Touch-AMOLED-1.43C.md`;
`tools/amoled_bench.py` runs the bench checks (identity, I2C ids, raw panel fills, colour bars,
touch, battery, LED, sound, mic) over the USB port with pyserial.

### BLE direct mode (S3)

`ble_serial.py` implements profile v1 §9 on `bluetooth.BLE()`: service `fff0` with LINE_STATUS,
CTRL_LINES, STATUS, LINE_CODING, TXD, RXD, INFO (`mode=1`, features CREDITS|LINE_CODING|BOOTLOADER_CMD,
`board_id=0` — `profile.json` has no id for this board yet), CREDITS; `os.dupterm()` of the object;
DTR rising edge → `machine.soft_reset()`, RTS rising edge → `machine.reset()`, BREAK/POWER ignored.
Name `SpotPear-AMOLED143-<addr4>`. `_boot.py` starts it unless a file `ble.off` exists. Deviations:
the ESP32 port does not deliver read requests, so sticky STATUS bits are cleared after they are
notified once; an invalid LINE_CODING cannot be refused with ATT 0x80, so the previous value is
restored and ERROR is raised in STATUS.

`ble_serial` registers its service through `modules-common/spotpear_gatt.py`, the board's one GATT
server (all three ESP32 boards): MicroPython registers a board's services all at once, so each owner
`add()`s its services there, gets its handles again whenever the table is registered anew, and gets
every Bluetooth event; advertising goes through `spotpear_gatt.advertise()`. The other owner is CODAL's
Bluetooth UART service for MakeCode extensions (`compat/backends/esp32/spotpear_ble.c`, Nordic's UUIDs,
20-byte indications, 61/60-byte buffers as on the micro:bit), which Python shares through
`spotpear_gatt.uart_read()` / `uart_write()`. `set_security(1|2|3)` (open, Just Works, passkey printed
on the console; bonds kept in RAM until reset) applies to the UART service started after it. With a
central connected the table cannot change (`add()` raises `OSError` 16); `ble_serial.stop()` leaves
Bluetooth on while an extension's UART service still runs.

### OTA (S3)

`ota.begin(size, sha256)` / `write(chunk)` / `write_b64(text)` / `finish()` writes 4 KB blocks into
`esp32.Partition(RUNNING).get_next_update()`, verifies size and SHA-256, then `set_boot()`.
`board_setup()` calls `ota.mark_valid()` so rollback (`CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE`) is
cancelled once the new image runs.

## Tests

`make test` builds the host interpreter, regenerates the API tables, runs the tool tests
(`tools/tests`, pytest from `../.tools/pyenv`; 61 tests for `gen_api.py`, `check_api_compat.py`, `stage.py`,
`serial_ready.py`, the release tools and the function tables' append-only check) and `tests/run-tests.sh`: 53 tests,
each `tests/<name>.py` compared with
`tests/<name>.py.exp`, with `MICROPYPATH=tests/fakes:boards/<BOARD>/modules` (the board comes from a
`# board:` line; default S3). `tests/fakes/` provides `machine` (Pin with shared levels and IRQ
triggers, I2C with a register map, scripted reads and per-bus presets, SoftI2C, I2S capturing
writes / patterned reads, ADC with per-pin values, PWM recording freq/duty/deinit, TouchPad, SDCard,
Timer, SPI and SoftSPI, UART recording writes and serving queued bytes), `espnow` (peer list, send log, injectable frames, irq), `network` (WLAN with
active/channel/isconnected), `onewire` (ROMs per pin), `lvgl` (records objects and style calls, can
simulate flushes and invalidations), `lv_utils`, `co5300`, `bluetooth` (GATT server with
connect/mtu/write helpers), `esp32` (partition table), `vfs_fake` (injected via `sys.modules`),
`time` (no sleeps).

| Test | Covers |
|---|---|
| `c3_spotpear_api`, `s3_spotpear_api` | every API function above on each board, incl. the ST7735 command stream / CO5300 flush path |
| `drivers_cst820` | packet decode, events, mirroring, gestures, reset pulse, INT callback |
| `drivers_es8311`, `drivers_es7210` | full register write sequences at 16 kHz, 44.1 kHz clocks, volume/gain mapping, mute, suspend/stop |
| `drivers_battery`, `drivers_button` | voltage curve + charging flag; debounce, click, double, long, timer hook |
| `c3_pins`, `s3_pins` | `require_api` pass/fail messages; `set_pin/set_pwm/read_pin/read_analog/pin_touched` incl. the C3 touch error, the S3 no-pads errors and the `PIN_MAP` hook (TouchPad, ADC); `get_button` returns ints |
| `c3_sound` | the ADPCM decoder against the reference encoder (gain, `scale`), `wav_open` on ADPCM and PCM files, `enable_pdm` claims/refusals (#2, a taken pin, CLK), tones through the C generator, a sound pumped from the fake's `drain()` and matching the decoder block by block, `wait=True` through the sleep hook, PCM at half volume, one voice (a tone stops a sound, a new sound replaces one), `stop all sounds`, a missing file, disable |
| `c3_engines`, `s3_engines` | pins by silk name / logical id, I2C #1 implicit and re-enabled, software I2C #2, pin claims and conflicts, disable, UART/SPI/PWM instances and helpers, the buzzer as sound output (tones, notes, volume, held tones), routing between outputs, a pack's registered output; on the S3 every enable raises, `i2c(1)` is the internal bus, the codec is "codec #1" and `play_tone`/`set_volume` route through it |
| `c3_radio`, `s3_radio` | ESP-NOW on/off/send (str, bytes, truncation, failure)/receive (irq and polling), group filter, queue overflow and drop count, channel range and the joined-to-AP error |
| `c3_api_json`, `s3_api_json` | `api_lines()` pieces (all under 128, string constants, join to `api()`) and JSON round-trip against the frozen table, every public function/constant of `spotpear.py` and `spotpear_board.py` listed (vs `dir()`), signatures, S3 classes, `info()["api"]` |
| `c3_probe`, `s3_probe` | `probe()` with fake buses: scan, id reads, missing device, bus error, OneWire ROMs and error, SD absent/present/unsupported, soft I2C, malformed request |
| `c3_board_info`, `s3_board_info` | `spotpear_board.info()` JSON and version parsing |
| `ble_serial_codec`, `ble_serial_server`, `ble_profile` | INFO/LINE_CODING/CREDITS codecs, adv payloads; GATT flow, credits, DTR/RTS edges, overflow, disconnect; constants vs `profile.json` |
| `gatt_uart` | `spotpear_gatt`: BLE serial and the UART service in one table, handles moved on re-registration, delimiter / head-match / rx-full events, 20-byte indications, busy while connected, stopping BLE serial, security flags, secrets, passkey |
| `ota_chunks` | block packing, padding, size/sha errors, boot slot |
| `amoled_display` | buffers, flush, rounder, brightness, touch indev |
| `c3_boot_recovery`, `s3_boot_recovery` | `_boot.py` recovery (buttons held → `main.py` removed), mounts, BLE autostart / `ble.off` |
| `dog_board_info`, `dog_oled`, `dog_legs`, `dog_spotpear_api` | the AI Dog (work in progress; `# board: SPOTPEARS3AIDOG`): `info()` and features; the SSD1306 init stream, the SH1106 column offset, the 1-bit threshold of the flush (which colours light), clipping, page writes, `flush_ready` after an error; leg pulse widths, mirroring, duty, poses, walking, relax; the grid on 128x64, battery, the NS4168 I2S pins and tone levels |

The same binary then runs upstream `tests/basics` (547 tests, 29 skipped by upstream's own rules on 1.29;
`PYTHONWARNINGS=ignore` because CPython 3.14 prints SyntaxWarnings into the reference output of the
`try_finally_*` tests).

**In CI** (`board-firmware` in `.github/workflows/ci.yml`, no ESP-IDF): `make unix` with a shallow clone of the
pinned tag (`MP_CLONE_FLAGS`; `.tools/micropython` is cached per MicroPython commit and runner image), then
`make test-board`, `make check-api` (`gen_api.py --no-py` is plain Python) and `tools/check-function-tables.sh`,
which checks that the two function tables only append, against their committed baselines and the last firmware
release that has them. The `board-tools` job runs the tool tests.

**On the boards.** [`hw-tests/`](hw-tests/README.md) checks an image on the real boards before a release: `info`
(identity, board info, heap, timers), `abi` (SpotPear ESP ABI 1 and its function table), `natmod` (MakeCode C++ built
as native modules: the Pybit IR, ds18b20, sen55, a plain C module) and `bench` (LVGL redraws, the Python loop, heap),
with the reference numbers of 2026-12-17 and a pre-release checklist. Every command goes through the board lock,
nothing is flashed, and each board's files are compared by sha256 before and after.

## Verified / not verified

Verified here: both images build and link with the pinned tree; `make test` passes (24 tool + 24 board
+ 531 upstream); `make check-api` passes against the staged `api.json`; both images freeze
`spotpear_api.py` and `espnow.py` and link `_espnow`;
`machine.bootloader` is compiled into both images (`bootloader` qstr present, `machine_bootloader_rtc`
linked); the S3 console is USB-Serial-JTAG (no TinyUSB symbols); `co5300` and
`esp_lcd_new_panel_io_spi` are linked; partition tables decode as listed; the frozen modules are in
the images.

Needs a board:
- C3: the staged image is now the `0399752360` rebuild (the design makes the API mandatory for the
  first release), **not yet hardware-verified** (TODO 9/10): that it boots, the banner reads
  `(version 0399752360)`, `machine.bootloader()` enters the ROM loader and esptool-js `no_reset`
  syncs, and that the vfs survives the update. The hardware-verified `51c793e3bd` images are kept
  in `.staged/SPOTPEARC3/previous-51c793e3bd/` (with its manifest).
- Both: ESP-NOW on real radios (`espnow.irq` delivery, channel setting on an idle station, range),
  PWM/ADC on the C3 header pads, `machine.TouchPad` thresholds if a pad is ever mapped on the S3,
  the I2C probe on the S3's internal bus (it re-initialises the driver at the requested frequency).
- S3 display: the init table on the real CO5300, the `x_gap` (8 per the vendor demos, else 6), the 2-pixel alignment, whether
  RAMWRC (0x3C) continues chunked PSRAM writes, DMA from internal vs PSRAM buffers, frame rate.
- S3 touch: the CST820 register decode and gesture ids (from the CST816S map), INT polarity.
- S3 audio: ES8311/ES7210 sequences on the real codecs, MCLK from `machine.I2S(mck=38)`, the PA
  polarity, volume curve, exclusive TX/RX switching on the shared BCLK/WS.
- S3 power/battery: LED polarity (active low from the schematic), ADC calibration, STAT polarity, the
  CODEC_EN pull-up (rail on at boot) and the PA pull-down.
- S3 BLE direct mode: NimBLE + LVGL heap headroom, dupterm over `gatts_notify`, MTU/credits against
  the `web-serial-ble` polyfill, resets from CTRL_LINES.
- S3 OTA over the REPL/BLE, rollback behaviour.

## Interpretations made

- `MICROPY_BOARD_ENTER_BOOTLOADER`: MicroPython 1.24.1 already defaults it to `machine_bootloader_rtc()`
  on the C3/S3 (`ports/esp32/mpconfigport.h`), and the old tree is the same commit, so the shipped
  `51c793e3bd` image very likely has `machine.bootloader()` already. The board headers now define
  `MICROPY_ESP32_USE_BOOTLOADER_RTC (1)` and the macro explicitly (both are required: the first
  compiles the function).
- The C3 keeps the 3 MB + 960 K layout of the shipped image rather than the 4 MB + 12 MB one the old
  overlay described (never active).
- `set_pin` on the S3 raises (`RuntimeError` now, like every other pin function) instead of driving
  the I2C/UART pads.
- Pin levels are plain (`set_pin(n, 1)` drives the pad high, `PIN_INVERT = False`). The shipped C3
  image inverted `set_pin`, but no block or generator ever emitted the call, so the inversion had no
  user-facing history; `set_pwm` (1023 = high) and `read_pin` follow the same scale and `PIN_INVERT`
  flips all three if a board needs it.
- `get_button` returns 0/1 ints (it returned `True`/`False`/`None`).
- `api.json` follows the shape `@spotpear/boards` validates (`src/api-audit.ts`): `apiVersion`,
  `board`, `modules` only (no `generatedFrom`); class methods under `functions` with `self`;
  keyword-only parameters listed like the others. `spotpear_board.info()["api"]` and
  `api_version()` read the frozen table (falling back to `spotpear.API_VERSION`) so the probe does
  not import LVGL.
- The boards package's `manifest.schema.json` / `validate-manifest.ts` do not list
  `firmware.apiVersion` yet (that side of the design is the editor workstream's); the stager writes
  it anyway as the design requires. `flashMode` is now the build's esptool value (`dio` for both;
  the S3 manifest said `qio`).
- `probe()` re-creates `machine.I2C(bus, ...)` for every request, so an internal bus ends up at the
  requested frequency until the next reset.
- The single BOOT button maps click/long/double onto buttons 1/2/"both".
- `draw_grid` at the generator's fixed 128×128 is scaled to the full AMOLED (`SCALE_LEGACY_GRID`).
- `ble_serial` advertises `board_id 0` until `profile.json` gains an id for the AMOLED board.
- `firmware.json` carries the version embedded in the image (HEAD at build time), which can differ
  from the HEAD at staging time when other workstreams commit in between (it did: built at
  `275f29f5c6`).
- Deep-sleep/RTC wake, the TE pin and the `assets` partition content are wired but unused.

## Done: the C3 "future work" from the stub README

1. **Bootloader hook** — `boards/SPOTPEARC3/mpconfigboard.h` defines
   `MICROPY_ESP32_USE_BOOTLOADER_RTC (1)` and `MICROPY_BOARD_ENTER_BOOTLOADER(nargs, args) machine_bootloader_rtc()`;
   the `bootloader` qstr is in the image. (The pinned port already defaulted to it; see above.)
2. **Pinned SHAs** — `Makefile`: `LV_MICROPYTHON_SHA`, `LV_BINDING_SHA`, `ESP_IDF_TAG=v5.2.2` at the time (now
   `MICROPYTHON_SHA`, `LV_BINDING_SHA`, `ESP_IDF_TAG=v5.5.1`), verified by `make pin` / `make check-idf`.
3. **Built and staged** — version `0399752360` (API 1.0.0) replaces the hardware-verified
   `51c793e3bd` images in the C3 board folder (the API is mandatory for the first release; the old
   images sit in `.staged/SPOTPEARC3/previous-51c793e3bd/`). The version string is generated into
   `spotpear_version.h` from `git rev-parse --short=10 HEAD` instead of `sed` on a tracked file. The
   first update of an old MiniTV still needs the manual BOOT+RESET step if its image lacks the hook.
