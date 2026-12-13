# Expanded Scratch on the boards: every sprite runs its own scripts

A discussion paper, not a plan that has been agreed. It answers three questions the user asked on
2026-09-13: how the Python could behave like regular Scratch, where every sprite has its own scripts
and they all run at once; what has to change so that one main program is built from every sprite's
script area; and how the layering, the movement and the other everyday Scratch behaviours would work
on a board. A follow-up question the same day, "rather than threads, is there a better way?", settled
the mechanism: plain Python generators stepped by a frame scheduler, the way Scratch's own VM does
it (section 3). Nothing here is implemented. The numbered "decisions to take" at the end follow the
project rule: discuss first, decide, then build.

## 1. Where we are today

**One sprite, one program.** The editor turns the Blockly workspace into Python, and the workspace
only ever shows the sprite that is selected in the sprite pane (the "editing target"). So a project
with three sprites produces the Python of the selected one and silently ignores the other two. The
Stage's scripts are never used. Costumes and backdrops of every sprite do travel to the board, but
only because the sprite blocks name them by string.

**The shape of the generated file** (see `demos/sprites.py` of the BOX):

1. `from spotpear import *`, then the hat functions (`on_button_1`, `on_timer_trigger_timer1`, ...),
2. `def repeat():`, a poller that checks the button, the touch and the gesture and calls the hats,
3. the variables (`score = 0`), the engine and setup lines, `init_display()`,
4. the body of the "when program starts" hat, with `while True:` for its forever loop and a
   `repeat()` call at the bottom of every loop turn so the hats get a chance to run.

**How things run on the board.** The program is one straight line of Python. A "glide" block sleeps
for its whole duration and nothing else in the program moves meanwhile. Timers are hardware timers
(`machine.Timer`), so a timer hat runs inside an interrupt, at any moment, even in the middle of a
drawing call. Button and touch hats only run when the main loop reaches `repeat()`. LVGL, which paints
the panel, runs its own 25 Hz tick from a hardware timer through `micropython.schedule`, so
animations keep moving while the program sleeps. Sprites are LVGL image widgets fed from files in
flash (`/assets/sprites/<sprite>/<costume>.bin`); the backdrop is painted into the full-screen canvas
that the pen blocks also draw on; shapes and text are LVGL widgets above the canvas.

This is exactly what a microcontroller "sketch" looks like, and it is fine for a program that reads a
sensor and shows a number. It is not what a child expects when they drag a second sprite in and give
it a "when green flag clicked, forever, move 10 steps" script.

## 2. What regular Scratch actually does

It helps to be precise about the behaviour we want to copy, because the choice of mechanism follows
from it.

- **Every script is its own little program.** A sprite can have five scripts; a project can have
  thirty. When the green flag is clicked, every "when green flag clicked" script starts at the same
  time and they all appear to run together.
- **They take turns, they do not really run in parallel.** Scratch's scheduler is cooperative. It runs
  each active script until that script reaches a "yield point": the end of a loop turn, a `wait`, a
  `glide`, a `say ... for 2 seconds`, `wait until`, `broadcast and wait`. Then it moves to the next
  script. It goes round all the scripts once, redraws the stage, and starts again, about 30 times a
  second. A script that never loops and never waits runs to its end in one go.
- **A sprite owns its state.** Position, direction, size, costume, visibility, layer, its "for this
  sprite only" variables, its own custom blocks, its own sounds. Scripts in that sprite change that
  sprite; they say `move 10 steps`, not `move Ball 10 steps`.
- **Sprites talk through broadcasts** (and through touching, and through global variables). A
  broadcast starts every matching "when I receive" script, in every sprite, as a new script run.
- **The Stage is a sprite without a body.** It has scripts, backdrops, sounds, global variables, but no
  position.
- **Clones** are copies of a sprite that run the "when I start as a clone" scripts.

The important point for the board: Scratch does not use threads. Its VM keeps a list of live scripts,
steps each one until it yields, redraws, and goes round again. That is the cheapest model there is,
and it is the one we can copy most faithfully.

## 3. How to run many scripts at once on MicroPython

Four ways were weighed. The first is recommended; the others explain why.

### 3.1 Generators stepped by a frame scheduler (recommended)

The code generator turns every script into an ordinary Python function that `yield`s at Scratch's
yield points. The board runs one small loop, common to all boards: each frame it steps every live
script once with `next()`, drops the scripts that finished, fires the hats whose condition is true,
lets LVGL repaint, and sleeps until the next frame. That loop is Scratch's own sequencer, almost line
for line.

| Scratch | What the generated function does |
|---|---|
| end of a `forever` / `repeat` / `repeat until` turn | `yield` (the other scripts get their turn, then the next frame comes back here) |
| `wait 0.5 seconds` | `yield from wait_ms(500)` (yields every frame until the deadline) |
| `glide 1 secs to x y` | `yield from me.glide(x, y, 1000)` (moves one step per frame; the other sprites keep moving) |
| `say Hello for 2 seconds` | `yield from me.say(Hello, 2000)` |
| `wait until <cond>` | `while not cond: yield` |
| `broadcast X and wait` | `yield from broadcast_wait(X)` (yields until every started script has finished) |
| `play sound until done` | `yield from me.play_sound_wait(Meow)` |
| a custom block whose body has a yield point | `yield from Ball_bounce(me)` |

Everything else in a script (arithmetic, `set x to`, `next costume`, `pen down`, a custom block that
never waits) stays plain Python called straight from the function. A script with no loop and no wait
is a function that runs to its end on its first step, as in Scratch.

The scheduler itself is a list of live generators and a handful of helpers:

- **`wait`** is a deadline check: yield while `ticks_ms` is before the target.
- **broadcasts** append the matching scripts of every sprite to the list, bound to their sprite; "and
  wait" remembers those entries and yields until they are gone.
- **hats** are checked once per frame before the scripts step: the button, the touch point, the
  gesture, the loudness, the project timer, "when this sprite clicked" (a hit-test of the touch point
  against the sprite boxes, front to back). A hat that is true starts its script unless that script is
  already running, which is Scratch's rule too.
- **`stop this script`** removes the current generator; **`stop all`** empties the list, stops the
  sounds and clears the say bubbles; **`stop other scripts in sprite`** removes the ones bound to
  `me`.
- **timers** ("when timer A expires", the board's own hats) become deadlines in the same list instead
  of hardware-timer interrupts, so a timer hat can no longer fire in the middle of a drawing call.
- **the frame** is one pass over the list, then the monitors, then a sleep to the next 40 ms boundary
  (the panels tick at 25 Hz). If a pass runs long the frame simply stretches, as Scratch's does.

Why this is the best fit:

- **Smallest.** No event loop, no task objects. A suspended generator costs a few hundred bytes; the
  scheduler is perhaps sixty lines of common firmware, the same on the C3 and the S3. Thirty scripts
  are cheap on the MiniTV's 111 KB of free heap.
- **Deterministic, like Scratch.** Scripts run in a fixed order every frame (sprites in layer order,
  scripts in the order they started). Two sprites that both "move 10 steps" behave the same on every
  run, and a test can step the scheduler frame by frame and assert positions.
- **One frame, one place.** Polling the inputs, firing hats, stepping scripts, refreshing monitors and
  pacing the panel all happen in one loop, so they cannot disagree about timing.
- **Nothing to lock.** Only one script runs at any moment, on the main thread; the sprite engine and
  LVGL are never entered from two places. The LVGL tick keeps running from its hardware timer through
  `micropython.schedule` exactly as now; the frame sleep is where it gets to run.
- **Ctrl-C stays simple.** The program is still one thread of plain Python. The editor's interrupt lands
  in the frame loop; the session-16 guard around the LVGL tick needs no change.
- **Testable on the host.** The scheduler and the generated programs run under CPython against the
  existing fakes (`board-firmware/tests`), no event loop to stub.
- **Hardware-only programs are unchanged in behaviour.** A single "when program starts" script with no
  sprite is a single generator; the scheduler is just a loop that steps it. The `repeat()` poller
  disappears from the user's loop and becomes the hat check of the frame.

What it costs:

- **Custom blocks that wait inside** must be generators too and be called with `yield from`. The code
  generator can see whether a custom block's body contains a yield point and choose the form. (Any
  cooperative scheme has this "coloured function" property; `asyncio` has it with `await`.)
- **No built-in sleep or events**; they are a deadline check and a list, written once in the common
  module.
- **Waiting for I/O.** A script that wants to wait for a UART line or a BLE packet yields until the
  frame's poll sees data. `asyncio` would give that for free, which is the one reason to keep it as
  the fallback (3.2).

### 3.2 `asyncio` coroutines (the fallback)

Each script as an `async def`, all on one `asyncio` loop, which is already compiled into all three
images. It is cooperative, cheap, lock-free and would work. It loses to generators on the points above:
tasks are ordered by readiness rather than by a fixed frame order, the inputs and hats would be separate
tasks that have to agree on timing, the loop and task objects cost more RAM, and host-side testing needs
the event loop. It wins only if scripts must await real I/O. The generated code differs by `await`
versus `yield from`, so switching later is mechanical.

### 3.3 Threads (`_thread`)

The pinned MicroPython enables `_thread` on the ESP32, so one thread per script is possible. It is the
wrong tool: every thread needs a 4 to 8 KB stack from a heap that has 111 KB free on the MiniTV; LVGL is
not thread-safe, so every sprite call and the LVGL tick would need a lock; the C3 has one core and the
interpreter lock serialises the S3, so nothing runs in parallel anyway; and a hang in a thread is hard
to see from the hardware console. Threads stay right for one long blocking job that is not a script,
such as a microphone recording.

### 3.4 Callbacks only, or an interpreter on the board

Turning every hat into a timer or interrupt callback (what `set_timer` and the button poller do
today) breaks down as soon as a script has a loop with a wait inside: the generator would have to
rewrite it as a state machine, which is what a generator function is anyway, and callbacks run in
interrupt context where allocation and LVGL calls are unsafe. Shipping the project JSON and
interpreting blocks on the board would give exact Scratch semantics without any code generation, but
it is slow in MicroPython, large, and throws away the "see and edit the Python" feature that is the
point of the product.

## 4. From one workspace to the whole project

### 4.1 Where the scripts come from

The generator today is fed the live Blockly workspace. The whole project lives in the VM: every target
(the Stage and each sprite) keeps its own blocks, variables, costumes and sounds. The clean change is to
generate from the VM, one target at a time:

1. For each target, load its blocks into a headless Blockly workspace (scratch-vm already does this
   when it switches the editing target; scratch-blocks can build a workspace without a DOM) and run
   the existing generator over it. Every block handler we have keeps working unchanged.
2. Collect what each run produced into named parts: the imports, the custom blocks, the hat scripts,
   the variables, the setup lines.
3. Merge the parts into one file, with a section per target.

The alternative, walking the VM's block JSON directly without Blockly, means a second generator; not
worth it while the first works.

### 4.2 The shape of the merged program

A sketch of the layout, not a specification (the names are illustrative):

```python
# generated by OpenBlock              -- 1. header, once
from spotpear import *
require_api("2.0")
init_display()
score = 0                              # "for all sprites" variables

# --- Stage ---------------------------------------------------------- 2. one section per target
stage = Stage()                        # backdrops, stage sounds
def stage_on_start():
    stage.switch_backdrop('sky')
    yield                              # every script is a generator, even a one-liner

# --- Ball ----------------------------------------------------------
Ball = Sprite('Ball', x=0, y=0, direction=90, costume='red', layer=1)
Ball.speed = 5                         # "for this sprite only" variable
def Ball_bounce(me):                   # custom block of this sprite (no wait inside: plain function)
    me.turn(180)
def Ball_on_start(me):
    while True:
        me.move(me.speed)
        if me.touching_edge(): Ball_bounce(me)
        yield                          # end of the forever turn: the other scripts get a go
def Ball_on_receive_hit(me):
    yield from me.say('Ouch', 1000)

# --- Box -----------------------------------------------------------
Box = Sprite('Box', x=60, y=0, direction=90, costume='box', layer=2)
def Box_on_start(me):
    while True:
        if me.touching('Ball'): broadcast('hit')
        yield

run(                                    # 3. the frame scheduler, once
    on_start=[stage_on_start, (Ball_on_start, Ball), (Box_on_start, Box)],
    on_receive={'hit': [(Ball_on_receive_hit, Ball)]},
    on_button={1: [...]}, on_touch=[...], on_gesture={...},
)
```

The main block of imports and set-up (part 1) comes from the board manifest and from whichever
blocks any target used: if any sprite uses I2C, the `enable_i2c` line appears once in the header.
Each target's section (part 2) is what that target's script area contributed. The last part (3) is
the same for every program: hand the scheduler the lists of scripts per hat and let it run frames
until "stop all" or Ctrl-C.

### 4.3 Names and scopes

- **Sprite names** become Python identifiers by the same `safe_name` rule the costume directories
  already use (`My Cat` becomes `My_Cat`); the display name stays in the `Sprite('My Cat', ...)` call.
- **Global variables** ("for all sprites") are module globals as today. **Sprite-only variables** become
  attributes of that sprite's object, so two sprites can both have a `speed` without clashing. Lists
  follow the same rule.
- **Custom blocks** are defined per sprite and take the sprite as their first argument, because
  Scratch's custom blocks belong to a sprite. One with a yield point inside is a generator and is
  called with `yield from`; one without is a plain function.
- **`me`.** Inside a sprite's script every motion, looks, sound and sensing block acts on that sprite.
  The generator passes the sprite object in as `me` rather than repeating the name, so a script can
  be copied to another sprite in the editor (drag onto the sprite pane) and still be right.
- **The existing Sprite blocks** that name a sprite by dropdown (`glide Ball to x y`) stay: they are
  how a hardware program drives a sprite from the Stage or from a button hat. They call the same
  engine with an explicit name instead of `me`.

### 4.4 What changes, by package

| Where | Change |
|---|---|
| `scratch-vm` (`devices/`) | A "collect the project" step: the list of targets in layer order, each with its blocks, variables, costumes and sounds; per-target variable scope for the generator; the project's broadcasts. |
| `spotpear-python-generator` | Run per target and merge; `me` binding; `yield` at the end of every loop turn and `yield from` on the waiting blocks; custom blocks classified as generator or plain; new block handlers for Motion, Looks, Events (broadcast, when I receive, when this sprite clicked), Sensing (touching, distance, key/button, loudness), Control (clone, stop). Two output modes for a while: "sketch" (today's, for projects with one target and no sprite state) and "project". |
| `@spotpear/boards` (`common/blocks.json`) | The common Scratch categories the boards can honour: Motion, Looks, Events, Sensing, plus the `python` snippets for each. Board categories stay as they are; their hats gain the frame-scheduler form. |
| `scratch-gui` | The code tab shows the merged program, not the selected sprite's; the sprite pane and the Stage are visible in upload mode on the Code tab too (today only on the Costumes tab); the hardware panel moves or shrinks (a mock-up first, per the project rule). |
| `device-link` | Upload every target's costumes, backdrops and sounds whenever the program is a "project" program (today: only when a block names them). Already hash-checked, so re-uploads stay short. |
| `board-firmware/modules-common` | `spotpear_sprites` grows a `Sprite` class (direction, size, layer, say bubble, clone) over the current name registry; a new common `spotpear_run` module: the frame scheduler, `wait_ms`, broadcasts, the hat poll, stop. Both boards get the same modules, following the "drawing and sound stay common" rule. |
| Tests | Fakes for the scheduler (step N frames, assert positions and which scripts are live); generator goldens per demo for both output modes; a VM test for the collect step; a Playwright test that the code tab shows two sprites' scripts. |

## 5. Layering: who is drawn on top

LVGL draws the children of a screen in order: the first child is at the back, the last is in front.
The canvas (backdrop and pen) is the first child today, and every sprite, shape and label is above
it. That is already Scratch's model: the Stage at the back, then the sprites in their layer order.

- At program start, every sprite is created in the project's layer order (the order in the VM's
  target list), hidden ones hidden. Creating them all up front, rather than when a block first
  mentions them, is what makes "go to front" and "touching" meaningful from the first frame.
- `go to front layer` / `go to back layer` / `go forward N layers` map to LVGL's move-to-index on the
  widget. A say bubble is a child of its sprite's layer just above it, so it moves with the sprite
  and stays in front of it.
- The pen and the stamp stay on the canvas, so they are always under every sprite, like Scratch.
- Shapes and text made by the drawing blocks are widgets too, so they interleave with sprites in the
  same order; that is a small difference from Scratch (which has no free-standing shapes) and needs
  no special rule.

## 6. Movement: costumes moving over the background

Scratch's motion is a handful of numbers per sprite: `x`, `y`, `direction` (0 up, 90 right),
`size`, and a rotation style. The engine keeps them on the sprite object and `place()` turns them into
a widget position, as it already does for `x` and `y`.

- **`move N steps`** adds `N * sin(direction)` to x and `N * cos(direction)` to y. Today's `sprite_move`
  fixes the direction at 90; the sprite object simply gets a direction.
- **`turn`, `point in direction`, `point towards`** change the number. Whether the picture turns is the
  rotation style: "don't rotate" changes nothing on screen; "left-right" flips the image
  horizontally when the direction points left (LVGL can mirror an image without a copy); "all
  around" needs software rotation of an indexed image, which was seen to work but never measured
  (design-sprites-and-sound.md decision 8). All-around rotation is the one motion feature that must be
  measured on the MiniTV before it is offered there; it can start on the S3 boards.
- **`glide`** becomes a generator that moves the sprite one step per frame and yields, so other scripts
  keep running while the sprite glides; today the whole program sleeps. (LVGL's animation timer can
  still do the interpolation; the generator then only yields until it ends.)
- **`if on edge, bounce`** uses the panel size and the costume box, both known to the engine.
- **`set size`** is not offered today (decision 2: costumes are scaled in the editor to fit the board's
  sprite box). LVGL can scale an image widget at draw time, so a size block is possible, with a cap:
  never above the sprite box, so the flash file stays the largest thing a sprite needs.
- **Movement over the backdrop** costs nothing extra: LVGL invalidates the old and new rectangles and
  repaints the canvas under them. Measured at 22 ms per 32×32 sprite move on the MiniTV, which is the
  budget behind the 25 Hz frame above; ten moving sprites on the C3 will be slower than 25 Hz and
  that is a limit to state in the docs, not a bug.
- **Positions are Scratch positions** (origin at the panel centre, y up), as today, scaled to the
  panel: a project written for the 480×360 stage that says `go to x: 200` lands off a 128 px panel.
  Either the generator scales positions by the panel size (a 240-wide panel is half a stage), or the
  editor shows the stage at the board's size. Scaling in the generator is the simpler start.

## 7. The other everyday Scratch behaviours

What each one becomes on the board. "Cheap" means it is a few lines in the engine; "later" means it
needs a measurement or a decision first.

| Scratch behaviour | On the board |
|---|---|
| green flag | "when program starts" (the board's begin hat); the program starts when `main.py` runs. Cheap. |
| when this sprite clicked | the frame's hat poll hit-tests the touch point against the sprite boxes in front-to-back order and starts that sprite's scripts. Cheap on the touch boards; not offered on the MiniTV (no touch). |
| when key pressed | the board's buttons (K1/K2 on the MiniTV, BOOT on the BOX) and, later, a BLE keyboard. Cheap. |
| when I receive / broadcast / broadcast and wait | a name-to-scripts table in the scheduler; a broadcast adds generators to the live list; "and wait" yields until they are gone. Cheap. |
| when backdrop switches to | the Stage object fires it from `switch_backdrop`. Cheap. |
| when loudness > / when timer > | the frame's hat poll with the microphone (AMOLED, BOX) and the project timer. Cheap. |
| say / think, with and without a duration | a label in a rounded box above the sprite (the shape engine already makes both), removed after the time or on the next say. Cheap; the fonts are compiled in. |
| show / hide, next costume, switch costume, costume number | exist. |
| switch backdrop, next backdrop | exist. |
| change/set effect (ghost, colour, ...) | "ghost" is LVGL opacity (the fade block already does it); the others are not offered. |
| pen down/up, pen colour, stamp | the canvas already is the pen layer; pen down draws a line from the last position on every move; stamp paints the costume into the canvas with the same draw-image call the backdrop uses. Cheap. |
| touching sprite / touching edge | box tests exist; "touching colour" would need to read canvas pixels under the sprite's box, possible but slow; later. |
| distance to, x/y position of another sprite | the engine has the numbers. Cheap. |
| mouse down / mouse x / mouse y | the touch point on the touch boards. Cheap. |
| timer / reset timer, current time | `time.ticks_ms` and the RTC. Cheap. |
| variables with monitors | a small label per shown variable in a corner, refreshed once per frame; the VM knows which monitors are visible. Later, after a mock-up. |
| clones | a second `Sprite` sharing the same costume files and index (a new widget, about half a kilobyte plus the read cache); "when I start as a clone" scripts start for the clone with `me` bound to it; "delete this clone" removes its generators from the list and its widget. A cap on clone count per board (RAM). Later, after the scheduler is in. |
| stop all / stop this script / stop other scripts in sprite | remove generators from the live list; "stop all" also stops sounds and clears say bubbles. Cheap. |
| sounds per sprite | `/assets/sounds/<sprite>/` already; `play until done` yields until the sound pump reports the end. Cheap once the scheduler exists. |
| ask and wait, answer | a text prompt needs a keyboard; not offered, or answered from the hardware console. Later. |
| custom blocks with "run without screen refresh" | a custom block whose body has no yield point: a plain function. Cheap. |

## 8. Limits the boards impose

- **RAM decides the sprite count.** A costume file is streamed from flash while it is drawn, so a
  sprite on screen costs about half a kilobyte of widget plus the 4 KB read cache when it is being
  painted; the say bubble and the suspended generators add a little. The MiniTV's 111 KB free heap
  should hold a dozen sprites with scripts; the S3 boards with PSRAM many more. The canvas (128×128×2
  on the C3, 240×240×2 on the BOX, larger on the AMOLED) stays the single biggest allocation.
- **Frame rate decides the feel.** 25 Hz at best; a 466 px AMOLED with several 200×200 sprites will be
  well below it. A script cannot starve the others because the generator puts a `yield` at the end of
  every loop turn; a single loop turn that is itself slow (a big stamp) just stretches that frame.
- **Upload size.** Every target's costumes travel; hashes keep the second upload short. A project with
  many big costumes on the AMOLED is the case to measure.
- **Flash writes** for pen and stamp are none; they are canvas painting.
- **Ctrl-C** must still stop a program: the scheduler is plain code on the main thread, so the editor's
  interrupt lands in the frame loop, the case the session-16 guard around the LVGL tick already covers.

## 9. A path that keeps today's programs working

1. **Whole-project generation with today's blocks.** Generate from every target, merge, run the
   existing hat functions as generators on the frame scheduler. Programs with one sprite and no sprite
   state produce the same behaviour as today; the goldens show the textual difference (`yield` at loop
   ends, `run(...)` at the bottom instead of `while True: repeat()`). This step alone gives "each
   sprite's script area counts".
2. **The `Sprite` object and `me`.** Motion and Looks categories on the common block set; the sprite
   sections of the program; positions scaled to the panel; the non-blocking glide.
3. **Broadcasts, say bubbles, when-this-sprite-clicked, pen from motion, stop blocks.**
4. **Clones, size, rotation styles, monitors**, each after its measurement or mock-up.

Each step is a normal milestone: tests against the fakes and the goldens, an API minor bump, the board
images rebuilt, a demo project per board, a paragraph in `docs/design-sprites-and-sound.md`.

## 10. Decisions to take before any code

1. **Mechanism:** every script is a Python generator; one common frame scheduler on the main thread
   steps them all (recommended). Not threads, not callbacks; `asyncio` only if a later need for
   awaited I/O appears, since the generated code differs by one keyword.
2. **Source of truth:** the VM's targets, not the Blockly workspace; the code tab shows the merged
   program.
3. **Sprite creation:** all sprites of the project are created at program start in layer order;
   hidden ones hidden. The per-name Sprite blocks stay for hardware-style programs.
4. **Scope:** global variables stay module globals; sprite-only variables and custom blocks belong to
   the sprite's object; the sprite is passed as `me`; a custom block with a yield point inside is a
   generator called with `yield from`.
5. **Hats:** button, touch, gesture, loudness and timer hats are checked once per frame by the
   scheduler; the hardware-timer hats become deadlines in the same list. (This changes the timing of
   `events.sb3`'s timer A from an interrupt to a frame-aligned wake-up; a decision, not an accident.)
6. **Frame:** one pass over the live scripts, then the monitors, then a sleep to the panel's 25 Hz
   boundary; every loop turn yields once.
7. **Positions:** scaled from Scratch's 480×360 stage to the panel by the generator (start), or the
   stage shown at the panel's size in the editor (later, with a mock-up).
8. **Rotation and size:** "don't rotate" and "left-right" everywhere; "all around" and "set size" only
   after a measurement on each board, S3 first.
9. **Clones:** after the scheduler, with a per-board cap from the manifest.
10. **The editor's layout in upload mode** when the sprite pane is always visible: a rendered mock-up
    before code, per the project rule.
