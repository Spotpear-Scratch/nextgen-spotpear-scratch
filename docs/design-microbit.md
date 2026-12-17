# Design: the BBC micro:bit V1 and V2 (started 2026-12-15)

Decision 16 of `design-repo-migration.md` asks for the micro:bit as one board entry, with its own design
document. This is that document. It records what the editor has today (the board, its blocks, its pinout in
both versions, the switch between them, connecting, uploading a program, installing MicroPython), what was
measured on a real board, and what it does not have yet.

## What exists

The board `bbc-microbit` (device id `bbcmicrobit`) in `openblocks/packages/spotpear-boards/boards/bbc-microbit/`:
`manifest.json`, `blocks.json`, `api.json`, `icon.svg`, and for the Wiring tab `part.yaml`, `art.svg` (V2) and `art-v1.svg`. The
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
   rings (0, 1, 2), 3V and GND among them. No current is stated for the 3V pad. The order (P3 P0 P4 P5 P6 P7
   P1 P8 P9 P10 P11 P12 P2 P13 P14 P15 P16 3V P19 P20 GND, from the front, left to right) and what each
   version uses a pad for were compared on 2026-12-15 with the micro:bit pinout drawings of V1 and V2, which
   agree with the part and the manifest, so the part no longer says `layoutVerified: false`. The three 3V
   strips and the three GND strips are one pad each, and every pad is a whole pitch from the next: the drawing
   has the order of the edge, not its measures.

   **It is drawn as the board looks**, from the front: a black board with rounded corners, the gold edge with
   the five wide pads (a hole and the printed 0, 1, 2, 3V, GND above each) and a thin strip for every other
   pad, the 5 × 5 LEDs and the two buttons. The body's outline is a polygon. The V2 has a dimple in the edge
   at both ends of each wide pad and a gold touch logo; the V1 has a plain edge and its logo is an outline. A
   board's `part.yaml` may say what a version draws differently (`variants: { v1: { art, outline } }`, by the
   manifest's variant id; `withPartVariant`), and the Wiring tab draws the version the V1 | V2 switch names.
   Both outlines fill the same box, so no pad moves. The pictures are plain shapes (`art.svg`, `art-v1.svg`).

   **The pads the board uses itself say so.** A manifest pin may carry `usedByBoard: true` beside its
   `function`: the columns of the LED display (P3, P4, P6, P7, P10, and P9 on the V1) and the two buttons (P5,
   P11) do; the SPI and I2C pads do not, for that is only where those buses usually are. Such a pad is tagged
   `board-use` on the wiring part (`withManifestPins`), which follows the version in force. A part wired to
   it is a warning of the electrical rules (`BOARD-USES-PIN`: "BBC micro:bit P3 is already used by the board
   itself, for LED Col 3. A part connected to it shares the pin: each can disturb the other."), the pad has
   the orange ring of a pad to take care with, and the details pane says "Used by the board: LED Col 3" under
   the pin and "BBC micro:bit P3 (LED Col 3)" where a part's pin is connected to it. It is a warning and not
   a refusal: with the display turned off (`display.off()`) the columns are free pins.

   **The label menu's "GPIO number" shows P0 to P20 on this board.** The manifest gives no processor numbers
   (they differ between the nRF51822 and the nRF52833, and no program uses them), so a pad is labelled with
   the name a program knows it by; "Printed name" shows 0, 1, 2 … as the board family numbers them.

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
13. **No folders: pack drivers go next to `main.py`; no sprites, no sounds.** A pack's driver module is written
    at the top level as `<module>.py` (`pybit.py`), where MicroPython finds it, in place and in small pieces by
    the same writer as `main.py`; a driver the board already holds byte for byte is not written again, and one
    that is not whole is removed (docs/design-kits.md decision 10). An upload that would need `/assets` is
    refused before anything is sent, naming what the board cannot hold.
14. **Another board is not offered an install.** When something else answers on the port, the connect dialog
    says what it found ("This board says it is …, which is not a BBC micro:bit") and offers "Stay offline"
    alone: the micro:bit's software is not for that board.
15. **The official MicroPython, unchanged.** The editor installs the builds the MicroPython projects publish:
    v1.1.1 for V1 (`bbcmicrobit/micropython`) and v2.1.2 for V2 (`microbit-foundation/micropython-microbit-v2`),
    both MIT. Nothing of SpotPear's is compiled in: the blocks generate stock micro:bit MicroPython (decision
    6), so there is nothing to add, and a board that already has MicroPython from anywhere else works as it is.
    `board-firmware/microbit/sources.json` names each file with its address, size and SHA-256.
16. **Copied into our own release, with a README that says where each file came from.** A web page cannot read
    a download from another project's GitHub release (no cross-origin header), so the files are served from the
    editor's site like every other board's firmware. `make stage-microbit` (in `board-firmware`) downloads the
    files `sources.json` names, refuses one whose size or SHA-256 differs, makes the universal hex, and writes
    them into `boards/bbc-microbit/firmware/<version>/` with the two licence texts, `firmware.json` and
    `README.md` (the provenance: file, version, source, date, size, SHA-256, how the universal hex was made,
    how to check). `make release-microbit` publishes that folder as the release `fw-bbc-microbit-1.1.1_2.1.2`;
    `DRY_RUN=1` only checks and prints. The images are not in git.
17. **The image set has one version, `1.1.1_2.1.2`**: the V1 release and the V2 release it holds. A new upstream
    release of either makes a new set and a new release tag.
18. **A manifest can name .hex files.** `firmware.flasher: "daplink"` says the board takes a .hex through its
    DAPLink interface chip. `firmware.images[]` are then `{name, url, size, sha256, usbBoardIds}` with no
    address, and `firmware.universal` is the one file for every version. Without `flasher` the block is the
    ESP32 one. The validator and the JSON schema refuse a mix.
19. **The interface says which board it is.** The first four characters of the DAPLink USB serial number are
    the board id: `9900` and `9901` are a V1, `9903` to `9906` a V2. The editor installs the image whose
    `usbBoardIds` has it, and refuses a board id no image is for before downloading anything.
20. **Installed over WebUSB with `dapjs`**, the library the editor already ships (`device-link` `flashHex`).
    The .hex is downloaded and its SHA-256 checked before the board is touched. The serial port stays open:
    the interface chip keeps it while it restarts the board, and the editor asks the board who it is again on
    the same session. The browser shows its list of USB devices once (the serial port's permission is not the
    USB one); an interface the page may already use is taken without the list.
21. **Any MicroPython release on the board is used as it is.** The verdict for a stock MicroPython board
    carries no expected version, so a board with v2.1.1, or with a newer release than the editor has, is
    connected without an "update" question. The install is offered only to a board that does not answer as
    MicroPython.
22. **The file to copy by hand is the way that always works.** When the USB interface cannot be reached, the
    file cannot be downloaded, or it is not the file the manifest names, the dialog offers the universal hex
    with three steps: download it, copy it onto the board's drive (`MICROBIT`), connect again. The dialog also
    says whether the board was touched (`touched` on the failure: only a write that stopped part-way).
23. **An install empties the board's filesystem.** `main.py` is gone afterwards; the next upload writes it.
24. **Our own V2 firmware, as an alternative (2026-12-17).** The SpotPear micro:bit firmware is MicroPython
    v2.1.2 for the V2 that also loads `.mpy` files and C++ extension modules through a fixed, append-only
    function table (README.MakeCode.md, section 6.3 and decision 8). The manifest lists it in
    `firmware.alternatives`: `{id: "spotpear", name, description, version: "2.1.2_spotpear2", release:
    "fw-bbc-microbit-2.1.2_spotpear2", abi: 1, requires: ["v2"], images}`, the images shaped as
    `firmware.images`. An alternative's release is `fw-<board id>-<version>`, its files sit in
    `firmware/<version>/`, and its version holds no `-` (the site takes the version from the tag's last part).
    The validator and the schema allow alternatives with the `daplink` flasher only. The official firmware
    stays the default; the SpotPear one is installed only when asked for. The board says which it runs in
    `os.uname().machine`: `micro:bit with nRF52833 (SpotPear ABI 1)`, which the `micro:bit with nRF52833`
    prefix still matches. Its filesystem is the official firmware's and its heap after boot 63,664 bytes
    (144 fewer than the official build); it no longer compiles `@micropython.native` and
    `@micropython.viper` functions on the board (native and viper `.mpy` files still run).
    `2.1.2_spotpear2` (still ABI 1, 277 entries) adds MakeCode's runtime helpers for C++ modules: `String`,
    `Buffer` and `Action` arguments become `str`, `bytes`/`bytearray` and callables, and CODAL events
    (`registerWithDal`) call a Python function through MicroPython's scheduler (README.MakeCode.md, 6.3).
    A module that uses one of the new entries is refused by `2.1.2_spotpear1` with an ImportError asking for
    an update; modules built for `2.1.2_spotpear1` load unchanged.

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
- **Installing MicroPython through the VM's own link**, from Node with the board's real USB interface and the
  serial session open: the interface reported board id `9906`, the V2 image (1.2 MB, served from the staged
  release folder) was downloaded, checked and written in 22 s, the board restarted by itself, and the same
  session identified it again as `compatible`, "micro:bit with nRF52833, MicroPython 2.1.2.". The first
  question after the restart timed out once and the retry answered. The `main.py` that was on the board was
  gone afterwards. `dapjs` reports progress after every 62 bytes (20,000 times for this image); the VM passes
  on each percentage once.
- **The universal hex** was split again with the library that made it: each half carries the same bytes at
  the same addresses as the official file it came from. Sending the universal hex through `DAPLink.flash()`
  ends in `Flash error` on this board (it still ran MicroPython 2.1.2 afterwards); the editor never does that,
  it sends the one board's file. Copying the universal hex onto the `MICROBIT` drive, which is what it is
  for, was not tried: the drive could not be mounted from the test session.

Not tried: the editor in a browser against the real board (a headless browser cannot be given a real serial
port; the browser tests use device-link's fake board in its `flat` mode, as a V1 and as a V2).

## What does not work yet

### The rest

- **The SpotPear firmware's release is not published either.** `fw-bbc-microbit-2.1.2_spotpear2` (the .hex,
  `firmware.json`, README, licences and `spotpear-microbit-abi1.headers.tar.gz`) is staged in
  `firmware/2.1.2_spotpear2/`. `board-firmware/tools/release.py --alternative spotpear` publishes it (its
  `--dry-run` lists the files); `2.1.2_spotpear1` was never published and is replaced by it.
- **The release is not published.** `fw-bbc-microbit-1.1.1_2.1.2` is staged on the machine that built this
  and exists nowhere else. It has to be published (`make release-microbit`) before this branch reaches `main`:
  the site's deploy copies every release a manifest names and fails when one is missing.
- The install has not been clicked through in a real browser (WebUSB's own list of devices, on Chrome or
  Edge); the browser tests use device-link's `fakeDaplink()`. A browser without WebUSB gets the file to copy.
- Nothing has been run on a V1: not the install of v1.1.1, not an upload. Its `os` has no `stat` (the upload's check uses `os.size`, which it has) and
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
