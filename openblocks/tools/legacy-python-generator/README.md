# legacy-python-generator

Headless "golden reference" harness that runs the **old** OpenBlock Python generator
(the scratch-blocks fork in `Web-Polyfill-Serial/openblock-blocks`) for the spotpear device,
so output from the new generator can be diffed against it mechanically.

Nothing about the old generator or the old block definitions is re-implemented here:
the prebuilt old bundles are executed inside a jsdom window and the spotpear block JSON is
produced by the old `openblock-vm` runtime's own `_convertForScratchBlocks` on the real `getInfo()`.

## Running

Use the project-local Node 20 (the old bundles are pre-ES2020 CommonJS):

```sh
source .tools/env-node20.sh                     # from the repository root
cd openblocks/tools/legacy-python-generator
npm install                      # jsdom only; done once

node gen.mjs fixtures/02_draw_shapes.xml      # Python on stdout, nothing on stderr
node gen.mjs --list-blocks                    # type <TAB> device|builtin <TAB> python|-
node gen.mjs --describe spotpear_display_show # block JSON, default XML, live inputs/fields
node gen.mjs --table                          # the opcode table below (markdown)
node gen.mjs --check-fixtures                 # regenerate every fixtures/*.xml and diff with *.expected.py (exit 1 on drift)
node gen.mjs --regen-fixtures                 # rewrite fixtures/*.expected.py
node gen.mjs --dump-block-json                # refresh block-json/spotpear.json from the old VM
```

`--snapshot` on any command uses `block-json/spotpear.json` instead of running the old VM.
`LEGACY_VM_DIR=<path>` points at another old `openblock-vm` checkout (must have `node_modules`);
`LEGACY_VM_DIR=` (empty) forces the snapshot. `LEGACY_LOCALE` (default `en`) selects the
`ScratchMsgs` locale, exactly like the old GUI's `setLocale`.

Exit status: 0 on success, 1 on generator/XML error (message on stderr), 2 on usage error.
A whole run takes about 0.4 s.

## What is executed (and where it came from)

| file | origin | role |
|---|---|---|
| `vendor/vertical.js` | `openblock-blocks/dist/vertical.js` | webpack `commonjs2` bundle (`webpack.config.js`, entry `shim/vertical.js`) that already contains `blockly_compressed_vertical.js`, `blocks_compressed_vertical.js`, `msg/messages.js` and `msg/scratch_msgs.js`; exports the `Blockly`/`ScratchBlocks` namespace. This is what `import ScratchBlocks from 'openblock-blocks'` resolved to in the old GUI (`package.json` `main`). |
| `vendor/arduino_compressed.js` | `openblock-blocks/arduino_compressed.js` | `Blockly.Arduino`. Required because `python_compressed.js` references `Blockly.Arduino.math_number` at load time; the old GUI's `lib/code-generator.js` imports it first, so does this harness. |
| `vendor/python_compressed.js` | `openblock-blocks/python_compressed.js` | `Blockly.Python` (generators/python/*.js compiled by build.py). |
| `vendor/SHA256SUMS`, `vendor/SOURCE_COMMIT.txt` | | provenance of the copies (openblock-blocks commit `fb562ce6`, 2025-10-07). |
| `block-json/spotpear.json` | produced by `--dump-block-json` | snapshot of the VM's converted categories (block JSON + palette XML + menus), from openblock-vm commit `e6cdeb45`. Used only when the VM checkout is unavailable. |

The generator modules do `require('openblock-blocks')`; `lib/load-legacy.cjs` installs a
`Module._resolveFilename` hook that maps that bare specifier onto `vendor/vertical.js`, so the
vendored files are byte-identical to the originals (compare against `vendor/SHA256SUMS`).

### How the spotpear block JSON is obtained

`lib/legacy-vm.cjs` requires the old VM from `../Web-Polyfill-Serial/openblock-vm` (next to the repository)
(CommonJS, `node_modules` present) and runs the same path the old GUI used:

```
new VirtualMachine()
vm.extensionManager.loadDeviceURL({deviceId: 'spotpear', type: 'spotpear', pnpidList: []})
  -> ExtensionManager._registerInternalExtension(new OpenBlockSpotpearDevice(runtime))
  -> _prepareExtensionInfo (category.id becomes `spotpear_<id>`) / _prepareBlockInfo / _prepareMenuInfo
  -> Runtime._registerExtensionPrimitives -> _fillExtensionCategory
     -> _buildMenuForScratchBlocks, _convertForScratchBlocks -> _convertBlockForScratchBlocks -> _convertPlaceholders
  -> Runtime.SCRATCH_EXTENSION_ADDED {categoryInfoArray}
```

`lib/define-blocks.cjs` then mirrors `openblock-gui/src/containers/blocks.jsx` `handleExtensionAdded`:
per category, `ScratchBlocks.defineBlocksWithJsonArray()` on the custom field types, the menus, then
the blocks (that installs `Blockly.Blocks[type] = {init () { this.jsonInit(json); }}`).
The hat blocks `event_whenspotpearbegin`, `event_whenspotpearbuttonpressed`, `event_whenspotpeartimerexpires`
come from `blocks_compressed_vertical.js` (`blocks_vertical/device.js`) inside the bundle.

Only one VM module is stubbed: `src/util/scratch-link-websocket.js` (it `require()`s binary
`.firmware` files, a syntax error under plain Node, and has nothing to do with block conversion).
`minilog` is disabled after the VM loads because it writes to **stdout**.

### Harness-side shims (headless only, no effect on generated code)

* `Blockly.ScratchMsgs.setLocale('en')` is called after loading, as the old GUI does. This is
  required: `event_whenspotpeartimerexpires` uses `Blockly.Msg.EVENT_WHENSPOTPEARTIMEREXPIRES`, which
  only exists in the `scratch_msgs.js` locale table (`msg/messages.js` spells it `...EXPIRED`);
  without the locale the hat has no `TIMER_OPTION` field and the generator emits `on_timer_trigger_timernull`.
* `Blockly.mainWorkspace` is pointed at the headless workspace while generating, because
  `control_forever`/`control_repeat`/... read `Blockly.mainWorkspace.options.pathToMedia` in `init()`.
* `Blockly.Block.prototype.initSvg/render` are no-ops: `procedures_prototype.domToMutation` creates
  `argument_reporter_*` blocks and calls `initSvg()` on them unconditionally.

## Authoring fixture XML

scratch-blocks vertical XML, as saved by the old GUI (`Blockly.Xml.workspaceToDom`):

```xml
<xml xmlns="http://www.w3.org/1999/xhtml">
  <variables><variable type="" id="var-score">score</variable></variables>
  <block type="event_whenspotpearbegin" x="40" y="40">
    <next>
      <block type="spotpear_display_drawPixel">
        <value name="X"><shadow type="math_number"><field name="NUM">10</field></shadow></value>
        <value name="Y">
          <shadow type="math_number"><field name="NUM">10</field></shadow>
          <block type="operator_add">   <!-- a real block on top of the shadow wins -->
            <value name="NUM1"><shadow type="math_number"><field name="NUM">4</field></shadow></value>
            <value name="NUM2"><shadow type="math_number"><field name="NUM">6</field></shadow></value>
          </block>
        </value>
        <value name="COLOR"><shadow type="colour_picker"><field name="COLOUR">#ff0000</field></shadow></value>
      </block>
    </next>
  </block>
</xml>
```

* Menus whose `acceptReporters` is false (all spotpear menus except `pin/level`) are **dropdown fields
  on the block itself**: `<field name="PIN">2</field>`, not a `<value>`/`<shadow>`.
* `pin/level` accepts reporters, so `LEVEL` is a `<value>` holding the shadow
  `<shadow type="spotpear_pin_menu_level"><field name="level">1</field></shadow>` (field name is the
  menu name, lower-case).
* Statement inputs: `<statement name="SUBSTACK">`, `SUBSTACK2` for the else branch.
* Variables: `<field name="VARIABLE" id="var-x" variabletype="">name</field>`, plus the `<variables>` header.
* Procedures: see `fixtures/08_procedure.xml`; argument reporters are `argument_reporter_number`
  (`%n`), `argument_reporter_string` (`%s`), `argument_reporter_boolean` (`%b`). The generic
  `argument_reporter_string_number` exists as a block but has **no** Python generator in the old build.
* Use `--describe <opcode>` for any block (device or builtin) to see its live inputs, fields, option
  values and, for device blocks, the exact palette XML the VM emitted.

### Hat blocks (from `blocks_compressed_vertical.js`)

| opcode | fields | Python |
|---|---|---|
| `event_whenspotpearbegin` | none | imports + `init_display()`; body at top level; `pass` if empty |
| `event_whenspotpearbuttonpressed` | `<field name="KEY_OPTION">` in `a`, `b`, `ab` | `def on_button_<key>()` + `if button_<key>.is_pressed(): on_button_<key>()` inside `repeat()` |
| `event_whenspotpeartimerexpires` | `<field name="TIMER_OPTION">` in `1`..`5` (A..E) | `def on_timer_trigger_timer<n>(timer)` |

### Spotpear opcodes (generated by `node gen.mjs --table`)

| opcode | kind | Python gen | block text | XML authoring: inputs / fields |
|---|---|---|---|---|
| **spotpear_pin** (Pins) | | | | |
| `spotpear_pin_menu_pins` | menu (shadow) | no | dropdown | `<shadow type="spotpear_pin_menu_pins"><field name="pins">v</field></shadow>` v in 0, 1, 2, 3, 4 |
| `spotpear_pin_menu_level` | menu (shadow) | yes | dropdown | `<shadow type="spotpear_pin_menu_level"><field name="level">v</field></shadow>` v in 1, 0 |
| `spotpear_pin_menu_touchPins` | menu (shadow) | no | dropdown | `<shadow type="spotpear_pin_menu_touchPins"><field name="touchPins">v</field></shadow>` v in 0, 1, 2 |
| `spotpear_pin_setDigitalOutput` | command | yes | set digital pin %1 out %2 | `<field name="PIN">` in 0, 1, 2, 3, 4; `<value name="LEVEL">` shadow `spotpear_pin_menu_level` field `level` default `1` |
| `spotpear_pin_setPwmOutput` | command | yes | set pwm pin %1 out %2 | `<field name="PIN">` in 0, 1, 2, 3, 4; `<value name="OUT">` shadow `math_uint10_number` field `NUM` default `1023` |
| `spotpear_pin_readDigitalPin` | reporter (Boolean) | yes | read digital pin %1 | `<field name="PIN">` in 0, 1, 2, 3, 4 |
| `spotpear_pin_pinTouched` | reporter (String) | yes | pin %1 is touched | `<field name="PIN">` in 0, 1, 2 |
| **spotpear_timer** (Timers) | | | | |
| `spotpear_timer_menu_timers` | menu (shadow) | no | dropdown | `<shadow type="spotpear_timer_menu_timers"><field name="timers">v</field></shadow>` v in 1, 2, 3, 4, 5 |
| `spotpear_timer_setTimer` | command | yes | set timer %1 to %2 milliseconds | `<field name="TIMER">` in 1, 2, 3, 4, 5; `<value name="VALUE">` shadow `math_number` field `NUM` default `1023` |
| **spotpear_display** (Display) | | | | |
| `spotpear_display_menu_ledStatus` | menu (shadow) | no | dropdown | `<shadow type="spotpear_display_menu_ledStatus"><field name="ledStatus">v</field></shadow>` v in 1, 0 |
| `spotpear_display_menu_fontSize` | menu (shadow) | no | dropdown | `<shadow type="spotpear_display_menu_fontSize"><field name="fontSize">v</field></shadow>` v in 14, 16, 24 |
| `spotpear_display_setLED` | command | yes | set LED %1 | `<field name="STATE">` in 1, 0 |
| `spotpear_display_drawPixel` | command | yes | draw pixel at x:%1y:%2 in %3 | `<value name="X">` shadow `math_number` field `NUM` default `10`; `<value name="Y">` shadow `math_number` field `NUM` default `10`; `<value name="COLOR">` shadow `colour_picker` |
| `spotpear_display_drawLine` | command | yes | draw line starting at x1:%1y1:%2 going to x2:%3y2:%4 in %5 and %6 thickness | `<value name="X1">` shadow `math_number` field `NUM` default `10`; `<value name="Y1">` shadow `math_number` field `NUM` default `10`; `<value name="X2">` shadow `math_number` field `NUM` default `50`; `<value name="Y2">` shadow `math_number` field `NUM` default `50`; `<value name="COLOR">` shadow `colour_picker`; `<value name="WIDTH">` shadow `math_number` field `NUM` default `1` |
| `spotpear_display_drawCircle` | command | yes | draw circle starting at x:%1y:%2 with radius:%3 in %4 | `<value name="X">` shadow `math_number` field `NUM` default `10`; `<value name="Y">` shadow `math_number` field `NUM` default `10`; `<value name="RADIUS">` shadow `math_number` field `NUM` default `8`; `<value name="COLOR">` shadow `colour_picker` |
| `spotpear_display_drawRectangle` | command | yes | draw rectangle starting at x:%1y:%2 with width:%3 and height:%4 in %5 | `<value name="X">` shadow `math_number` field `NUM` default `10`; `<value name="Y">` shadow `math_number` field `NUM` default `10`; `<value name="WIDTH">` shadow `math_number` field `NUM` default `10`; `<value name="HEIGHT">` shadow `math_number` field `NUM` default `10`; `<value name="COLOR">` shadow `colour_picker` |
| `spotpear_display_showImage` | command | yes | show image %1 | `<value name="VALUE">` shadow `matrix` field `MATRIX` default `0101010101100010101000100` |
| `spotpear_display_showImage16x16` | command | yes | show image %1 | `<value name="VALUE">` shadow `matrix16x16` field `MATRIX` default `0101010101100010101000100010101010110001010100010001010101011000101010001000101010101100010101000100010101010110001010100010001010101011000101010001000101000100010101010110001010100010001010101011000101010001000101010101100010101000100010101010110001010100` |
| `spotpear_display_show` | command | yes | show %1 at x:%2y:%3 in %4 with size %5 | `<value name="TEXT">` shadow `text` field `TEXT` default `Hello OpenBlock`; `<value name="X">` shadow `math_number` field `NUM` default `10`; `<value name="Y">` shadow `math_number` field `NUM` default `10`; `<value name="COLOR">` shadow `colour_picker`; `<field name="SIZE">` in 14, 16, 24 |
| `spotpear_display_clearDisplay` | command | yes | clear screen | (none) |
| `spotpear_display_setBackgroundColor` | command | yes | set background to %1 | `<value name="COLOR">` shadow `colour_picker` |
| `spotpear_display_rgb` | reporter (String) | yes | r%1 g%2 b%3 to hex | `<value name="RED">` shadow `math_uint8_number` field `NUM` default `128`; `<value name="GREEN">` shadow `math_uint8_number` field `NUM` default `128`; `<value name="BLUE">` shadow `math_uint8_number` field `NUM` default `128` |
| **spotpear_sensor** (Sensor) | | | | |
| `spotpear_sensor_menu_keys` | menu (shadow) | no | dropdown | `<shadow type="spotpear_sensor_menu_keys"><field name="keys">v</field></shadow>` v in a, b |
| `spotpear_sensor_buttonIsPressed` | reporter (Boolean) | yes | %1 button is pressed? | `<field name="KEY">` in a, b |
| **spotpear_wireless** (Wireless) | | | | |
| `spotpear_wireless_menu_channel` | menu (shadow) | no | dropdown | `<shadow type="spotpear_wireless_menu_channel"><field name="channel">v</field></shadow>` v in 0..83 (84 values) |
| `spotpear_wireless_openWirelessCommunication` | command | yes | open wireless communication | (none) |
| `spotpear_wireless_closeWirelessCommunication` | command | yes | close wireless communication | (none) |
| `spotpear_wireless_resetWirelessCommunication` | command | yes | reset wireless communication | (none) |
| `spotpear_wireless_sendWirelessMessage` | command | yes | send wireless message %1 | `<value name="TEXT">` shadow `text` field `TEXT` default `Hello OpenBlock` |
| `spotpear_wireless_receiveWirelessMessage` | reporter (String) | yes | receive wireless message | (none) |
| `spotpear_wireless_setWirelessCommunicationChannel` | command | yes | set wireless communication channel as %1 | `<field name="CH">` in 0..83 (84 values) |
| **spotpear_console** (Console) | | | | |
| `spotpear_console_consolePrint` | command | yes | print %1 | `<value name="TEXT">` shadow `text` field `TEXT` default `Hello OpenBlock` |

Builtin blocks used by the fixtures (input names): `control_wait DURATION(math_positive_number)`,
`control_repeat TIMES(math_whole_number) SUBSTACK`, `control_forever SUBSTACK`,
`control_if CONDITION SUBSTACK`, `control_if_else CONDITION SUBSTACK SUBSTACK2`,
`data_setvariableto VARIABLE VALUE(text)`, `data_changevariableby VARIABLE VALUE(math_number)`,
`data_variable VARIABLE`, `operator_add/subtract/multiply/divide NUM1 NUM2(math_number)`,
`operator_join STRING1 STRING2(text)`, `operator_equals/gt/lt OPERAND1 OPERAND2(text)`,
`operator_and/or OPERAND1 OPERAND2 (Boolean, no shadow)`, `operator_not OPERAND`,
`operator_random FROM TO(math_number)`.

## Fixtures

| file | exercises |
|---|---|
| `01_empty_hat.xml` | bare `event_whenspotpearbegin` |
| `02_draw_shapes.xml` | setBackgroundColor, drawPixel, drawLine, drawCircle, drawRectangle, show (text, join, rgb reporter, SIZE field), clearDisplay; literal and arithmetic-operator inputs |
| `03_led.xml` | setLED on/off with `control_wait` |
| `04_timer.xml` | setTimer A/B (literal and operator value) + three "when timer expires" hats (one empty) |
| `05_matrix.xml` | showImage 5x5 and showImage16x16 |
| `06_control.xml` | repeat / if / if-else / empty if / wait / forever, with buttonIsPressed and readDigitalPin conditions |
| `07_variables_operators.xml` | two variables, set/change, add/join/equals/and/not/random, consolePrint |
| `08_procedure.xml` | `procedures_definition` + `prototype` ("blink %n times") + `procedures_call` |
| `09_button_hat_forever.xml` | two button hats + begin hat with forever (shows the `repeat()` plumbing) |
| `10_pins_wireless.xml` | setDigitalOutput (level menu shadow and reporter), setPwmOutput, pinTouched, wireless open/channel/send/receive/reset/close |

`*.expected.py` files are the old generator's verbatim output for the matching XML. They are
golden truth, quirks included; the quirks below are properties of the old generator, verified
against its sources in `openblock-blocks/generators/python/`.

## Caveats (real old-generator behaviour, not harness bugs)

* `spotpear_display_show`: `SIZE` is a dropdown *field*, but the generator reads it with
  `valueToCode(block, 'SIZE')`, so the size is **always `14`** whatever the field says.
* Procedures: `procedures_definition` emits `def name(args):` but the body is appended by `scrub_`
  **without indentation** (it only indents under `event_whenarduinobegin`), and `procedures_call`
  ends the line with `;`. `%n`/`%s`/`%b` become `N`/`S`/`B` in the function name (`blink_N_times`).
* Colours: `colour_picker` returns the raw `#rrggbb`; spotpear generators turn the leading `#` into
  `0x`. `spotpear_display_rgb` is folded to a **decimal constant at generation time** with JavaScript
  arithmetic on the input *code strings*: literals are clamped to 0..255 (`255,128,0` -> `16744448`),
  and any non-literal input (a variable, an operator) is coerced by `<<` to 0 (`r,300,7` -> `65287`).
  There is no runtime `rgb()` call in the emitted Python.
* `spotpear_pin_pinTouched` is a **String** reporter (not Boolean) so it cannot be plugged into
  `if` directly; `readDigitalPin` and `buttonIsPressed` are Boolean.
* `data_setvariableto` with a numeric-looking text shadow (`'0'`) is emitted as a number (`0`).
* `control_forever` (and `wait_until`/`repeat_until`) directly under `event_whenspotpearbegin` add
  `repeat()` to the loop body and switch off the implicit `while True: repeat()` footer. Button-hat
  polling lives in `def repeat()`.
* Variables are declared (`x = 0`) before the imports block; hats with bodies emit `global` lists
  when variables exist.
* The wireless blocks add `import radio` (micro:bit heritage).
* `event_whenspotpearpinbeingtouched` has a Python generator but no block definition in the bundle,
  so it cannot appear in a workspace.
* Block ids are irrelevant to the output; `x`/`y` attributes are ignored. Top-level stacks are
  generated in `workspace.getTopBlocks(true)` order (sorted by position, then insertion).
* Only the `en` locale was exercised. The block *text* is locale dependent but input/field names
  are not.
