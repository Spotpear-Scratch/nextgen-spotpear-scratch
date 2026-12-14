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
   its manifest, so they are written once.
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
15. **Checker messages are English** for now. Each carries its code and the values it was built
    from, so translations can be added by code without changing the engine.

## Open, needs the user

16. **Pad order of the two boards is not verified.** `spotpear-c3-minitv-144` and
    `spotpear-s3-lcd-128-box` carry `layoutVerified: false`; the tab says "go by the labels". The
    C3's row order (IO1, IO6, IO7, IO20, IO21, GND) and the silk names "3V3"/"5V" come from a
    third-party photo; the BOX's pad positions are unknown. Needs a look at the hardware.
17. **How the diagram drives the Code tab** (not built). Proposal: (a) a project with a diagram
    takes pin menus from it, listing parts by name ("Servo 1") instead of pads; (b) I2C and UART
    engines are enabled from the buses the wiring implies, so "enable I2C" blocks are not needed;
    (c) placing a part loads its block pack, removing the last one offers to remove the pack; (d)
    findings of level `error` block upload, like pin-plan conflicts do today. A project without a
    diagram behaves as today.
18. **Regulator current ratings** of the boards' 3V3 pads are unknown, so `RAIL-CURRENT` cannot
    fire on them yet.

## Not modelled yet

19. Pull-up voltage on open-drain lines (a DS18B20 data line pulled up to 5 V), resistors and
    other two-pin passives beyond breadboard rails, wire routing around bodies, parts restricted
    to the boards their pack supports.
