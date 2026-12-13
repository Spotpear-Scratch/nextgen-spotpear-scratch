# Projects saved by the 2025 editor

Ten projects made on the 2025 OpenBlock-based site (`https://spotpear-scratch.github.io/` before the switch
to SpotPear Blocks) on 2026-12-13, while it was still online, and saved with that editor's own
**File › Save to your computer**. They are the test material for "a project saved by the old editor opens
in the new one" (`docs/design-repo-migration.md`, TODO 89).

| File | What it is |
|---|---|
| `NN_name.ob` | The saved project, exactly as the 2025 editor wrote it: a zip with `project.json`, the Stage and `Sprite1` (the blocks sit on `Sprite1`), `"device": {"deviceId": "spotpear", "type": "spotpear"}`, `"programMode": "upload"`. The 2025 editor used the `.ob` extension. |
| `NN_name.input.xml` | The workspace that was loaded into the 2025 editor before saving (the golden-harness fixtures of `openblocks/tools/legacy-python-generator/fixtures`, except 04) |
| `NN_name.deployed.py` | The Python the 2025 site generated for that workspace, read from its code panel |
| `capture.mjs` | The Playwright script that made them (headless Chromium; it selects the "SpotPear C3-1.44" device from the device library, closes the connect dialog that opens by itself, loads each XML, saves) |

## What the deployed 2025 site did differently from the golden harness

The golden harness runs an old checkout of the 2025 blocks; the site as deployed differed:

- **No "when timer expires" hat.** `event_whenspotpeartimerexpires` did not exist on the site, so fixture
  `04_timer` could not be made there; `04_timer_deployed` uses what the site had: `set timer [A ▾] to (ms)`
  with the timer chosen from a menu shadow (`spotpear_timer_menu_timer`, field `timer`), not a plain field.
- **Every number argument wrapped in `int(…)`** (`set_led(int(1))`, `draw_pixel(int(10), int(20), …)`).
- **Button-hat bodies not indented**: `def on_button_a():` followed by an unindented body, which fails on the
  board with an `IndentationError`; any 2025 program with a "when button pressed" hat could not run.
- The Events palette listed `event_whenspotpearpinbeingtouched` and `event_whenspotpeargesture`, which
  the site never defined (two empty red blocks).
- Fixtures 01, 05, 07 and 10 generated the same Python as the harness; 02, 03, 06, 08 and 09 differ only
  by the points above.

## Opening them in SpotPear Blocks

`test/playwright/legacy-2025-projects.spec.js` opens each file through File › Load from your computer (the
picker offers `.ob`, `src/lib/spotpear-project-files.js`) and checks: the C3 board in upload mode, the blocks on
`Sprite1`, no unknown opcode, the project title from the file name, and the generated Python equal to
`NN.expected.py` and accepted by CPython's parser (`UPDATE_LEGACY_2025=1` re-records). The VM upgrades each
file version by version when it loads it (`docs/design-project-upgrades.md`; the steps in `@spotpear/boards`:
`src/editor-upgrades.json` and `boards/spotpear-c3-minitv-144/upgrades.json`; tests in its `test/upgrades.test.js`
and scratch-vm `test/unit/devices_legacy_2025.js`). These files are format 0 and C3 blocks version 0:

- editor 0 → 1: OpenBlock's `argument_reporter_number` (a custom block's `%n` argument) becomes Scratch's
  `argument_reporter_string_number`;
- C3 0 → 1: the 2025 "set timer [A ▾]" menu block goes back into today's `TIMER` field, "A" → "1";
- C3 1 → 2: the pin field becomes the pin input with its menu (values kept: P1..P4 are today's pins 1..4), the
  text `SIZE` becomes the `FONT` dropdown (16 → `Montserrat-16`, 24 → `Montserrat-24`).

P0 has no C3 pin: it stays, and the pin plan marks the block ("pin 0 does not exist on this board"), which the
spec checks on `10_pins_wireless`.

`board-firmware/tests/c3_legacy_2025_programs.py` runs every `NN.expected.py` on the C3 with the fakes. The
custom-block body (TODO 100) and the timer callback (TODO 101) were fixed after these files showed them;
`10_pins_wireless` stops at pin 0 on purpose (TODO 102, decision 9 above).

## Firmware

The deployed site carried no firmware image (its bundle holds sounds and fonts only), and the 2025
`board_firmware` repository kept only the board overlay: its build cloned an unpinned `lv_micropython`.
A 2025-firmware MiniTV for the reflash test is therefore rebuilt from that overlay (the legacy backup's
`board-firmware/main`) during the bench phase.
