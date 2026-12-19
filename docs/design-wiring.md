# Design: the Wiring tab and the parts catalogue (2026-12-14)

The user asked for a wiring tab like KBlock's with a catalogue of parts, pins labelled from the
catalogue, rule sets that stop mistakes (GND to 5 V, TX to TX) with a toast that gives the reason,
a simple file format for describing boards and parts, and the wiring driving the pin assignments
and block sets of the Code tab. Scope decided 2026-12-14: the Wiring tab and its catalogue first;
the ESP32-DevKitC-32E board and a graphical catalogue editor are later work. Decisions (amendable):

## What is built

1. **A part is described by facts about its pins, in `part.yaml`.** One file per part
   (`packages/spotpear-boards/parts/<id>/part.yaml`, and `boards/<id>/part.yaml` beside a board's
   manifest). Each pin has a type (`power-out`, `power-in`, `ground`, `out`, `in`, `io`,
   `open-drain`, `analog`, `passive`, `nc`), and where known its voltage, the voltage it tolerates
   or needs, its current, a signal role (`i2c.sda`, `uart.tx`, `pwm.in`), tags (`strapping`,
   `console`) and a note. Headers list the pins per side of the body, so the drawing needs no
   artwork and no coordinates. A board's GPIO numbers, firmware ids and capabilities are taken from
   its manifest, so they are written once; a pin the manifest marks `usedByBoard` (a column of the
   micro:bit's LED display, a button) gets the tag `board-use`, and a part wired to it is a warning
   that says what the board uses the pin for. The details pane shows that use under the pin.
2. **YAML for files people write, JSON for files programs write.** `part.yaml` and the rule sets
   are YAML 1.2 restricted to what JSON can say (no anchors, aliases, merge keys or custom tags;
   duplicate keys are errors), parsed with the `yaml` package. The diagram in the project file is
   JSON. A pin id that looks like a number must be quoted (`"34"`); the validator says so.
3. **Rules are data, not a language.** A rule set (`rules/electrical.yaml`) has four tables: a
   matrix of pin-type pairs, a table of signal roles (which roles may share a net, which
   capability the board pin needs), levels for the named checks the engine implements, and rules
   for tagged pins. Every entry has a stable code (`SHORT-CIRCUIT`), a level and a message with
   placeholders. The model follows the ERC matrices of KiCad, OrCAD Capture and SKiDL and the named
   audits of Allegro and Valydate; no code or data was copied from them.
4. **Four levels.** `refuse`: the wire is not drawn. `error`: drawn, and will block upload once
   the Code tab reads the diagram. `warning` and `info`: drawn and listed.
5. **Checks judge whole nets.** Wires and the pins a part joins inside itself (a breadboard rail,
   two ground pads) are merged into nets; a wire is judged by the net it would create, and only by
   what it newly causes. A short through a breadboard rail is still a short.
6. **Three protections cannot be lowered by a rule set:** `SHORT-CIRCUIT` (supply to ground),
   `SUPPLY-CLASH` (two supplies) and `OVER-VOLTAGE`. A catalogue from elsewhere must not be able to
   allow them. Among findings of one level a protection is reported first.
7. **A fact that is not stated yields no finding.** A pin without a voltage is not checked for
   voltage. Parts can be described roughly first and precisely later.
8. **The diagram is saved in the project** as `spotpear.wiring`: `{version, parts: [{id, part,
   name, x, y, rotation}], wires: [{id, from, to, color}]}`, positions in pin pitches, pin
   references `<instance>:<pin>`. A project that never used the tab (only the board, no wire)
   carries no diagram. A diagram that fails validation is ignored with a console warning; the
   project still opens.
9. **The board on the diagram is the project's board** (instance id `board`). It is placed when
   the tab is opened, exchanged when another board is chosen (wires to pads the new board lacks are
   dropped) and cannot be deleted. A board without a `part.yaml` (the AMOLED has no pads) shows a
   notice instead of a canvas.
10. **The tab takes the whole width** in both program modes: parts list, canvas, details pane,
    problems list. Neither the stage nor the hardware panel shows beside it.
11. **Drawing a wire:** drag from one pad to another, or click one pad and then the other. While
    the wire is drawn every other pad shows whether it would accept it (green ring, amber ring,
    dimmed), and the hint line under the canvas gives the reason for the pad under the pointer. A
    refused wire flashes dashed red and a toast gives the reason and the code; a wire accepted
    with a warning also raises a toast.
12. **The canvas is hand-written SVG**, not React Flow. Reason: the editor's CSS goes through CSS
    modules, which would rewrite the class names of React Flow's stylesheet; and the layout of a
    part (pads on a grid from its headers, quarter-turn rotation) was already computed by the
    engine. Cost: pan, zoom, drag and selection are ours to maintain (about 500 lines).
13. **Wire colours:** black on ground, red on a supply, otherwise the signal colour used least so
    far; changeable in the details pane.
14. **Undo and redo** cover every edit (up to 100 steps); the board being placed or exchanged by
    the editor is no step.
15. **Checker messages are English** in the engine. Each carries its code, the sentence it was
    made from and the values that fill it, so the GUI says it in the app's language (decision 37)
    without changing the engine.

## Second pass (agreed 2026-12-14, built in stages)

The user reviewed the first build against the wiring editor in the Codex checkout
(`docs/design-wiring-editor.md` there) and asked for the following. Stage numbers say where each
is built; `docs/TODO.md` section G says what is done.

### Parts and their files (stage 1)

20. **A part has an outline:** `rect` (default, sized from its pads or given), `circle`
    (`diameter`) or `polygon` (`points`). Boards are not all rectangles: the S3 BOX is round.
    The electrical checker and the saved diagram do not know about shape. A board whose versions
    look different says so in `variants`, by the id of the manifest's variant: that version's
    `art` and `outline` (the same kind of shape, the same box). The micro:bit V1 and V2 do.
21. **Pads are placed four ways,** one per header: `side` (an edge of a rectangle), `edge` (the
    n-th edge of a polygon), `arc` (between two angles of a circle, clockwise from the top) or
    `at` (explicit coordinates, for pads inside the body). `step` spaces the pads (default one
    pitch), `inset` moves a row inwards from the edge. Every pad has an outward direction; a pad
    that is off the grid or inside the body leaves by a straight stub to the first free grid
    point, where routing starts. Rotation stays in quarter turns.
22. **Parameters.** `params` in `part.yaml` declares values the user sets per placed part (a
    resistor's ohms, a supply's volts): `number` (with `units`, `presets`, `min`, `max`),
    `choice` or `boolean`. A pin fact may name one (`volts: $voltage`). Values are saved in the
    instance's `config` in the base unit. The details pane draws the inputs from the declaration,
    so a part from elsewhere needs no code.
23. **Controls.** `controls` lists what is on a part but cannot be wired (the MiniTV's K1, K2,
    RESET and BOOT keys) with a place, and a GPIO number where there is one. They are drawn and
    named; no wire starts there.
24. **MiniTV layout, confirmed by the user from the board** (screen side, IO row on top; `o` a
    pad, `(M)` a mounting hole). The photo is not kept; this drawing is the record.

    ```
    +-------------------------------------------------+
    | (M)            o   o   o   o   o    o       (M) |
    |      K1  [IO|  1   6   7  20  21 ] GND  K2      |
    |                                                 |
    | +-----------------------------------+ +-----+   |
    | |          1.44 inch screen         | | flex|   |
    | +-----------------------------------+ +-----+   |
    |                                                 |
    |     RESET    3V3              5V      BOOT      |
    | (M)           o    [ USB ]    o             (M) |
    +-------------------------------------------------+
    ```

    K1 is GPIO 8 and K2 GPIO 10 (firmware `spotpear.py`). BOOT is GPIO 9, the ESP32-C3's
    download pin; not checked on this board's schematic. Two small oval parts beside the 3V3 and
    5V pads were not identified and are left out.
25. **S3 BOX:** the pads are those of the vendor schematic (P7 GND, P8 3.3 V, P9 GP3, P10 U0RXD,
    P11 U0TXD, P12 VCC_IN, P13 GP0, P14 GP41, header P5 V_BAT / GP40 / GP39 / GND). Nobody has
    opened one, so where they sit is unknown. It is drawn as a round board with the single pads
    on an arc in an order chosen for reading (power, pins, console) and P5 as a row, and stays
    `layoutVerified: false`: the tab says "Pad positions not verified. Check the board before
    soldering."

### The canvas (stage 2)

26. Wires about half as thick; a pad under the pointer grows, and its whole net lights up; a
    label menu chooses printed name, GPIO number or function; categories fold, with a count.
    A board pin without a processor number (the micro:bit's) shows its name there (`P0`).
27. **Removing:** an (X) on a catalogue card and on a placed part when the pointer is near; the
    same in a right-click menu, which a long press opens on a touch screen (Remove, Rotate, Flip,
    Duplicate; Add junction on a wire). A placed part dragged back onto the parts list is
    deleted, as blocks are in the Code tab. A built-in catalogue card is hidden, not deleted, and
    comes back through "+".

    As built later (TODO row 131). **Several things at once:** the tab's selection is a set of
    parts and wires; one thing alone is what the Details pane shows. Shift or Ctrl with a click
    adds or removes one, Shift with a drag on the sheet draws a box (the toolbar's "Select several
    parts" button does both for a finger), Ctrl+A takes all. A box takes the parts it touches and
    the wires between them. Dragging one selected part moves them all, and a wire between two of
    them keeps its bend points. **Copy and paste:** a copy is the chosen parts (never the board)
    with the wires between them, kept in the browser's local storage so it pastes into another
    project or window; pasted parts get new ids and names, land under the pointer or a step beside
    the original, and are left out if the catalogue does not have them. **Touch:** two fingers
    move and zoom the sheet about the point between them; a finger that lands within 22 px of a
    pad takes it (10 px when it is on a part's body, where it more often means the part), on
    press, while pulling and on release.

### New parts and artwork (stage 3)

28. **Parts:** resistor (ohm, kilohm, megohm), capacitor (pF, nF, uF, optionally polarised), power
    supply (3.3 V, 5 V or a value typed in), junction dot, bare LED, push button, potentiometer,
    breadboard with rows. A resistor's two ends are different nets, so a supply through a
    resistor to ground is no short; a resistor from a signal to a supply counts as its pull-up.
29. **Artwork is abstract,** in the manner of the Codex editor: a rounded card in the category's
    colour, a simple glyph, pads and labels drawn by the editor on top. A part's picture is an
    SVG file in its folder (`art.svg`), so a part from elsewhere brings its own; it is drawn as
    an image, never inlined, so it cannot run script. Drawings are not to scale.
30. **Categories** have fixed ids: basics, power, sensors, motors, sound, lights, displays, input,
    communication, prototyping, controllers. A catalogue from elsewhere may define its own.

### Routing (stage 4)

31. **Our own router, after libavoid's method but not its code** (libavoid is LGPL, this package
    Apache-2.0; the method is published: Wybrow, Marriott, Stuckey, "Orthogonal Connector
    Routing", 2009). Three steps: search a path per wire on the pin-pitch grid around the part
    outlines, with a cost per bend and per crossing; order the wires that share a corridor; nudge
    them into parallel lanes. The search is repeated with a rising price for crossings
    (negotiated congestion, as FPGA routers do), so wires give way to each other. A crossing that
    cannot be avoided is drawn as a hop.
    As built (`src/wiring/route.ts`): the grid is half a pin pitch, so lanes come from the search
    itself (a stretch shared with a wire of another net is priced far above a detour) and there is
    no separate ordering or nudging step. Up to eight rounds route every wire again, in another
    order each round, and the round with the fewest crossings is kept; two rounds while something
    is dragged. A strip above every part is kept free for its name. After the rounds every pair
    of wires that still crosses is taken off together and laid again, one first and then the
    other first, and what leaves the fewest crossings stays: a wire moved alone goes round the
    others as they lie, so two wires that each lie in the lane the other needs never untangle.
    On 2,500 random diagrams with parts two pitches apart this left 785 crossings where the
    rounds alone left 987, never more, for about a sixth more time; with parts further apart it
    changed nothing. A crossing that needs three wires to move together can still stay.
32. **Curved or angled** is one setting for the user (Settings > Wiring), not per wire: the same
    route with square or smooth corners (default: curved; kept in the browser, not the project).
    A wire pulled by hand is pinned to that point (`via` on the wire, on the half-pitch grid); the
    point's menu removes it, and the wire's menu lets it find its own way again.
33. **Junctions** are one-pin parts: placed from Basics, made by "Add junction here" on a wire or
    by dropping a wire end on a wire; removing one that has exactly two wires joins them again.

### The "+" library (stage 5)

34. The parts list shows the project's palette; "+" opens a library of groups and single parts,
    and takes a URL to an `index.yaml` listing the parts, groups and categories of a site (the
    pattern the pack library uses). Definitions a project uses are saved in it with their source
    URL, so it opens without the site. A catalogue from elsewhere is data only and cannot lower
    the three protections (decision 6).

    As built. A site serves an `index.yaml` and, below it, one folder per part:

    ```yaml
    catalogue: 1
    id: acme-parts                 # lower-case id
    name: Acme robot parts
    description: Parts for the rover kit.          # optional
    categories: { robots: Robots }                 # optional: names of its own categories
    groups:                                        # optional: sets added in one go
      - { id: kit, name: Robot kit, description: Everything for the rover., parts: [acme-motor] }
    parts:                                         # at most 200
      - { id: acme-motor, path: parts/acme-motor/part.yaml }   # path below the index
    ```

    A part's `art` is fetched from beside its `part.yaml`. The site must allow the request
    (CORS); nothing about the person is sent (no cookies, no referrer). Limits: 64 KiB per
    `part.yaml`, 128 KiB per picture. What is refused, part by part, with the reason shown in the
    library: an invalid `part.yaml`; `kind: board`; an id a bundled part has (the bundled part
    is used, and its files are not even fetched); a picture with script, style, links, images
    or references outside itself. A catalogue brings no rule sets, and a part's `profiles` can
    only name bundled ones.

    The catalogues a person added are kept in the browser with their files (preference
    `catalogues`), so they work offline; "Fetch again" updates one. The parts list shows every
    known part that was not taken off it (preference `hidden`); the library puts parts back,
    singly or by group. A project carries `definitions` (the text of `part.yaml` and of the
    picture, and the index address) for exactly the non-bundled parts it has placed; on opening,
    those are used as saved, before what a catalogue offers today, and appear in the library as
    "Saved in this project" when no added catalogue has them.

    Added after stage 7. When an added catalogue has another text for a part the project
    carries, the library says so at the top ("Motor: this project has version 1, Acme parts has
    version 2", or that the part changed without a new version) with a button "Use the
    catalogue's". Nothing changes until it is pressed; then the project's definition is
    exchanged, every placed part of that kind follows, and it is one step of undo. A wire to a
    pin the new text no longer has is reported by the checker as a wire without an end. A
    catalogue is only compared when it is fetched: the editor does not look at sites by itself.
    The library has a search box: every word typed has to be in a part's name, description, id
    or category; groups and the "left out" lists are hidden while searching.

### The Code tab (stage 6)

35. **Pin functions:** a board pin can be given a function before it is wired (I2C SDA, PWM...);
    the choices come from the manifest's capabilities. It is a reservation: the checker treats
    the pin so, and the Code tab offers it only to blocks that fit.
36. **Decision 17, agreed with one change.** (a) Blocks name the part ("Servo 1"), so moving its
    wire changes the generated code without touching the blocks. (b) I2C and UART are enabled
    from the buses the wiring implies. (c) Placing a part loads its pack. Removing a part that
    blocks still use asks first ("Code blocks still use Servo 1. Remove it anyway?"); those
    blocks then fall back to the plain pin. The pack stays while any block uses it, and is
    removed without asking when none does and the wiring had loaded it. (d) Findings of level
    `error` block upload.

    As built (`src/wiring/code.ts` in the boards package; `devices/wiring.js` in the VM;
    `lib/wiring/packs.js` and `lib/spotpear-pin-plan.js` in the GUI):

    - **Part names.** Every pin menu (`source: pins` or `pins:<capability>`) is filled when it
      opens. A menu of ordinary blocks lists the placed parts first: in a pack's menus the parts
      that ask for that pack ("Servo 1" in the servo blocks), in the board's menus the parts that
      ask for none (an LED module). A bare LED has no signal pin and is listed all the same, on
      the board pin at either end of its line, with the resistors in that line counted as part
      of the line (pin, resistor, LED, ground; or the resistor on the ground side; or from the
      supply through the LED to the pin). Its reference is its plus pin (`@led-1:A`) whichever
      way round it is; between two board pins it has no pin to program. A part with several
      signal pins is listed once per pin
      ("Driver 1 IN1"). The block stores `@<instance>:<pin>` (`@servo-1:SIG`); the pin plan and
      the generator look up the board pin on that net when they run, so moving the wire changes
      the program and not the block. A part that is placed but not wired generates `None` and
      stops the upload with "Servo 1 is not wired to a pin of the board". The menus of enable
      blocks list board pins only. I2C and UART pins of a part are never offered as a pin: the
      bus is what the program uses.
    - **Buses.** A part whose SDA and SCL (or TX and RX) reach board pins makes an engine. On
      the board's default I2C pins it is the engine the board has anyway; when an enable block
      of the program names the same pins it is that block's engine; otherwise it takes the lowest
      free number and the generator writes its `enable_i2c(...)` or `enable_uart(...)` line as
      if the block were there (100 kHz, 115200 baud). The "#n" menus name the parts on it:
      "#1 (BMP280 1)". Its pins are claimed in the pin plan, so a block that uses one for
      something else is told.
    - **Pin functions (decision 35).** The Details pane of the board has a menu beside each IO
      pin: "any use" or one of the pin's capabilities; it is saved with the board on the diagram
      (`functions`). A wire says the same without being asked (a servo's signal keeps its pin
      for PWM). A kept pin is offered by a `pins:<capability>` menu only for that capability, and
      a pin kept for I2C, UART or SPI leaves the menus that take any pin. A wire that brings
      another signal to a kept pin is a warning (`PIN-KEPT`, check `reserved-pin`).
    - **Packs.** Placing a part loads its pack when the pack is bundled and made for the board;
      it is saved with the project like any pack. When no placed part asks for it any more, it is
      removed if the wiring had loaded it and no block uses it; this is looked at when the
      diagram changes, not when the last block is deleted.
    - **Removing a part** that blocks name asks "Code blocks still use Servo 1. Remove it
      anyway?"; on yes those blocks hold the pin the part was wired to (the board's first pin
      when it was not wired). Undo on the Wiring tab brings the part back but not the names in
      the blocks.
    - **Upload** is refused while the diagram has a finding of level `refuse` or `error`; the
      sentence is shown with the other reasons, prefixed "Wiring:". A diagram drawn for another
      board than the project's is not read at all.

    Added after stage 7.

    - **A block from the palette starts on the part.** When a pin menu offers placed parts, a
      new block starts on the first of them ("Servo 1"); a block of the board itself starts on
      the pin it declares when that pin is still offered, else on the first pin offered (IO1
      kept for a UART: IO2). The palette is built again when the wiring changes one of these
      starts, and only then (`wiringMenuDefault`, `ManifestDevice.pinDefaultsChanged`).
    - **SPI.** A part whose `spi.sck` and `spi.mosi` reach board pins makes an SPI engine
      (`spi.miso` joins it when wired; without it the enable line has `None` there), parts on the
      same clock and data pins share it, and the generator writes `enable_spi(n, sck, mosi, miso,
      1000000)` when no block does. `spi.cs` is not part of the bus: it is offered in the pin
      menus under the part's name, and two parts may not share one. No bundled part speaks SPI
      yet, so this has run in tests only.
    - **A part that left the diagram.** A block that names a part which is not there (undo on the
      Wiring tab, a diagram drawn for another board) keeps its reference and reads "Servo 1 (not
      on the diagram)", by the name the part last had in this session, or by its id. The upload
      is refused as before, and the block names the part again when it comes back.

### Languages and export (stage 7)

37. **Seven languages:** English, Simplified and Traditional Chinese, Japanese, Spanish, Korean,
    German; all but English machine-drafted and marked for review. SpotPear's own strings get
    language files merged over upstream Scratch's (which has none of them); checker reasons are
    translated by code; names in `part.yaml` may be given per language.
38. The diagram can be exported as an image with a parts list.

    As built.

    - **Language packs.** Each language of the app is one file,
      `packages/scratch-gui/src/lib/spotpear-l10n/locales/<locale>.json` (`de`, `es`, `ja`, `ko`,
      `zh-cn`, `zh-tw`), with everything SpotPear itself says in that language, in four sections:
      `messages` (interface messages by id; laid over upstream's messages for that language in the
      locales reducer, so react-intl finds SpotPear's texts where it finds Scratch's), `findings`
      (the checker's sentences), `sentences` (sentences with values that the VM and the pin plan
      make: an upload refused, a pin claimed twice, the connect banner) and `texts` (texts said as
      they are: the words of the bundled boards' and packs' blocks, their categories and menus,
      pack names and descriptions, pin notes). The last three are keyed by the English text, which
      the code goes on writing: where a text is shown, it is looked up (`makeTranslator` in
      `@spotpear/boards`: an exact text, else the sentence whose fixed words fit, its values
      translated in their turn). The VM gets the pack with the locale (`vm.setTextPack`) and
      says the board's blocks and menus with it. The app's language is the one of Settings >
      Language; nothing else chooses it. A variant without a file of its own reads its
      language's ("Español Latinoamericano", `es-419`, reads `es`; `ja-Hira` reads `ja`, kanji
      included). A text a file lacks stays English.
    - **The English reference.** `locales/en.json` lists every text a pack translates, gathered
      from where the texts are made (the messages read out of the source as the build reads them
      and compared with upstream's, the checker's sentences, the bundled boards and packs) plus
      the list of VM and pin-plan sentences kept by hand in `english.json`. It is written by
      `npm run spotpear:l10n` and not loaded by the app. A new language is a copy of it with the
      values translated, added to `spotpear-l10n/index.js`. The Language menu offers every
      language Scratch has; in one without a pack SpotPear's texts are English among Scratch's
      translated ones.
    - **Checker reasons are translated by their English sentence, not by code** (a change to
      decisions 15 and 37): `SIGNAL-CLASH` has two sentences and the matrix rules of a rule set
      share codes, so the code does not name the sentence. Every finding now carries `template`
      (the sentence with its placeholders) beside `values`; the language file's `findings` maps
      the English sentence to the translated one and `fillTemplate` fills it. A hint
      (`{hint}`) is a sentence of its own and is looked up the same way. `findingSentences(rules)`
      lists what a language has to cover. A sentence from a rule set someone adds has no
      translation and is shown as written.
    - **Parts and catalogues.** `part.yaml` takes an `i18n` block: per locale a `name`, a
      `description` and `params` (labels by parameter id). `index.yaml` takes one with `name`,
      `description`, `categories` and `groups`. `localizePart` and `localizeIndex` pick the
      locale, else its language (`zh` for `zh-cn`), else leave the English. The sixteen bundled
      parts and the bundled index carry all six languages. A part placed while the app is in
      Japanese is named in Japanese ("サーボ 1"); a part already placed keeps the name it has,
      as that name is the user's.
    - **Review.** Every translation was drafted by a language model on 2026-12-14 and nobody who
      speaks the language has read it. Each language file says so in `_meta`, each `i18n` block
      in a comment above it. Choices a reader should look at first: "ground" is 地线 / 地線 in
      Chinese, `GND` in Japanese and Korean, "Masse (GND)" and "tierra (GND)"; "board" is 开发板 /
      開發板, ボード, 보드, "Board", "placa"; Korean writes both particle forms after a name it
      cannot know (`{a}은(는)`); Spanish keeps the decimal point (3.3 V), German uses the comma.
    - **Hat blocks and hover texts.** A board's hat blocks are defined on scratch-blocks by the
      GUI, not through the VM's categories, so they are worded when a block is made:
      `toScratchBlockDefinitions(blocks, {say})` says the hat's text and the menu items that are
      words (`hatTexts` lists them for the reference). The hover text of a block's ✓ / ? / ✗
      badge (`blockTooltip(report, opcode, say)`) and of a category's badge is said line by line,
      as are the reasons on the badges of the pack and board libraries; marks, names, versions,
      calls and addresses stay.
    - **English that was corrected on the way** (the translators reported it): a pin used twice
      read "IO6 is the a Pins block" and now reads "IO6 is also used by a Pins block"; "this
      board has UART #1..2" now reads "this board only has UART #1..2"; the version in "They
      match the manifest of this editor's ... image, version X" was an English fragment put into
      the message and is a message of its own (`gui.connection.filesReady.version`).
    - **Still English:** pin names, signal roles and capabilities inside a sentence (`uart.tx`,
      `pwm`), finding codes, the names of blocks by opcode in "The program uses 2 blocks that
      cannot run on this board: ..." and in a category's hover text, the detail after a call
      that is not in the board API, the reason on a pack that a project names but nobody has,
      three values put into connect-dialog messages (the browser names "Chrome, Edge or Opera"
      and "Chrome on Android", the word "board" when the product is unknown), errors a board or
      a browser reports (shown as received), names and texts of parts and packs that come from a
      site (a part brings its own `i18n`; a pack from a site has none), and the generated
      Python. Reported by the translators and left as they are: the typos "Choose an Device",
      "Manufactor" and "Buadrate" in messages that come with OpenBlock, "Added {count} packs"
      for one pack, a menu of words in front of "%" in "set volume to [VOLUME] %", and
      "enable {engine}" advice for a buzzer, whose block has no such word.
    - **Tests.** A GUI test builds the English reference from the source and fails when
      `en.json` is out of date; for every language it fails for a text of any section that is
      missing, is not in the reference, cannot be formatted, drops a value or a block argument,
      or asks for one the English text does not have. It also runs the pin plan, the connect
      policy, the menus and the badge hover texts of every bundled board and pack through cases
      that make their sentences and fails when one is not in the reference. A boards test fails for a bundled part or group without a name in
      each language.
    - **Export.** "Save as picture" on the toolbar offers "PNG picture" and "SVG drawing". The
      picture is the drawing as on the canvas (grid, remove buttons, bend handles and a wire in
      the making left out), a title ("Wiring of SpotPear C3-1.44") and below it two lists: the
      parts ("2 × Resistor 220 Ω (Resistor 1, Resistor 2)", junctions not counted) and the
      connections, one line per net naming every pin a wire ends on ("Servo 1 GND ↔ LED − ↔
      SpotPear C3-1.44 GND"). A junction is not named, it only joins its wires into one line;
      the holes of a breadboard row are one net, so a line reads from hole to hole. It is built
      as a stand-alone SVG (computed styles copied onto each element, since a picture has no
      style sheet); the PNG is that SVG drawn at twice the size. The file is named after the
      project ("Wiring of My robot.png"), without the characters a file name may not hold. Texts
      are in the app's language. Not built: PDF (the SVG prints from a browser).

## Open

18. **Regulator current ratings** of the boards' 3V3 pads are unknown, so `RAIL-CURRENT` cannot
    fire on them yet. The figure is not in this repository (the vendor schematics name no
    rating); it needs the regulator's part number read off each board. Once known it is one
    line in the board's `part.yaml` (`3V3: { current: <mA> }`).
19. Closed: pull-up voltage. A pulled-up line rests at the supply its pull-up is fed from: a
    resistor from the line to a supply, or a module that says it carries the resistor
    (`onboard: [pullup]` on its open-drain pins, `i2c-pullups` on SDA and SCL) and is powered
    from that supply. When a pin on the line tolerates less, the checker warns
    (`PULLUP-VOLTAGE`, check `pullup-voltage`, level warning as the resistor limits the
    current): "DS18B20 1 pulls this wire up to 5 V, but SpotPear C3-1.44 IO6 only tolerates
    3.6 V." A second resistor from the line to ground makes a divider and nothing is said, as
    the checker does not compute the divided voltage.
    Added 2026-12-19: a module whose outputs follow its supply says `onboard: [supply-level]`
    (the analog output of a sensor module, taken across its supply; a touch chip's output at
    the supply it is fed). Its pins of type `out` that state no `volts` are treated as such a
    line: fed 5 V, they warn the same way on a 3.6 V pin, and a divider silences it. An output
    with a fixed level of its own (the HC-SR501's 3.3 V) states `volts` instead.
