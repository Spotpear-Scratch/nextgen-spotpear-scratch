# Design: the BBC micro:bit V1 and V2 (started 2026-12-15)

Decision 16 of `design-repo-migration.md` asks for the micro:bit as one board entry, with its own design
document. This is that document. It records what the editor has today (the board, its blocks, its pinout in
both versions, the switch between them) and what it does not have yet (connecting, installing MicroPython,
uploading a program), with what each of those needs.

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

## What does not work yet

Nothing here has been run on a micro:bit. The board can be chosen, programmed in blocks, wired on the Wiring
tab and its Python read; it cannot be connected to.

### Installing MicroPython

The installer (`device-link/src/flasher.ts`) is esptool-js: it talks to the ESP32 ROM bootloader over serial
and writes `.bin` images at flash addresses. None of that applies to an nRF51 or nRF52. A micro:bit takes a
`.hex` file, through its DAPLink interface chip: over WebUSB, or copied onto the `MICROBIT` drive.

What it needs:

- a second flasher next to the esptool one, chosen by the board (a `firmware` block that names a hex instead
  of ESP32 images, which the manifest format does not have yet);
- the universal hex of decision 16 (MicroPython v1.1.1 for V1 and v2.1.1 for V2 in one file, MIT), mirrored
  into this repository's releases;
- WebUSB flashing with `dapjs`, and "download the file and drag it to MICROBIT" as the way that always works.

`scratch-gui/src/lib/microbit-update.js` (Scratch's own, for its Bluetooth extension) already flashes a
micro:bit with `dapjs` and `@microbit/microbit-universal-hex`; both libraries are installed. It is a starting
point, not a finished part: it sends Scratch's hex, and line 89 encodes the whole universal hex where the
board's own half is meant.

### Connecting and uploading a program

- **The connect policy refuses it.** The probe asks for `spotpear_board.info()`. Stock MicroPython answers
  `os.uname()` only, which the policy reads as an unknown build and blocks the upload. The manifest needs a
  way to say "this board runs stock MicroPython; `os.uname()` is its identity".
- **The upload would fail anyway.** It writes `main.py.tmp` in 4096-byte pieces with `binascii`, checks it
  with `os.stat` and renames it with `os.rename`. The micro:bit's `os` has `listdir`, `remove`, `size` and
  `uname`; there is no `binascii`, no rename, no directories, and the filesystem holds about 30 KB. It needs
  its own writer: `open('main.py', 'wb')` in small pieces (microfs uses 64 bytes), `os.size` as the check, a
  reset to start the program.
- **Nothing tells V1 from V2 at connect.** `os.uname().machine` is `micro:bit with nRF51822` on V1 (read from
  the v1.1.1 source) and `micro:bit with nRF52833` on V2. Both are in the manifest (`variants[].bannerPrefix`)
  and `variantOfBanner()` reads them, but nothing calls it: the connect flow does not read the banner today.
  When it does, a connected board should set the switch.
- The driver packs (`/lib`) and the sprite and sound assets (`/assets`) cannot be uploaded to a filesystem
  without directories. The pack library has not been looked at for this board.

## Open questions

- Should the switch be locked to the version the connected board reports, or stay a choice?
- The 30 KB filesystem: a size check before the upload, with a message a child can act on.
- V1's remaining memory is small; whether every block's generated code fits has not been measured.
- The texts in the six languages are machine drafts.
