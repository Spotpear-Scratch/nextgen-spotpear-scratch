# History of SpotPear Blocks (2025 – 2026-12)

The public repository starts from one commit; this file (also that commit's message) records the work before it:
what was built, why, the problems met and how they were solved, so a later maintainer, person or AI assistant,
can pick up the reasoning as well as the code. The design documents in `docs/design-*.md` hold the decisions in
detail, `docs/TODO.md` the state of every task.

## Where it started (2025)

A first editor ran at `https://spotpear-scratch.github.io/` from autumn 2025: a fork of OpenBlock (itself a fork of
Scratch 3 with hardware devices), with one board, the SpotPear C3 MiniTV keychain (ESP32-C3, 128×128 screen), and
a MicroPython build with an LVGL display layer. It lived in five forks and an umbrella repository with submodules;
developing it meant editing `package.json` files to point at local copies, the site was built and pushed by hand,
and its generator still wrote micro:bit-style Python the C3 firmware did not have (2025 pin blocks never worked on
the board; button-hat bodies were emitted without indentation). Those repositories are kept in a private backup
(`spotpear-scratch-legacy`) and were retired when this editor replaced the site.

## The plan (2026-09-07)

`docs/README.SpotPearPlan.md` (kept for the record) chose to rebuild on Scratch's own current editor
(`scratchfoundation/scratch-editor`, `develop` at `d4eb487`: scratch-gui 15, scratch-vm 15, scratch-blocks 2 on
Blockly 12) rather than refresh OpenBlock, and to carry OpenBlock's idea, a hardware device with a Python generator
and an upload mode, as a thin layer of our own. Four workstreams in one repository:

- `openblocks/`: the editor (Scratch's packages, changed only through one-line calls marked `OpenBlock / SpotPear`
  into our own files) plus `@spotpear/boards` (board definitions as data) and `@spotpear/python-generator`.
- `device-link/`: everything that talks to a board over Web Serial: the serial session, MicroPython's raw REPL
  and raw-paste uploads, the probe, file operations, the asset store, the esptool-js flasher, recovery, and a fake
  board for tests.
- `board-firmware/`: a pinned lv_micropython 1.24.1 + LVGL 9.3 build on ESP-IDF 5.2.2 with our board ports, a C
  user module, frozen Python and a MicroPython test set that runs on the host with fakes.
- `ble-bridge/` and `web-serial-ble/`: a GATT serial profile, a NimBLE bridge for an ESP32-S3 devkit, Python tools,
  and a Web Serial polyfill over Web Bluetooth, so phones and tablets without USB serial could reach a board.

## Building it (September 2026)

**Day one (09-07).** The device layer moved onto scratch-editor; a CodeMirror 6 read-only code panel; the
generator ported to TypeScript and proven byte-identical to the 2025 generator on golden fixtures (a harness that
runs the old bundles headlessly under Node 20); the BLE profile frozen and its bridge, tools and polyfill built;
device-link written and the VM rewired onto it; boards became data: a `manifest.json` (chip, pins, firmware images,
features) and a `blocks.json` (categories, blocks, menus and Python templates) per board, a generic VM device built
from them, and "add a board from a URL"; the 1.43 AMOLED board's block set and a shared common set; the firmware
tree with the C3's bootloader hook and the AMOLED port; a flash asset store and an on-device file manager.

**Own API (09-08).** The C3's blocks were retargeted from micro:bit names to the board's own API (`set_pin`,
`get_button`, radio over ESP-NOW…), frozen as `api.json` and audited: every block template must resolve against
the firmware it targets. Block packs (extra categories for sensors and drivers), a connect policy comparing the
board's API with the editor's, capability badges (✓ / ? / ✗) and a live probe of what is on the I2C bus.

**The display and the first hardware problems (09-08 – 09-09).** Every drawing block paints into one LVGL canvas.
Soft resets killed the C3's panel until LVGL's globals were forgotten and a soft-reset boot rebooted before driving
the panel. Ctrl-C landing inside an LVGL flush froze the board; the flush callbacks now always hand the buffer back
and the interrupt character is masked around LVGL's timer pass. The browser's "device has been lost" turned out
to be the tty's `VMIN` left at 0 by any host-side pyserial or esptool run (`make serial-ready` restores it).
Board recovery (unreadable port, gone, silent, out of step) was gathered into one ladder in device-link.

**Sprites, fonts, sound (09-09 – 09-10).** Six compiled-in fonts and a font dropdown; Scratch sprites on the
boards (costumes converted in the browser, shapes drawn in firmware); numbered engines (I2C, UART, SPI, PWM,
buzzer) with a pin plan that flags conflicts; common Sound blocks; sampled sound on a single pin through the C3's
I2S PDM transmitter (`spotpear_pdm`, with an IMA ADPCM decoder: the browser encodes project sounds and uploads
them like costumes). Patches to MicroPython fixed a PDM teardown on soft reset (0003) and a USB port that went deaf
when a byte arrived during boot (0004); device-link now waits after a flash or reset pulse.

**The editor around the board (09-10 – 09-12).** Dropdowns filled from the project (sprites, costumes, sounds)
and the workspace (enabled engines); a hardware console with the program's output and a protocol view; offline
mode (pick a board, connect later); a connect dialog that identifies the board and decides (unknown software,
unknown board, switch board, the version dialog, the ROM download mode with BOOT0 held) and refuses to flash the
wrong chip; a palette search; backdrops painted under the sprites.

**The 1.28 BOX (09-11 – 09-12).** A third board (ESP32-S3, round 240×240 touch LCD, speaker, microphones,
micro-SD, battery): wiring from the schematic, its own MicroPython port, speaker mute on every board, the I2S
master clock routed to a pin (patch 0005), a re-entrancy fix in the sound pump, and the discovery that the
GC9A01's BGR order needs no green/blue swap while the C3's panel does.

**The AMOLED (09-11).** The CO5300 QSPI panel: a flush that yields from its ISR, a register-read probe for
bring-up, the LED active low; a bench script for display, touch, sound and microphone checks.

**Expanded Scratch (09-13).** A discussion paper (`README.SpotPearExpandedScratch.md`) on running every sprite's
scripts at once on the board with Python generators stepped by a frame scheduler, the way Scratch's VM does it.
Not yet decided.

## Getting ready to publish (2026-12-13)

- **Decisions** for publication (`docs/design-repo-migration.md`): one public repository,
  `Spotpear-Scratch/nextgen-spotpear-scratch`, starting from one commit; the site at the same address, deployed by
  GitHub Actions; firmware images as GitHub Releases, a window of them copied onto the site because a page cannot
  read a release download (no CORS header); changes through pull requests with merge commits only (an image is
  labelled with its commit); the product named **SpotPear Blocks** with its own pear logo and a pear as the default
  sprite (Scratch's name, logo and cat are the Scratch Foundation's marks; Spotpear's name may be used, not its logo);
  the guide kept at the old wiki address, its source in `docs/guide/`.
- **The 2025 editor's projects**: ten projects were saved with the old site while it was online
  (`scratch-gui/test/fixtures/legacy-2025`). They showed what the deployed site really did (no "when timer expires"
  hat, `int()` around every number, unindented button-hat bodies) and two bugs our generator had kept for golden
  fidelity: custom-block bodies outside their `def`, and `set_timer` naming a callback no hat defined. Both fixed.
- **Projects upgraded version by version** (`docs/design-project-upgrades.md`, the user's idea): every saved project
  carries an editor format and its board's blocks version; declarative steps convert one version to the next (the
  2025 timer menu, OpenBlock's number argument, the pin field that became an input, the text size that became a
  font), so a project of any age reaches the latest; pins the board does not have are marked, not moved.
- **Firmware out of git**: images staged per version with size and sha256, published by `make release-<BOARD>`;
  the editor downloads and checks every image before it touches the board.
- **Automation**: CI for every package (and the golden harness from its committed snapshot), a test site on every
  push, a release workflow that rebuilds, attaches the site and tells the site repository to deploy it with the
  firmware window; contributor documents; the guide checked against the boards in CI.
- **The last editor pieces before publication**, each mocked up and agreed first: when a firmware image cannot be
  downloaded or does not match its sha256, the connect dialog says the board was not touched and offers the image's
  GitHub release and a file chooser (the chosen files are checked by name, size and sha256 before *Flash* arms);
  *Settings → About SpotPear Blocks* (version, each board's firmware, the Source link the AGPL asks for, the two
  "not affiliated" lines); a clear message in browsers that cannot reach a board (Firefox and Safari have no Web
  Serial, WebUSB or Web Bluetooth); a pear with a plus as the "Choose a Sprite" button.
- **No hand-written Python mode.** The 2025 editor let you switch from blocks to typing MicroPython. It was not
  brought back: good MicroPython editors exist (Thonny, VS Code with MicroPico) and work with these boards, so the
  code panel shows the generated Python read-only.

## Lessons worth keeping

- Commit firmware sources before `make build-<BOARD>`: the image's version is the git HEAD.
- After any host-side serial tool, run `make serial-ready` before handing the port back to the browser.
- The editor bundles `@spotpear/boards`, the generator and device-link from their `dist/`: rebuild them before a
  GUI build or a dev-server restart.
- A hard-coded version in a test goes stale with the next firmware bump: read it from the manifest.
- Changing blocks that saved projects use needs an upgrade step (`blocksVersion`, `upgrades.json`) and a fixture
  saved at the old version first.
- Mock up any UI change and agree it before writing code; record decisions, numbered, in a design document.
- In Scratch's `MenuSection`, write a marked one-line addition as `<Item />{/* … */}` with no space before the
  comment: the space becomes a text child, `MenuSection` clones every child, and the editor crashes when the menu
  opens. Only a browser test that opens the menu catches it.
