# Sprites and sound (design, 2026-09-09)

The next feature phase after the canvas (design-display-drawing.md) and the fonts (its decision 11):
Scratch's own sprites and costumes on the boards, and later sound on the MiniTV. Discussed and
decided with the user on 2026-09-09; the sprite half is built (TODO 60), the sound half is open.

## Sprites: what was measured first

One 32×32 sprite as an `lv.image` above the canvas on the MiniTV (image `0fbe5a6121`), moved
and fully refreshed each step:

| Sprite source | ms per move | RAM per sprite |
|---|---|---|
| File in flash, LVGL's 500 B read cache | 108 | 432 B |
| File in flash, read cache 4 KB (whole file) | 22 | 432 B |
| Same, 4-bit palette file (588 B on flash) | 23 | 432 B |
| Bytes in RAM (`lv.image_dsc_t`) | 14 | 3 KB + object |
| A plain `lv.obj` rectangle (the floor) | 16 | |

Transparency composites over the canvas and over other widgets; erase and redraw are LVGL's own
invalidation, so nothing in our code remembers what was under a sprite. Software rotation works
but was not measured with the cache.

## Decisions

1. **Format.** Costumes become LVGL indexed images: 4-bit (16-entry palette, entry 0 transparent,
   half a byte per pixel), 8-bit when a costume has more than 15 colours. The converter
   (`device-link/src/convert/indexed.ts`) quantises to RGB565 first, then median-cut; the panel's
   green/blue exchange is applied to the palette from the manifest (`display.swapGB`), so the
   firmware stays colour-agnostic. SVG is never sent: LVGL here has no vector rasteriser; the
   browser draws the costume (`scratch-gui/src/lib/sprite-bundles.js`).
2. **Size caps per board** from the manifest (`display.spriteBox`): 64×64 on the MiniTV, 200×200
   on the AMOLED. Costumes scale down to fit, never up, and are padded so the costume's rotation
   centre is the bitmap's centre. Scratch's "set size" is not offered.
3. **Storage.** `/assets/sprites/<sprite>/<costume>.bin` plus `index.json` (Scratch's costume
   order and a hash per file), written by the upload (`device-link/src/sprites.ts` `uploadSprites`,
   called from the VM socket before `main.py`) only when the program calls `sprite_create`, and
   only for costume files whose hash changed. RAM holds the widgets and a transient read buffer.
4. **Engine.** `board-firmware/modules-common/spotpear_sprites.py`, shared by both boards: one
   registry of named widgets. A *sprite* is an `lv.image` fed from its costume files; a *shape*
   is an `lv.obj` or `lv.label`. The AMOLED's Animation blocks, whose inline helpers stopped
   working when the drawing calls started painting into the canvas, now call the same module
   (`shape_create/text/move/glide/show/fade/remove/x/y`), which closes TODO 55.
5. **Coordinates.** Sprites use Scratch's system (origin at the panel centre, y up, the costume's
   centre on the point); shapes, text and the drawing blocks keep the panel's (top-left, y down).
   `sprite_move` walks along +x (Scratch's direction is not modelled, decision 8).
6. **Clear screen** deletes every sprite and shape (it already deleted every widget above the
   canvas); a program creates them again after a clear.
7. **File access** through the binding's Python `fs_driver` with a 4 KB cache per open file
   (measured above). A C driver over MicroPython's VFS is the escalation if the AMOLED's larger
   costumes need it; the fonts C module shows the pattern.
8. **Rotation and mirroring** are deferred: not offered on the C3, to be measured on the AMOLED.

Implementation calls made while building:

- **Sprites and costumes are named by dropdowns that accept a reporter** (since session 11,
  TODO 27; string inputs before): `project:sprites` / `project:costumes` menus list the project's
  names when they open (`scratch-vm/src/devices/project-menus.js`, the editing sprite's costumes
  first), the generator quotes the value, and a variable dropped on the menu lets a program name
  a sprite it computes. A costume is a name, or a 1-based number through a reporter. Projects
  saved with the text input still load and generate the same call.
- **Which sprites travel:** every non-stage sprite of the project, whenever the program creates
  a sprite at all. Projects are small; the hash check keeps the second upload short.
- **Directory names** are made safe on both sides with the same rule (`safeName` /
  `safe_name`: ASCII letters, digits, `_`, `-`; 32 characters; never empty), so a sprite called
  "My Cat" lives in `/assets/sprites/My_Cat/` and the program still says `'My Cat'`.
- **API 1.4.0** on both boards: `sprite_create/costume/next_costume/costume_number/costume_name/
  go_to/move/glide/show/remove/x/y/touching` and `shape_create/text/move/glide/show/fade/remove/
  x/y`. A glide or fade blocks the program for its duration, like Scratch's glide.
- **Unknown names raise** `ValueError` with a message that says what to do ("sprite 'x' is not
  on the board: upload the program from the editor"); `sprite_touching` with an unknown name is
  False.
- **The Costumes tab is available in upload mode** (`scratch-gui/src/lib/spotpear-upload-layout.js`,
  three marked lines in `gui.jsx`): while it is active the stage and sprite pane take the hardware
  panel's place so the paint editor has its preview and sprite list; the Code tab brings the
  hardware panel back. The Sounds tab stays hidden until the sound phase.
- The common block set gains a **Sprites** category (both boards include it): create, go to,
  move, glide, switch costume, next costume, show/hide, remove, x, y, costume #, touching.

## Verified on the MiniTV (2026-09-09, image `17d7a92`)

- The editor's own Upload, on a fresh page with the default project (Sprite1 = the Scratch cat,
  two SVG costumes): the hardware console shows "Uploading sprite Sprite1 costume costume1
  (5004 bytes)… costume2 (4620 bytes)… Uploading main.py", the board restarts into the program.
  The cat has more than 15 colours, so both costumes are 8-bit indexed (62×64, 4 KB palette +
  pixels). Read back from the panel: the cat at Scratch (30, 20) after a glide and a costume switch.
- `sprite_create` from the files took 78 ms, a 800 ms glide took 831 ms, free heap 111 KB with the
  sprite on screen (the same as before the sprite existed).
- Found on the way: Ctrl-C (which the editor sends before every upload) landing inside the panel
  driver's SPI write left LVGL waiting for `flush_ready()` forever; the timer never returned and
  the board went quiet, MicroPython stopped reading USB and host writes blocked. Both drivers now
  call `flush_ready()` in a `finally`, `spotpear_draw.guard_event_loop()` masks interrupts during
  each LVGL pass and freezes the loop when a Ctrl-C arrived meanwhile, and device-link spreads its
  Ctrl-Cs 40 ms apart (TODO 58's first real case). A hung board of that kind is
  revived by esptool's `--before usb_reset` sequence, then `make serial-ready`.
- Not verified: the AMOLED (its image is staged), rotation, more than one moving sprite.

## Sound (decided 2026-09-10, design-engines-and-packs.md)

The MiniTV has no codec. Decided with the engines phase (design-engines-and-packs.md decisions
8–11): tones and notes through a PWM buzzer engine on a header pin now, sampled sound through an
audio-output engine (the AMOLED codec built in; an I2S module or a one-pin PDM output on the
MiniTV once verified). Sounds are IMA ADPCM mono WAV at a per-sound rate (8/16/22.05/32 kHz,
default 16), PCM WAV stays accepted for hand-copied files; they travel like costumes
(`/assets/sounds/<sprite>/<sound>.wav` + index). The Sound category is common: play sound until
done, start sound, stop all sounds, set volume, play note for ms, play tone for ms. Microphone and
recording stay AMOLED-only behind badges.

## Backdrops (session 16, 2026-09-12)

The user's request: "Switch to backdrop" is missing; it should fill the display with the selected
backdrop image, scaled to the size of the display and uploaded to the file system. Decided in the
session under these numbered assumptions (the user was not on hand; each can be overturned):

9. **Blocks.** "switch backdrop to [backdrop]" and "next backdrop" in the common Sprites category
   (both boards), plus a "backdrop name" reporter; the dropdown `project:backdrops` lists the
   stage's costumes (a name, or a 1-based number through a reporter, like costumes).
10. **Conversion.** Every backdrop of the stage is rasterised to fill the board's display
    (`display.width × height` from the manifest): scaled to cover, centred and cropped, so a 4:3
    Scratch backdrop on a square panel loses its side margins rather than being distorted. The
    encoding is the costumes' (LVGL indexed, 4-bit up to 15 colours, 8-bit above, entry 0
    transparent, the panel's green/blue exchange from the manifest): a photo is posterised to 256
    colours; an RGB565 format is the escalation if that shows.
11. **Storage.** `/assets/backdrops/<backdrop>.bin` next to an `index.json` in the same format as
    a sprite's (`{"costumes": [{name, file, hash}]}`); written by the same uploader
    (`uploadSprites` with a bundle root), only when the program calls `switch_backdrop` /
    `next_backdrop`, only for files whose hash changed.
12. **Painting.** A backdrop is painted into the canvas (the pen layer) with LVGL's draw API, not
    kept as a widget: pen blocks draw over it, sprites and shapes stay above it, nothing stays in
    RAM after the paint. "clear screen" fills the canvas and repaints the current backdrop
    (Scratch's "erase all" keeps the backdrop); "fill screen with" covers it and forgets it.
13. **API 1.9.0** on every board: `switch_backdrop(name)`, `next_backdrop()`, `backdrop_name()`;
    the board-side logic lives in `spotpear_sprites` (the index) and `spotpear_draw.Canvas.image`
    (the paint), the board files only delegate.
14. **Tones on the ES8311 codec** (the S3 boards; bench 2026-12-13, the user chose option 3, "both"): a softened square
    wave near full scale (amplitude 30000, each edge ramped over a sixteenth of the period) instead of a sine at 12000,
    which was barely audible below ~500 Hz on the BOX's small speaker; the volume block still sets the loudness (the
    codec's DAC volume). `start tone` returns at once: the codec output's own `tone_start()` is fed by a 20 ms soft timer,
    a slice per tick (not I2S's irq mode, which hung the board when stopped), and a tone or a sound that follows stops
    it first (the output had none, and the engines' fallback
    played a blocking 10 s tone).

As implemented (session 16): the blocks and the `projectBackdrops` menu in `boards/common/blocks.json`
(`project:backdrops` accepted by `validate-blocks.ts`, listed by `scratch-vm/src/devices/project-menus.js`
`projectBackdrops`); the conversion in `scratch-gui/src/lib/sprite-bundles.js` (`rasterizeBackdrop`: scale
to cover, `cropCentre`; the stage's bundle is the last one, flagged `backdrops: true`, built with the
display size from `getDeviceDisplay`); the VM's `devices/sprites.js` attaches the sprite bundles when the
program calls `sprite_create` and the backdrop bundle when it calls `switch_backdrop` / `next_backdrop`;
the socket maps the flagged bundle to device-link `backdropBundle` (root `/assets`, directory
`backdrops`; `uploadSprites` takes a `root` per bundle). On the board `spotpear_sprites.backdrop_switch /
backdrop_next / backdrop_name / backdrop_repaint / backdrop_forget` and `spotpear_draw.Canvas.image`
(`lv.draw_image` into the canvas layer, the file streamed by LVGL's decoder); the board modules'
`switch_backdrop`, `next_backdrop`, `backdrop_name`; `clear_screen` repaints after its fill,
`set_screen_background_color` forgets. Tests: `board-firmware/tests/backdrop.py`, device-link
`sprites.test.ts` "backdrops", VM `devices_sprites.js`, `devices_project-menus.js`, the socket test, GUI
`sprite-bundles.test.js`, the generator goldens, the S3 `sprites.sb3` demos (a `sky` backdrop drawn as an
SVG, "next backdrop" and the name on the button). Not yet seen on hardware (TODO 86).

## Codec audio from C (TODO 119; proposed 2026-12-13, waiting for the user's approval)

**What the bench showed.** Tones and sounds on the S3 codec boards tear when the main program stalls: a display
redraw takes 100–200 ms, and the Python tone feed (a 20 ms soft timer writing 25 ms slices) runs on the same
thread. The ESP-IDF I2S output ring starts full and stays full, so a write blocks at real-time pace and the ring
size is both the start delay and the only cushion. Two attempts in Python made it worse (a 100 ms lead; a 32 KB
ring with a 300 ms lead). The user chose to move the feed into C after the bench tests.

**Proposed decisions.**

1. **A C module `spotpear_codec`** in `board-firmware/cmodules`, built for the two S3 boards. It follows the shape of
   `spotpear_pdm` (start / write / tone / stop / queued / active) so that `spotpear_engines` can treat both alike.
   It owns the codec's I2S port in standard mode, TX and RX on the same port as the ES8311 needs, with MCLK.
2. **A FreeRTOS task on core 0 feeds the DMA.** MicroPython runs on core 1. The task waits on the I2S "sent" event
   and refills from a ring, with no Python and no `micropython.schedule` in the path, so a stalled main program
   can't starve it. Its priority is above the idle task and below Wi-Fi/BLE.
3. **The ring lives in PSRAM: 64 KB, about 1 s of 16 kHz stereo.** `write()` copies into the ring and returns at
   once with the number of bytes it took. The DMA ring stays small (about 32 ms), so a sound starts quickly.
4. **Tones are generated in C** (the softened square wave of decision 14, at the volume set). `tone_start` and
   `tone_stop` touch only a flag, so a tone keeps playing through any stall.
5. **Sounds (WAV and ADPCM samples) are decoded into the ring by Python ahead of time.** A sample the size of
   the built-in Meow (under 1 s) fits in the ring whole, so it plays without any further Python. A longer one is
   topped up from the existing pump, and now has a cushion of 1 s instead of 128 ms.
6. **Recording moves too** (`record(buf)` fills a buffer from the RX channel in the same task), so playback and
   recording share one owner of the port. TODO 118's microphone gain is set in the same place.
7. **Soft reset stops the task and frees the port**, through the same `deinit_all` hook as patch 0007's virtual
   timers. A Ctrl-C during a tone leaves the board working.
8. **The block API doesn't change.** `_CodecOutput` in `spotpear.py` switches from `machine.I2S` to the module;
   the C3 and the PDM engine are untouched.

**Tests.** The unix port gets a fake `spotpear_codec` (like the I2S fake) for the Python side: tone start and
stop, sample queueing, recording. On the BOX: the sound demo while the display redraws in a loop, by ear and
with a recording through the microphones (gaps show as silence in the WAV); `tone_start` returns at once; a
soft reset during a tone leaves the board working.
