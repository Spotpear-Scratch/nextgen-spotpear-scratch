# Design: changing the board of a project (2026-12-16)

The user noticed (2026-12-15) that choosing another board in the device library keeps the program and the wiring
diagram, but nothing in them follows the new board. Measured on the C3 MiniTV → micro:bit switch in headless
Chrome before this work:

- every hardware block keeps the old board's opcode (`spotpear_pin_setDigitalOutput`, `event_whenspotpearbegin`),
  because a board's opcodes are `<deviceId>_<category>_<opcode>` and its hats `event_when<deviceId>…`;
- the Code tab goes on showing the **C3's Python** (`from spotpear import *`, `set_pin(1, 1)`), also after an
  edit, since the generator still knows the C3's blocks;
- the upload gate lets it through: `missingOpcodes` skips an opcode the report does not know, and the report only
  knows the loaded board's blocks;
- the Wiring tab exchanges the board part when it is next shown and drops, without a word, every wire whose pad
  name the new board does not have (all of them from the C3's `IO6` to the micro:bit's `P0`); until then the
  Code tab ignores the diagram, which is drawn for another board.

## Decisions (taken with the user, 2026-12-16)

1. **One step at the switch.** When a board is chosen while a project already has another board, the editor
   converts the project in one step, whichever way the board was chosen (device library, a board from an
   address): the blocks, the wiring diagram, then the Python. A new project, or a project without the old
   board's blocks or wires, is simply switched.
2. **Only exact blocks move.** A block moves to the new board when the new board has a block of the same category
   and opcode whose definition is identical: text, shape, arguments, the menus they use, its Python. That is the
   blocks of the shared block sets (`common:pin`, `common:display`, …) and the blocks two boards both define
   the same way (the 1.28 BOX and the 1.43 AMOLED). A look-alike is not moved: the C3 and the micro:bit both have
   "send wireless message", but their Python differs. No declaration of equivalence is written anywhere; the
   comparison is made on the two resolved catalogues.
   - **The start hat** (`kind: begin`) moves to the new board's start hat. Every board has exactly one; it means
     "the program starts here", and its setup code is by definition the board's own.
   - Other hats move by the same rule as blocks: the same name after `event_when<deviceId>` and the same
     definition (the BOX's and the AMOLED's "when button" hats).
   - A menu that lists pins (`source: pins…`) is compared by its source, and its value is moved by decision 4.
     A menu of engine numbers keeps its value when the new board has that number.
   - What a block says about itself without changing what it does is left out of the comparison: its `notes`
     and the default value of each argument (the BOX and the AMOLED give some arguments other defaults).
3. **A block that cannot move keeps the old board's opcode and is marked ✗.** It stays where it is, drawn as
   before, with the badge ✗ and "Not on the BBC micro:bit: this block is from the SpotPear C3-1.44"; it writes a
   comment instead of Python; the upload is refused and names it, until it is replaced or deleted. Choosing the
   old board again makes it valid again. A project saved with such blocks opens with them drawn and marked.
4. **The wiring finds compatible pads, and blocks follow.** The board part is exchanged at the switch (not when
   the Wiring tab is next shown), and every wire on a pad of the old board is moved to a pad of the new one:
   - a ground pad to a ground pad, a supply pad to a supply pad of the same voltage (pads may be shared);
   - a signal pad to a free pad with every capability the parts on its net ask for (`i2c` for SDA and SCL,
     `pwm` for a servo, `adc` for an analog output, `digital` otherwise), the pad of the same name first;
   - never a pad the board uses itself (`board-use`), a pad the rules refuse or mark as an error, or a pad another
     moved wire already took; pads with a warning tag (strapping, console) only when nothing else fits.
   - a bus line goes first to a pad printed for it (a pad whose note or label names SDA goes to SDA), so a bus is
     not wired crossed on a board that has the line on more than one pad (the micro:bit's P19 and P20).
   A block that names a part ("Servo 1") follows its wire as before. A block that names a bare pin takes the pad
   its wire moved to; a pin no wire uses moves to the pin of the same name, if the new board has one. A pin
   that cannot be moved is written as the old pin's name (`IO6`), which the pin plan reports ("pin IO6 does not
   exist on this board: choose one of P0, P1, …"): ✗ on that block and no upload until a pin is chosen.
5. **A wire that cannot be fitted leaves the part's pin unattached, and says so.** The wire is removed, and the
   diagram remembers the pin (`unattached`, saved with the project): the Wiring tab's problems list warns
   "Servo 1 · signal lost its wire when the board changed (was IO6 on the SpotPear C3-1.44)" until the pin is
   wired again or the part removed.
6. **A one-time summary with a way back.** After a switch that moved or marked anything, a dialog says what
   happened: how many blocks moved, which cannot run on the new board, which wires moved where (`IO6 → P1`) and
   which were left unattached. **Undo switch** puts the old board, the blocks and the diagram back exactly as
   they were; **Keep** closes it. The badges, the upload gate and the problems list carry the rest.

## How it is built

- `@spotpear/boards`: `matchingBlocks(from, to)` compares two resolved catalogues and returns the opcode map
  (blocks, menu shadows, hats) and which menus carry pins; `movePinValue` moves a pin value by decision 4;
  `fitBoardWires(diagram, catalogue, rules, partId)` exchanges the board part and returns the diagram, the pad
  map and the unattached pins; `markOtherBoards(report, board, others)` adds every other board's opcodes to a
  capability report as `missing`, with the reason "Not on the {board}: this block is from the {other}. Replace it
  or delete it." The checker reports each pin in `unattached` (`UNATTACHED`) and does not also report it as
  unpowered or unconnected.
- VM: `vm.switchBoard(device)` runs decision 1, emits `BOARD_SWITCHED` with the summary and returns it;
  `vm.undoBoardSwitch()` restores the record it kept and `vm.forgetBoardSwitch()` drops it. The capability report
  is passed through `markOtherBoards`, so the badges, the tooltips and the upload gate need nothing new.
  `vm.otherBoardOf(opcode)` names the board of a block left behind; `vm.otherBoardsInProject()` gives those
  boards' categories, made without loading the board (`extensionManager.otherBoardCategories`). A project that
  uses another board's blocks loads without trying to load that board as an extension, and a board is never
  saved in the project's extension list.
- Generator: `generator.otherBoard` (set by the GUI) names the blocks of another board. Such a statement writes
  `# ✗ <opcode>: not on the <board>, it is a block of the <other>` and the stack goes on; a reporter gives `None`
  and writes the comment before the program; a hat writes the comment and leaves its stack out.
- GUI: device selection (`lib/boards/select-device.js`) calls `switchBoard`; the dialog
  (`components/spotpear-board-switch`) opens on `BOARD_SWITCHED`, closing it keeps the switch; the workspace
  defines the other boards' blocks before it is drawn, and the Python is made again when the board or the
  workspace changes. Without a board connected, a block of another board keeps its ✗ (the other badges show
  "?"). The Wiring tab exchanges a board it finds on the diagram with the same `fitBoardWires`. The dialog's
  texts, the reason and the checker's sentence are in the seven language packs (machine drafts).
