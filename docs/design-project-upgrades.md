# Design: upgrading saved projects version by version (2026-12-13)

The user's idea: keep the knowledge of how to convert a project from version N to N+1 in one place, so that a
project of any age is converted step by step to the latest. It replaces the load-time conversions that recognised
an old project by its shape alone (`scratch-vm/src/devices/legacy-blocks.js`). Decisions taken with the user
(amendable):

1. **Two version counters.** An **editor format** for changes to the blocks every project shares (Scratch and
   OpenBlock blocks), and a **blocks version per board** for changes to that board's own blocks. Boards change
   independently, so one counter would force a bump everywhere whenever one board changed.
2. **Plain integers**, independent of the release numbers (v2.0.0 …): most releases change no format.
3. **Where they are stored.** `project.json` carries `spotpear.format` and `device.blocksVersion`. Files without
   a stamp are classified:
   - format: an unstamped file is format **0** (the 2025 OpenBlock editor, an unstamped SpotPear Blocks file, or
     a plain Scratch project). Core steps from 0 must therefore be harmless on a plain Scratch project (they only
     touch OpenBlock opcodes Scratch never writes);
   - blocks version, for a project with a device: **0** when it was saved by the 2025 editor (OpenBlock's VM,
     `meta.vm` 0.x, no `spotpear` key), **1** when it was saved by SpotPear Blocks before the stamp
     (September to December 2026: the repository's demos, the bench projects).
   - A plain Scratch project (no device) runs no board steps. Saving a project without a device adds nothing
     (a pure Scratch project keeps Scratch's keys only); saving one with a device stamps both counters.
4. **A step is a frozen description of one change**, never a look-up in today's catalogue: it says what the
   blocks looked like then and what they became, so a later change to the catalogue cannot change what an
   old step does.
5. **Steps are data**: a small rule vocabulary applied to the saved `project.json`, so a board or pack served
   from a URL can ship its own steps without any code running from the web. Editor-wide steps use the same
   vocabulary (code would be allowed if a rule type ever does not fit).
6. **When they run**: when a project is loaded and when a sprite file is imported (sprites carry blocks; a sprite
   exported by SpotPear Blocks is stamped too). A project saved by a newer editor (or for a newer board block
   set) loads with a warning that some blocks may not load. Nothing is ever downgraded.
7. **Tests**: every step has a before/after test; before a version is bumped, a project saved at the old version
   joins the fixtures; every fixture loads, upgrades to the latest, generates the reviewed Python and runs on the
   fake board (as the ten 2025 files of `scratch-gui/test/fixtures/legacy-2025` do).
8. **The three conversions written so far move into the chain** (below), and `legacy-blocks.js` goes away.
9. **Pins of 2025 projects**: P1..P4 keep their numbers (the 2025 firmware's own `set_pin(1..4)` drove the same
   GPIOs as today's pins 1..4). P0 has no equivalent (it never worked, not even in 2025): it is **left as it is
   and the block is marked** with a red badge saying the pin does not exist on this board, so nothing is moved
   onto a pin the user did not choose. The C3 palette's pin default becomes a real pin (the first of the menu)
   instead of 0.

## The versions as they are

| Counter | Version | What it is |
|---|---|---|
| editor format | 0 | Unstamped: the 2025 OpenBlock editor, SpotPear Blocks before the stamp, plain Scratch |
| | 1 | The first stamped format (2026-12-13) |
| C3 blocks | 0 | The deployed 2025 site: `PIN` a field (values 0..4), "set timer" with a `spotpear_timer_menu_timer` input ("A".."E"), "show" with a `SIZE` field (14, 16, 24) |
| | 1 | SpotPear Blocks before the stamp (2026-09-07 to 12-13): either shape of `PIN` and of the text size (TODO 37 and the font dropdown came during this period) |
| | 2 | The first stamped C3 block set: `PIN` an input with the `pins`/`touchPins` menu, `TIMER` a field "1".."5", `FONT` a field `Montserrat-14` … |
| AMOLED, BOX | 1 | Their block sets as they are (no older shape exists) |

## The steps

| Scope | Step | Rules |
|---|---|---|
| editor | 0 → 1 | rename `argument_reporter_number` (a custom block's `%n` argument in OpenBlock) to `argument_reporter_string_number` |
| C3 | 0 → 1 | `spotpear_timer_setTimer`: the `TIMER` input's menu block (`spotpear_timer_menu_timer`, field `timer`) becomes the `TIMER` field, "A".."E" → "1".."5" |
| C3 | 1 → 2 | the `PIN` field of `setDigitalOutput`, `setPwmOutput`, `readDigitalPin`, `readAnalogPin` becomes a `PIN` input with a `spotpear_pin_menu_pins` shadow (field `pins`), of `pinTouched` with `spotpear_pin_menu_touchPins` (field `touchPins`), values kept; the `SIZE` field of `spotpear_display_show` becomes `FONT` (12/14/16/24 → `Montserrat-NN`, anything else `Montserrat-14`) |

The C3's 1 → 2 rules act only where the old shape is present, because an unstamped SpotPear Blocks file may
already have the new one.

## The rule vocabulary (applied to every target's `blocks` in the saved JSON)

| Rule | Does |
|---|---|
| `renameOpcode` `{from, to}` | every block with opcode `from` becomes `to` |
| `fieldToInput` `{opcode, field, input, shadow: {opcode, field}}` | a block of `opcode` with field `field` and no input `input`: the value moves into a new shadow block plugged into `input` |
| `inputToField` `{opcode, input, field, map?}` | a block of `opcode` whose input `input` holds only a shadow: the shadow's (single) field value, mapped, becomes field `field`; the input and the shadow go. An input with a reporter dropped on it is left alone |
| `renameField` `{opcode, from, to}` | the field `from` of blocks of `opcode` is renamed, unless `to` exists already |
| `mapField` `{opcode, field, map, otherwise?}` | the field's value is replaced through `map` (`otherwise` for values not in it; kept when absent) |

Steps live in `@spotpear/boards`: the editor steps in `src/upgrades/editor-steps.json`, a board's in
`boards/<id>/upgrades.json` named by the manifest (`"upgrades": "upgrades.json"`, `"blocksVersion": 2`); the
validator checks that the steps run without gaps from 0 to the manifest's `blocksVersion`. The engine
(`upgradeProject`) is pure: JSON in, JSON and a report of the steps applied out.

## As implemented (2026-12-13)

- **Engine** `@spotpear/boards` `src/upgrades.ts`: `applyRules`, `projectVersions`, `upgradeProject`,
  `upgradeSprite`, `stampProject`, `stampSprite`, `assertUpgrades`, `EDITOR_FORMAT` (1). The editor's steps are
  `src/editor-upgrades.json`; a bundled board's are `boards/<id>/upgrades.json` (loaded with the board as
  `upgrades`, checked against the manifest's `blocksVersion`; a bundled board with a `blocksVersion` above 1 must
  have them). The C3 manifest says `"blocksVersion": 2, "upgrades": "upgrades.json"`; the S3 boards stay at 1.
  `renameField` carries the value map itself (applied only to the values it moves), so re-running a step on a
  file that already has the new field changes nothing; `mapField` (every value) is for stamped steps only.
- **VM**: `loadProject` passes the validated JSON through `vm.upgradeProject` (report in `lastProjectUpgrade`)
  before deserializing and emits `PROJECT_NEWER_THAN_EDITOR` for a newer file; `_addSprite3` upgrades a sprite
  for the loaded device; `sb3.serialize` stamps a project with a device (`spotpear.format`,
  `device.blocksVersion`) and an exported sprite (`spotpear: {format, deviceId, blocksVersion}`); the board
  registry keeps each board's `upgrades` (`src/devices/project-upgrades.js` finds the board). `legacy-blocks.js`
  and its load-time conversions are gone.
- **Boards from a URL**: the GUI's loader fetches `manifest.upgrades` next to the manifest and
  `addBoardFromManifest(manifest, blocks, baseUrl, upgrades)` registers it.
- **GUI**: the `projectNewerThanEditor` alert ("This project was saved by a newer version of SpotPear Blocks. Some
  blocks may not load.").
- **Decision 9**: the pin plan marks a pin value the board does not have ("pin 0 does not exist on this board:
  choose one of IO1, IO6, IO7, IO20, IO21"; the ✗ tooltip, and the upload is blocked once a board is connected);
  `toDeviceInfo` opens a pin menu on the board's first pin when its declared default is no pin of the board (an
  empty "no pin" default, a pin of the board and any value the menu offers are kept: the engines' SDA/SCL keep
  their pins, SPI's CS and PDM's CLK keep "none").
- **Tests**: boards `test/upgrades.test.js` (rules, versions, chains, stamps, sprites, the C3 steps, the ten 2025
  files), `device-info.test.js` (the pin default), `pin-plan.test.js` (the missing pin); VM
  `devices_legacy_2025.js` (load, stamp, reload, newer, plain project, sprite round trip) and
  `devices_block-packs.js` (an unstamped file with the pin field); GUI `board-upgrades-url.test.js`; Playwright
  `legacy-2025-projects.spec.js` (all ten through File › Load, P0 marked); firmware
  `c3_legacy_2025_programs.py`. The 2025 text sizes 16 and 24 now survive (they had fallen back to 12).
