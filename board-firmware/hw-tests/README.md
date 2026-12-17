# hw-tests: checks on real boards before a firmware release

Scripts that check a SpotPear firmware on the boards themselves: the firmware's identity, the
SpotPear ESP ABI and its function table, MakeCode extensions' C++ built as native modules, and the
display and Python speed. They were first run by hand while the MicroPython 1.29 and the
CODAL-shaped runtime (SpotPear ESP ABI 1) work was tested on 2026-12-17. This folder keeps them in
one place, runnable by anyone, read-only towards the boards.

```
hw-tests/
  run.sh              the entry point: takes the board's lock, then runs hwtest.py
  with-lock.sh        the board lock (a copy of the wrapper the project's agents share)
  hwtest.py           the host side: sessions, suites, checks, PASS/FAIL/MEAS lines
  device/             MicroPython scripts the suites run on the board, from RAM (mpremote exec)
  natmods/            the native test modules for each chip (rv32imc: C3, xtensawin: S3), SHA256SUMS,
                      and src/ for the two probes written for these tests
  build-natmods.sh    rebuilds natmods/ from source and checks them byte for byte (off-board)
  reference.json      the bench numbers of the 2026-12-17 run (see "Reference results")
  sizes.py            image size against the app slot, from a build (off-board)
  requirements.txt    the host's Python packages
```

The tests of these scripts that need no board (the parsers, the checks, a session against a fake
board, the lock, `sizes.py`, the committed modules) are in `../tools/tests/test_hw_tests*.py` and run
with the other tool tests (`python3 -m pytest -q tests` in `board-firmware/tools`, as CI does).

## Rules

- **Nothing here flashes a board.** Flashing is a separate manual step (see "Flashing a firmware
  to test"), and it writes the app partition only, after a read-back backup of the running slot.
- **Every board command goes through the board's lock.** `run.sh` always uses `with-lock.sh`. A held
  lock makes it stop with exit code 75 and run nothing; wait and retry (`--wait SECONDS` does that).
  Never remove someone else's lock. A port that another program has open (a browser tab, a forgotten
  mpremote) also stops the session before it starts.
- **The board's files stay as they were.** Each session lists every file with its sha256 (`/sd`, a
  removable card, is skipped) at the start and at the end and fails if anything changed. Test
  modules go to `/hwtest` only and that folder is removed at the end. `main.py`, `boot.py` and
  `/assets` are never written.
- **Check the board before testing.** Each session first reads `os.uname().machine` and stops if the
  board on the port is not the one named on the command line, before it lists, uploads or resets anything.
- **Nothing moves.** No suite drives a motor or servo. The micro:bit (which may sit in a Pybit, whose
  wheels must never turn) gets the read-only `info` suite only, and it is never reset.
- What a session does change, and undoes: it interrupts the program the board is running (mpremote's
  Ctrl-C), configures the test pin as an input with a pull-up (`natmod`), and on the ESP32 boards ends
  with a hard reset so the board runs its own program again (`--no-reset` leaves it at the REPL). The
  `bench` suite hard-resets the board before each script, which runs `boot.py` and `main.py` as at
  power-on: make sure the board's `main.py` drives nothing that moves.

## Boards and ports

| Board | `run.sh` name | Chip, `.mpy` arch | Port (USB name in `/dev/serial/by-id`) | Tested here 2026-12-17 |
|---|---|---|---|---|
| C3 MiniTV 1.44 | `c3` | ESP32-C3, rv32imc | `usb-Espressif_USB_JTAG_serial_debug_unit_<MAC>-if00` (USB-Serial-JTAG) | info, abi, natmod, bench |
| S3 LCD 1.28 BOX | `box` | ESP32-S3, xtensawin | `usb-Espressif_USB_JTAG_serial_debug_unit_<MAC>-if00` | info, abi, natmod, bench |
| S3 AMOLED 1.43 | `amoled` | ESP32-S3, xtensawin | `usb-Espressif_USB_JTAG_serial_debug_unit_<MAC>-if00` | no (not connected) |
| micro:bit V2 | `microbit` | nRF52833 | `usb-Arm_BBC_micro:bit_CMSIS-DAP_<serial>-if01` (DAPLink) | info |

The two ESP32 kinds look alike on USB: `run.sh ports` lists the ports (without opening them), and
`run.sh --port <port> c3 info` tells you whether it is the C3 (if not, it stops after reading `os.uname()`, before changing anything).
On the development machine of 2026-12-17 the C3 was `/dev/ttyACM0`, the micro:bit `/dev/ttyACM1` and
the BOX `/dev/ttyACM2`, but the numbers follow the plugging order. The lock is named after the
port's device (`ttyACM0`), whatever path you give.

The AMOLED has no header pins (`PIN_MAP` is empty), so `natmod` skips the IR and ds18b20 checks there
and only reports sen55; it has no `bench` split script. Its suites were written from the board's
modules but have not run on the board yet.

## Setting up

```
python3 -m venv ~/.venvs/spotpear-hw            # any folder outside the repository
~/.venvs/spotpear-hw/bin/pip install -r board-firmware/hw-tests/requirements.txt
export HWT_PYTHON=~/.venvs/spotpear-hw/bin/python
export HWT_PORT_C3=/dev/ttyACM0 HWT_PORT_BOX=/dev/ttyACM2   # or give --port each time
```

`SPOTPEAR_LOCK_DIR` moves the lock folder (default `~/.cache/spotpear/locks`, shared with the
project's agents: keep the default on a machine where agents also use the boards).

## Running

```
board-firmware/hw-tests/run.sh ports                        # the serial ports; opens none of them
board-firmware/hw-tests/run.sh --port /dev/ttyACM0 c3 info
board-firmware/hw-tests/run.sh c3 all                       # info abi natmod bench, in one lock
board-firmware/hw-tests/run.sh --wait 900 box abi natmod    # wait up to 15 min for a held lock
board-firmware/hw-tests/run.sh --tolerance 10 box bench     # fail numbers >10 % worse than reference.json
board-firmware/hw-tests/run.sh --log-dir ~/hw-logs -v c3 natmod  # keep every output; echo the board's
board-firmware/hw-tests/run.sh microbit info                # the micro:bit is found by its USB name
board-firmware/hw-tests/run.sh c3 clean                     # remove /hwtest left by an interrupted run
```

Options: `--port`, `--wait SECONDS`, `--who TEXT` (written into the lock's owner file), and for the
session `--tolerance PCT`, `--sound` (bench: also play the first sound in `/assets/sounds`, on boards
with a speaker), `--no-reset`, `--settle SECONDS` (wait after a hard reset, default 8), `--log-dir DIR`,
`-v`.

Each check prints one line, `PASS`, `FAIL` or `SKIP`, then its name and what was seen; measurements
print `MEAS`. The session ends with `== SUMMARY <board>: N passed, N failed, N skipped`.
Exit codes: 0 every check passed, 1 a check failed, 2 the session could not run (wrong board, no
answer, port in use, mpremote missing), 64 usage, 75 the lock is held.

## The suites

| Suite | Boards | Uploads | Checks (FAIL if not as listed) | Reports |
|---|---|---|---|---|
| `info` | all | nothing | the board on the port is the one named; `spotpear_board.info()`: board id, its `machine` equals `os.uname().machine`, `micropython` equals `os.uname().release`, the display feature; `machine.Timer(-1)` prints `mode=PERIODIC` / `mode=ONE_SHOT` (1.29: patch 0006; master: upstream) and fires 4+ times in 330 ms at 50 ms / exactly once. micro:bit: `machine` says micro:bit and nRF52833 (a V2) | firmware version, API, build date, whether the ABI marker is there, the running app slot (label, offset, size: what a backup needs), free MicroPython heap, free internal IDF heap and its largest block. micro:bit: the SpotPear ABI in `machine`, release, free heap |
| `abi` | ESP32 | `strprobe.mpy`, `shimprobe.mpy` | `os.uname().machine` ends in `(SpotPear ESP ABI 1)`; `spotpear_abi.ABI` 1, `COUNT` 190 or more (the table is append-only), `ARCH` the chip's; `strprobe` (the last table entries: strspn, strcspn, strpbrk, strtok) answers **351** and **4**; `shimprobe`'s float arithmetic: `conv(0xFFFF)` 40959, `fmul(16)` 10, `neg(16)` -1000 | the CODAL pin objects' offsets from `uBit` and the pin's name |
| `natmod` | ESP32 | `pybit_infrared.mpy`, `ds18b20.mpy`, `sen55.mpy`, `features1.mpy` | the Pybit's IR.cpp with no receiver: `ir_code()` **0** (after its ~100 ms wait), `read_pulse_in(1)` -1; a micro:bit pin the board lacks (P0) is refused with `RuntimeError: the micro:bit's pin P0: not on this board`; DFRobot ds18b20 with no sensor: **40959**; bsiever sen55 with no sensor: `nan` and "Device Status Error" (BOX: after `enable_i2c(1, 3, 4)`); `features1`: `fibonacci(20)` 6765, `add(1, 2)` 3. Then all of it again after a soft reset (what every upload from the editor does: the runtime's soft-reset hook) | the time of each call, the heap the modules took |
| `bench` | ESP32 | nothing | each script ran to the end without an exception | after a hard reset: free heap (MicroPython, IDF, largest block, internal); `bench.py`: full LVGL redraws (24 widgets, an arc, 20 frames each), a 100k-iteration Python loop, free heap; the split script (C3, BOX): each redraw split into the flush (byte swap and SPI) and the rest, then the flush, SPI, `set_window`, pin, byte-swap and memcpy pieces alone |

`natmod` maps the IR receiver's micro:bit pin P9 and the ds18b20's pin P1 to the board's header pin 1
(C3 IO1, BOX GPIO41) with a pull-up: **nothing may be connected to that pin**, and the C3's I2C pins
(IO6/IO7) and the BOX's logical pins 3 and 4 should have no SEN55 on them, or the "no sensor" answers
change.

Benchmarks are not pass/fail unless `--tolerance` is given: then a number more than that many percent
worse than `reference.json` (slower, or less free memory) fails. Between two runs of one image on 2026-12-17
the redraws moved by up to 5 % and the loop by under 1 %; the sub-millisecond pieces move more.
The C3's pin write and 8 KB allocation vary by 15 to 100 % (garbage collection, interrupts), so
`reference.json` leaves them out and they are only reported.

## Reference results (2026-12-17)

Firmware: the SpotPear ESP ABI 1 images (MicroPython 1.29.0, ESP-IDF 5.5.1): C3 MiniTV `c65a092c3f`
(factory slot, 0x10000, 3 MB) and S3 LCD BOX `f78ac7c4e1` (ota_0, 0x10000, 4 MB).

**info, abi, natmod**: every check passed on both boards, in separate sessions and in `--tolerance 10 all`
(C3: 61 checks, BOX: 60, with this `reference.json`), and each board's files were unchanged after every
session (C3: 5 files, BOX: 19; the first and last listings of the day are identical too).

| | C3 MiniTV | S3 LCD BOX |
|---|---|---|
| `spotpear_abi` | 1, 190, rv32imc | 1, 190, xtensawin |
| strprobe | 351, 4 | 351, 4 |
| shimprobe: conv, fmul, neg; pin offsets; name | 40959, 10, -1000; [2, 8, 14, 32, 50, 68]; 11 | the same |
| `ir_code()` | 0 after 101 ms | 0 after 102 ms |
| `read_pulse_in(1)` | -1 after 71 ms | -1 after 1 ms |
| ds18b20 (no sensor) | 40959 in 13 ms | 40959 in 13 ms |
| sen55 (no sensor) | nan, "Read Sensor: Device Status Error" | the same |
| heap taken by the four modules | 12,096 B (13,920 B after a soft reset) | 2,944 B (4,000 B) |
| free heap (`info`) | 102,624 B; IDF internal 80,772 B, largest 49,152 B | 8,194,704 B; IDF internal 132,579 B, largest 90,112 B |
| Timer | PERIODIC fired 6 times, ONE_SHOT once | the same |

**bench** (`reference.json` holds every number of this run):

| | C3 MiniTV | S3 LCD BOX |
|---|---|---|
| heap after boot (MicroPython) | 105,008 B | 8,152,672 B |
| IDF internal free after boot | 81,044 B | 132,855 B |
| full redraw, 24 widgets | 103.3 ms | 63.9 ms |
| full redraw, arc | 31.5 ms | 40.7 ms |
| Python loop 100k (`bench.py`) | 2,240 ms | 2,356 ms |
| heap free after `bench.py` | 71,680 B | 8,084,992 B |
| split, 24 widgets: total / flush / without the flush | 101.6 / 13.7 (4 flushes) / 87.3 ms | 64.6 / 28.8 (10 flushes) / 30.0 ms |
| split, arc: total / flush / without the flush | 32.3 / 13.8 / 16.9 ms | 42.0 / 28.7 / 8.8 ms |
| C3: SPI write 8 KB, blit 1 KB, `set_window`, SPI write 1 B, pin write | 1.80, 1.665, 1.071, 0.044, 0.0058 ms | |
| C3: RGB565 swap 8 KB, memcpy 8 KB, alloc 8 KB | 0.130, 0.491, 3.371 ms | |
| BOX: panel flush 240×24 with / without swap, PSRAM memcpy 32 KB | | 2.69, 2.49, 1.747 ms |
| Python loop 100k (split script) | | 1,476 ms |

Compare a number only with the same script's: the BOX's Python loop takes 2,356 ms in `bench.py` and
1,476 ms in `box_split.py` on the same firmware, as it did in the earlier runs (2,353 and 1,523 ms).

Earlier the same day, the same `bench.py` on four builds of the same boards (these were the hand-run
`c3_bench.py`; "heap after boot" is `gc.mem_free()` right after a hard reset):

| Build | MicroPython, ESP-IDF | C3: 24 widgets / arc / loop / heap after boot | BOX: 24 widgets / arc / loop / heap after boot |
|---|---|---|---|
| A (`4e19a2042b`, the 1.29 release build) | 1.29.0, 5.5.1 | 103.3 / 33.4 / 2,244 ms / 105,744 B | 59.9 / 41.4 / 2,353 ms / 8,153,744 B |
| B | 1.29.0, 5.5.7 | 98.0 / 31.5 / 2,239 ms / 105,744 B | 65.5 / 42.3 / 2,348 ms / 8,153,680 B |
| C | master (1.30 preview), 6.1.1 | 113.2 / 33.0 / 1,889 ms / 104,688 B | 62.5 / 42.2 / 1,638 ms / 8,153,136 B |
| D | master (1.30 preview), 5.5.7 | 103.8 / 31.8 / 1,928 ms / 104,688 B | 62.5 / 41.1 / 1,646 ms / 8,153,040 B |

The C3 split of build C then: 24 widgets 106.0 ms (blit 13.3, without 89.9), arc 30.7 ms (blit 12.8,
without 16.4), memcpy 8 KB **0.045 ms**. On the 1.29 ABI 1 image the same copy (`dst[:] = src` of
8 KB) takes 0.49 ms, also with fresh buffers in a separate probe: a difference between the firmwares,
not the script. The BOX split of build A: 24 widgets 63.0 ms (flush 29.0), arc 41.4 ms (flush 28.7).

**Sizes** (`sizes.py`): C3 `c65a092c3f` 2,826,112 B, 319,616 B free in the 3 MB factory slot; BOX
`f78ac7c4e1` 2,618,752 B, 1,575,552 B free in the 4 MB ota_0 slot.

**micro:bit V2** (`info`): `micro:bit with nRF52833 (SpotPear ABI 1)`, release 2.1.2, 59,056 B free;
its 5 files unchanged.

## The test modules (natmods/)

Built with `@spotpear/native-build` (the code the editor runs in the browser) for SpotPear ESP ABI 1,
one set per chip; the files are the ones tested on the boards, and `build-natmods.sh` rebuilds every
one of them byte for byte (checked 2026-12-17).

| Module | Source | Licence |
|---|---|---|
| `pybit_infrared` | the Pybit's `IR.cpp`, github.com/siyeenove/pxt_pybit (in this repository as the importer's fixture, `openblocks/packages/spotpear-makecode-import/test/fixtures/siyeenove_pxt_pybit/IR.cpp`) | MIT |
| `ds18b20` | `ds18b20.cpp`, github.com/DFRobot/pxt-ds18b20 | MIT |
| `sen55` | `sen55.cpp`, github.com/bsiever/pxt-sen55 | MIT |
| `features1` | `examples/natmod/features1/features1.c`, MicroPython 1.29.0 (plain C, `build-natmod.ts`) | MIT |
| `shimprobe`, `strprobe` | `natmods/src/`, written for these tests | this repository's |

To rebuild (after `npm ci` in `openblocks/`, with Node 22; the clang.wasm builds and ABI 1 header
bundles are made as in README.MakeCode.md section 6.4):

```
CLANG_WASM_RISCV=.../clang-wasm-riscv/out/clang.wasm CLANG_WASM_XTENSA=.../clang-wasm-xtensa/out/clang.wasm \
HEADERS_C3=.../spotpear-esp32c3-abi1.headers.tar.gz HEADERS_S3=.../spotpear-esp32s3-abi1.headers.tar.gz \
DS18B20_CPP=.../pxt-ds18b20/ds18b20.cpp SEN55_CPP=.../pxt-sen55/sen55.cpp \
FEATURES1_C=.../micropython/examples/natmod/features1/features1.c \
board-firmware/hw-tests/build-natmods.sh --out <a scratch folder>
```

It exits 0 when every module matches `natmods/SHA256SUMS`. A new ABI needs new modules: `--write`
copies the rebuilt ones in and rewrites the sums; then run `abi` and `natmod` on every board and update
`ABI`, `ABI_MIN_COUNT` in `hwtest.py`. `hwtest.py` refuses to upload a module whose sha256 is not the
listed one, and reads every uploaded file back by sha256.

## Flashing a firmware to test (manual, not scripted)

Only the app partition is written, and only after a read-back backup of the slot the board runs.
Never `erase_flash`, never write the bootloader, the partition table or the `vfs`/`assets` partitions
(the user's files and the board's assets live there). `make deploy-<BOARD>` writes the bootloader and
the partition table too: do not use it for this. Use the esptool of the ESP-IDF environment
(`$IDF_PYTHON_ENV_PATH/bin/python -m esptool`), and hold the lock for the whole step:

```
run.sh --port /dev/ttyACM0 c3 info        # note the version and "info.running_slot: factory at 0x10000, 0x300000 bytes"
board-firmware/hw-tests/with-lock.sh ttyACM0 "<you> flash c3" -- bash      # a shell that holds the lock
  ESPTOOL="$IDF_PYTHON_ENV_PATH/bin/python -m esptool"
  $ESPTOOL --chip esp32c3 -p /dev/ttyACM0 -b 460800 read_flash 0x10000 0x300000 ~/fw-backups/c3-<old version>.bin
  $ESPTOOL --chip esp32c3 -p /dev/ttyACM0 -b 460800 write_flash 0x10000 .tools/micropython/ports/esp32/build-SPOTPEARC3/micropython.bin
  python3 board-firmware/tools/serial_ready.py --port /dev/ttyACM0   # esptool leaves the port unreadable for the browser
  exit                                                                # releases the lock
run.sh --port /dev/ttyACM0 c3 all         # the new version, and the files unchanged
```

Use the offset and size the `info` suite printed: the C3 runs `factory` (0x10000, 3 MB); the S3
boards run `ota_0` (0x10000; 4 MB on the BOX, 3 MB on the AMOLED) unless an OTA update moved them to
`ota_1`, and an image written to the slot that is not running does not boot. `--chip esp32s3` for the
S3 boards. Keep the backup outside the repository; to go back, `write_flash` it to the same offset.

## Before a firmware release

1. Build each board's image and run `sizes.py` on it (64 KiB must stay free in the app slot):
   `board-firmware/hw-tests/sizes.py SPOTPEARC3 <build>/micropython.bin SPOTPEARS3LCD128BOX <build>/micropython.bin ...`
2. `make test` (the tool tests, these included, and the MicroPython test set).
3. On each board you have: `run.sh <board> info` and note the version and running slot; flash the
   new image as above (backup first).
4. `run.sh --tolerance 10 <board> all`: every check passes and no bench number is more than 10 %
   worse than `reference.json`, unless the change explains it. A new ABI or a deliberate change of
   speed: update `reference.json` and the tables above from the new run (`--log-dir` keeps the outputs).
5. The AMOLED: at least `run.sh amoled info abi natmod bench` once per release (its pin checks skip).
6. The micro:bit, when its firmware changes: `run.sh microbit info` shows the expected
   `(SpotPear ABI n)`; its native modules are tested with `tools/makecode-import/poc/` (that needs a
   person with the IR remote, and uploads through `mb_upload.py`).
7. Look at each board: the display shows its program again after the final reset.
8. `run.sh ports` shows no `[locked]` port of yours left behind; restore any board you borrowed from
   its backup if it should not keep the new image.

## Not here, and why

- **Boot time** (the hand-run `hw-run.sh` read the boot log to the first prompt by toggling RTS):
  a reset through the control lines plus raw serial reads; not reliable enough to compare between
  runs and USB hubs. **Flashing** (`hw-run.sh`, `c3-measure.sh`, `box-measure.sh`, the shim session
  scripts) is a manual step on purpose.
- **Register dumps and placement experiments** (`regdump.py`, the IRAM and newlib variants): one-off
  investigations of the IDF 6.1.1 slowdown, not release checks.
- **QEMU runs** of generic MicroPython for the other ESP32 chips: they test `@spotpear/native-build`
  for chips we do not ship, not a SpotPear firmware, and need Espressif's QEMU builds.
- **The micro:bit's IR decoder tests** (`tools/makecode-import/poc/device_test.py`, `listen.py`): they
  need IR remote presses and the PoC firmware; they stay with the importer.
