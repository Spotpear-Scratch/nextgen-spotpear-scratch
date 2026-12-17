# Design: kits and part versions (2026-12-17)

A **kit** is a board with parts already joined to it and the blocks that drive them, chosen as one tile in the
device library. The first is the BBC micro:bit in Siyeenove's Pybit robot car (M1C0001). The user owns a Pybit
and a micro:bit V2 (I2C scan 2026-12-17: the Pybit's helper chip answers at 0x2A).

Kits bring out a question that already existed for the micro:bit alone: **which version of the hardware is
this?** A micro:bit V1 shares P9 with its LED display and has no microphone, speaker or touch logo, and the Pybit
puts its IR receiver on P9. So a kit asks for the version of each of its parts that has several, shows what
differs, and warns where the choice matters.

## Decisions (taken with the user, 2026-12-16)

1. **Versions are a general feature, not a micro:bit case.** Any part may list versions, the board included. A
   version may change what the part's pins do, what it has (features, API), its facts (memory, current) and its
   picture. The micro:bit's V1/V2 (`manifest.json` `variants`, docs/design-microbit.md) is the first board with
   versions; a part's versions are written in its `part.yaml` under `variants`.
2. **What differs is worked out from the catalogue, not written by hand.** One pure function,
   `compareVariants` in `spotpear-boards`, takes a board (or part) with versions and what a kit uses of it, and
   returns the rows that differ between the versions, each with a status per version (`ok`, `warn`, `missing`),
   the reason and, when there is one, the way around it. Every screen that talks about versions is fed by it:
   the version question, the ⓘ next to the V1 | V2 switch, the kit tile's note. A new kit or a new version adds
   rows without screen work.
   - **Pins:** a pin the kit uses that a version uses itself (`usedByBoard`, with its `function`): `warn`, with
     the version's `remedy` for that pin when it has one ("Turn the LED display off with display.off()").
   - **Features and API:** what a version is without (`without`) that the kit's packs or blocks call:
     `missing`. What a version lacks that the kit does not use is still listed, as information.
   - **Facts:** each fact a version states (`ram`, `flash`), side by side; a fact is never turned into a
     warning by an estimate (no "your program will not fit").
   - **Notes:** a kit may add a hand-written note per version ("NeoPixels: V2 recommended").
3. **Two new things on a version: `facts` and pin `remedy`.** `facts` are numbers with a unit known to the
   editor (`ram` and `flash` in bytes). A pin's `remedy` is a short text, translated like the rest of the
   manifest, that says how to free the pin.
   As built: a version also says how it `looks` ("Gold touch logo on the front."), shown under its picture, and
   may name what it is without in words: `lacks: [{label, without}]` gathers `without` entries under one label
   ("Speaker, microphone and touch logo"), so the comparison shows one row in words instead of one per API name.

4. **A kit is a file of its own**, `kits/<id>/kit.yaml` in `spotpear-boards`, with a JSON schema:
   - its name, description, vendor, icon and links, in the 7 languages;
   - the board, the versions of it the kit supports, and the one it recommends;
   - its parts, each with the versions it allows and the one it recommends, and how it is joined to the board;
   - the block packs it loads;
   - optional notes per version.
5. **A kit is a starting point.** Choosing it sets the board, loads its packs and lays its parts out on the
   Wiring tab joined as the kit says; the person may add parts and wires afterwards. The parts joined by the kit
   cannot be unplugged from it, only removed with the kit's other parts.
6. **"Plugged in" is the one new kind of join.** A part with a socket for the board's edge (the Pybit) is joined
   pin for pin: the diagram records `plugs: [{part, header, into: {part, header}}]`, and the nets treat every
   pair of pins as a wire. Every existing check (shared pins, voltage, I2C addresses) applies unchanged. The
   board is drawn in the socket; no wires are drawn for the join.

   As built (`src/wiring/plugs.ts` in the boards package). The headers are joined by position, so they must
   have as many pins (else `PLUG-MISMATCH`, an error); a socket contact the car leaves unconnected is `nc` and
   joins nothing, so the board's own use of P3 to P7, P10 and P11 is not reported as shared with the car. The
   plugged part's place is derived, not kept: `placePlugged` turns it so its header runs the way the socket
   does and puts the first pins on each other; the Wiring tab applies it when it draws and when it settles the
   diagram, dragging the board drags the car, the socket's pads are not drawn under the board's, and removing
   the car removes the plug. A change of board keeps a plug only when the new board has the same header with as
   many pins. The car's 3V is `passive`: two `power-out` pins on one wire are refused, and the micro:bit's 3V
   pad is one.
7. **The version is asked, not detected, apart from the board's banner.** Choosing a kit asks once for each
   part with more than one allowed version, with the comparison table under the pictures. A board that says
   what it is on connect (the micro:bit's banner) sets its version as today. Detecting a part's version (the
   Pybit's register 0x00) is for later.
8. **The answer belongs to the person's hardware**, so it is remembered in the browser as today
   (`spotpear.boardVariants`). A project records the kit it was made from (`spotpearKit` in the project's
   metadata), so it reopens as the same kit.
   As built: the GUI lists each bundled kit as a tile after its board (`lib/boards/kits.js` `withKitEntries`).
   Choosing it selects the board, adds the kit's packs (remembered like packs added by hand), lays the kit out
   on the Wiring tab (`kitDiagram`: what the diagram already has stays), records `spotpear.kit = {id}` in the
   project (`vm.setKit`) and emits `KIT_CHOSEN`, which opens the version question with the kit's recommended
   version in force. The ⓘ at the end of the V1 | V2 switch opens the same table, for the project's kit or for
   the board alone.

9. **The Pybit's blocks are a pack written by hand**, from Siyeenove's MIT-licensed MakeCode extension
   (`pxt_pybit`): its register map and its block wording, credited in the pack. The MakeCode importer
   (README.MakeCode.md) drafted it; the draft was reviewed and corrected block by block. What MicroPython
   cannot do (the IR "on receiving" event, which needs a background decoder, and the Bluetooth app commands) is
   left out, not faked.
10. **A pack driver on a board without folders goes to the top level.** A micro:bit has one flat directory, so
    a pack's driver module (`pybit.py`) is written next to `main.py` instead of to `/lib/`; MicroPython finds
    it there. Sprites and sounds still need folders and are still refused on such a board.

## Not in this branch

- Versions on parts other than boards carry data only for the schema and the comparison; no part in the
  catalogue has versions yet (candidates: the SSD1306/SH1106 OLEDs, SG90/MG90S servos).
- Version detection by I2C (decision 7), and the AI Dog as a kit (the hardware has not arrived).
- Signed vendor packs and the vendor key registry (discussed 2026-12-16): a design of its own.
