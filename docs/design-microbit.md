# Design: the BBC micro:bit V1 and V2 (started 2026-12-15)

Decision 16 of `design-repo-migration.md` asks for the micro:bit as one board entry, with its own design
document. This is that document. It records what the editor has today (the board, its blocks, its pinout in
both versions, the switch between them, connecting and uploading a program), what was measured on a real
board, and what it does not have yet (installing MicroPython from the editor), with what that needs.

## What exists

The board `bbc-microbit` (device id `bbcmicrobit`) in `openblocks/packages/spotpear-boards/boards/bbc-microbit/`:
`manifest.json`, `blocks.json`, `api.json`, `icon.svg`, and for the Wiring tab `part.yaml` and `art.svg`. The
drawings are plain shapes; there is no photograph and no logo in the tree.

- **Blocks.** Pins (digital and PWM out, digital and analog in, touched), Display (5 × 5 image, icon, text,
  scroll, one LED, clear, light level), Sensor (buttons, gestures, acceleration, compass, temperature, running
  time, logo touched, sound level), Sound (tone, melody, stop, volume), Wireless (`radio`), Console; hats for
  the start, a button, a gesture, the logo and a loud sound.
- **The generated program is stock micro:bit MicroPython**: `from microbit import *`, `music`, `radio`. There
  is no SpotPear module on this board.
- **Pins.** P0 to P16, P19 and P20, each with what it can do (analog in on P0, P1, P2, P3, P4, P10; touch on P0,
  P1, P2; SPI on P13 to P15; I2C on P19 and P20) and what the board itself uses it for.

## Decisions

1. **One board, two versions.** A manifest may list `variants`. The micro:bit lists `v2` (the first, so the
   one a new person starts with) and `v1`. A variant overlays the board: its `mcu`, extra `features`, pins by
   name, and `without`, the modules and functions of `api.json` that this version lacks.
2. **A pin says what the board uses it for.** `pins[].function` ("LED Col 3", "BUTTON A", "I2C SCL") is shown
   in every pin dropdown after the name: `P3 (LED Col 3)`. The value saved in the project is the pin number
   alone, so a project is the same on both versions. The two versions differ in six pins:

   | Pin | V1 | V2 |
   | - | - | - |
   | P3 | LED Col 1 | LED Col 3 |
   | P4 | LED Col 2 | LED Col 1 |
   | P6 | LED Col 9 | LED Col 4 |
   | P7 | LED Col 8 | LED Col 2 |
   | P9 | LED Col 7 | free |
   | P10 | LED Col 3 | LED Col 5 |

   The same on both: P5 button A, P11 button B, P12 reserved for accessibility, P13 / P14 / P15 SPI SCK / MISO /
   MOSI, P19 / P20 I2C SCL / SDA.
3. **The V1 | V2 switch is in the bar above the code**, next to the board's information button, and is seen on
   every tab. Choosing a version rebuilds the pin menus, rewrites the pin shown on the blocks already in the
   program, runs the capability check again and changes what the board's pads say on the Wiring tab. The switch shows only for a board with more than one version.
4. **The choice is remembered in the browser** (`localStorage`, key `spotpear.boardVariants`, by board id),
   not in the project: it says which board is on the desk, and the same project must open on the other one.
5. **What V1 cannot do is marked without a board.** With V1 chosen, the blocks that need the microphone, the
   logo or the volume control carry the ✗ badge even offline, with "BBC micro:bit V1 does not have this" in
   the tooltip. Every other block is "?" while no board is connected, as on the other boards. V1 lacks
   `microphone`, `speaker`, `pin_logo` and `microbit.set_volume`; it has `music` and `audio` (a speaker wired
   to P0).
6. **`api.json` is written by hand** from the micro:bit MicroPython documentation, for the firmware is not
   built here. `test/boards-audit.test.js` audits the blocks against it like any other board.
7. **Pin calls go through a helper**: `_pin(n)` returns `pin0` … `pin20` by number, so one block serves every
   pin and the audit can read the call.
8. **The Wiring part has one header, the edge connector**, with the pads in their printed order and the three
   rings (0, 1, 2), 3V and GND among them. `layoutVerified` is false: the drawing has not been compared with a
   board. No current is stated for the 3V pad.

9. **The board is known by its banner.** `connection.probe.identity: "uname"` in the manifest says that this
   board runs its maker's MicroPython and has no `spotpear_board` module: `os.uname().machine` starting with
   `probe.bannerPrefix` ("micro:bit") is the selected board, and the editor connects without asking anything,
   for there is no firmware version of ours to compare. Any other banner is "not a BBC micro:bit" and blocks
   the upload. `toLinkDescriptor(manifest)` of `@spotpear/boards` carries this to the VM's link.
10. **The program is written straight into `main.py`.** `connection.filesystem: "flat"` says the board's
    filesystem has no folders and no rename and that the board has no `binascii`. device-link then uploads in
    place (`uploadProgram(..., {filesystem: 'flat'})`): a soft reset in the raw REPL so that nothing of the old
    program runs, `open('main.py', 'wb')` in 256-byte pieces, `os.size` as the check, a soft reset to start
    it. There is no temporary file, so a failed or aborted upload removes `main.py`: the board then has no
    program (the upload log says so after an abort; a failure shows its own error).
11. **A program that does not fit says so.** `ENOSPC` from the board becomes `ProgramTooLargeError` ("main.py
    (N bytes) does not fit on the board"). The size is not checked beforehand: the room left depends on what
    else is on the board.
12. **The connected board sets the switch.** On a compatible verdict the VM reads the banner with
    `variantOfBanner` and puts that version in force; the browser remembers it like a click. The switch stays
    a choice: nothing locks it while a board is connected.
13. **No folders, so no packs with drivers, no sprites, no sounds.** An upload that would need `/lib` or
    `/assets` is refused before anything is sent, naming what the board cannot hold.
14. **Nothing to install, so no Install button.** The manifest has no `firmware` block. When something else
    answers on the port, the connect dialog says what it found ("This board says it is …, which is not a BBC
    micro:bit", or that it does not answer like a board with MicroPython) and offers "Stay offline" alone.

## Run on a real board (2026-12-15)

One micro:bit V2 (V2.2, nRF52833, DAPLink with CMSIS-DAP 2.1.0) with MicroPython v2.1.2, over its USB serial
port. No V1 has been tried: what is said about V1 comes from the v1.1.1 source.

- `os.uname()`: `sysname='microbit'`, `release='2.1.2'`, `machine='micro:bit with nRF52833'`. The `os` module
  has `listdir`, `ilistdir`, `remove`, `size`, `stat` and `uname`; no `rename`, no `mkdir`. There is no
  `binascii` and no `json`. `machine.reset()` exists. The raw REPL has raw-paste.
- **Every block's Python ran.** Of the 30 blocks, 28 ran as generated with the palette's values. The two that
  did not are right to fail alone: "send wireless message" and "receive wireless message" raise `ValueError:
  radio is not enabled` until "open wireless communication" has run; after it both work.
  `spotpear-python-generator/test/microbit-blocks.test.js` holds the lines that ran.
- **The compass block stops the program for a calibration** the first time (`compass.heading()` draws a
  pattern to fill by tilting the board). Ctrl-C does not interrupt it; only finishing it or a reset does.
- The five hats ran: the start hat once, the four polling hats in their `while True` loop until stopped.
- **Upload through the VM's own link** (`WebSerialLinkSocket` on a serial port opened from Node): identified
  in 0.2 s as `compatible`, "micro:bit with nRF52833, MicroPython 2.1.2."; a program made from the blocks'
  Python uploaded in 0.7 s and ran; 1.5 KB takes 1.0 s and 20 KB takes 5.2 s; a 40 KB program is refused as
  too large with no file left; an abort leaves no file. The filesystem holds between 20 and 40 KB.
- **Installing MicroPython with `dapjs`** (the library the editor already ships) worked from Node:
  `DAPLink.flash()` wrote the 1.2 MB v2.1.2 hex in 19 s. `DAPLink.reset()` does nothing on this board; a
  `SYSRESETREQ` (`CortexM.softReset()`) restarts it.

Not tried: the editor in a browser against the real board (a headless browser cannot be given a real serial
port; the browser tests use device-link's fake board in its `flat` mode, as a V1 and as a V2).

## What does not work yet

### Installing MicroPython

The editor cannot put MicroPython on a micro:bit. Today it has to be done outside: copy the hex from
<https://github.com/microbit-foundation/micropython-microbit-v2/releases> (V2) or
<https://github.com/bbcmicrobit/micropython/releases> (V1) onto the `MICROBIT` drive.

The installer (`device-link/src/flasher.ts`) is esptool-js: it talks to the ESP32 ROM bootloader over serial
and writes `.bin` images at flash addresses. None of that applies to an nRF51 or nRF52. A micro:bit takes a
`.hex` file, through its DAPLink interface chip: over WebUSB, or copied onto the `MICROBIT` drive.

What it needs:

- a second flasher next to the esptool one, chosen by the board (a `firmware` block that names a hex instead
  of ESP32 images, which the manifest format does not have yet);
- the universal hex of decision 16 (MicroPython v1.1.1 for V1 and v2.1.x for V2 in one file, MIT), mirrored
  into this repository's releases;
- WebUSB flashing with `dapjs` (measured above; the reset after it must be a `SYSRESETREQ`), and "download the
  file and drag it to MICROBIT" as the way that always works.

`scratch-gui/src/lib/microbit-update.js` (Scratch's own, for its Bluetooth extension) already flashes a
micro:bit with `dapjs` and `@microbit/microbit-universal-hex`; both libraries are installed. It is a starting
point, not a finished part: it sends Scratch's hex, and line 89 encodes the whole universal hex where the
board's own half is meant.

### The rest

- Nothing has been run on a V1. Its `os` has no `stat` (the upload's check uses `os.size`, which it has) and
  its raw REPL has no raw-paste (device-link falls back to plain raw mode; a browser test plays this).
- Packs with drivers, sprites and sounds need folders. Whether a driver could live next to `main.py` as a
  single file has not been looked at.
- On Linux the board's serial port belongs to `dialout`; without that group or a udev rule the browser cannot
  open it.

## Open questions

- Should the switch be locked to the version the connected board reports, or stay a choice?
- V1's remaining memory is small; whether every block's generated code fits has not been measured.
- A program that calls the compass waits for a calibration: say so on the block, or leave it to the board?
- The upload's log lines and errors are English only, as on the other boards.
- The texts in the six languages are machine drafts.
