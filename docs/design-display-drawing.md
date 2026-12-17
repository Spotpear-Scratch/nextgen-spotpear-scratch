# Design: display drawing on a canvas (decided 2026-09-09)

Decisions taken in discussion with the owner during session 5; this file is the reference for
TODO rows 49, 52 and the rows added below (55–57).

## The problem

Every drawing block created LVGL objects on the active screen and never freed them. The
show-image block (`draw_grid`) made one `lv.obj` per lit cell per call. Measured on the C3 MiniTV
(session 4): 4.5 KB and 16 objects per 5x5 pass, 36 KB for the 16x16 heart, 380 ms per redraw
with 480 objects resident, MemoryError after about 40 passes of a `forever` + show-image program.
The cost grows with every object ever created because LVGL renders the 128x128 screen in four
partial strips and walks every object for each strip.

## Options weighed

| | Resident RAM on the C3 | 16x16 redraw | Bounded |
|---|---|---|---|
| Today | grows 36 KB per 16x16 call | 380 ms at 480 objects | no |
| (a) NxN cells created once, toggled per call | 7.5 KB (5x5), 77 KB (16x16) | 150–200 ms (object walk per strip) | yes, but too big and too slow at 16x16 |
| (b) one full-frame `lv.canvas`, blocks paint into it | 32 KB fixed, one object | ~5 ms paint + ~42 ms refresh | yes |
| (c) raw framebuffer via `st77xx.blit`, no LVGL | 32 KB | ~8 ms | yes, but fights LVGL's own refresh; loses fonts |

(b) measured on the MiniTV before the decision, with the display program resident:

| Measurement | Value |
|---|---|
| Free heap with the display program running, screen cleared | 140 KB |
| Canvas 128x128 RGB565 + framebuf wrapper | 34.7 KB |
| Free heap with the canvas in place | 105 KB |
| Heap drift after 21 heart redraws | 1.5 KB (the probe's own lists) |
| Largest contiguous free block afterwards | 44 KB |
| Paint the 16x16 heart through framebuf | 4.7 ms |
| Full refresh to glass (LVGL composite + 4 flush callbacks + SPI) | 42 ms |

## Decisions

1. **One canvas per screen, pen blocks paint into it.** `init_display()` creates a full-screen
   `lv.canvas` (RGB565, `width*height*2` bytes) as the first child of the screen. Every drawing
   block — pixel, line, rectangle, circle, the outlines, rounded rectangle, arc, show-image and
   text — paints into that buffer. No LVGL object is created per call. Later paints cover earlier
   ones, which is what the blocks did before (a pen).
2. **Allocated in `init_display()`, not lazily**, so the cost is fixed and taken while the heap is
   unfragmented (the largest free block was 44 KB after a run). The buffer is a module-level
   reference: LVGL holds a raw pointer to it and the collector does not see that (TODO 53 class).
3. **Painting paths.** MicroPython's `framebuf.FrameBuffer` wraps the same bytearray in RGB565
   for fill, pixel, filled rectangle, filled circle (`ellipse`) and 1-pixel lines — C speed, no
   allocation. LVGL's draw API through a canvas layer (`init_layer` / `draw_rect` / `draw_line`
   / `draw_arc` / `draw_label` / `finish_layer`) paints what framebuf cannot: text with the
   Montserrat 14/16/24 fonts, thick lines, outlines with a thickness, rounded corners, arcs.
   Both write native RGB565; the display driver byte-swaps at flush as before.
4. **Refresh stays with the 25 Hz LVGL event loop.** A block returns after the paint; LVGL
   coalesces all invalidations since the last tick into one repaint. Synchronous refresh per
   block was rejected: it never draws faster, only sooner, and multiplies the fixed per-refresh
   cost for loops of small draws. A `refresh()` function can be added later under a minor bump
   if a program needs "wait until drawn".
5. **Single draw buffer** (`doublebuffer=False` on the ST7735 driver): 8 KB recovered on the C3.
   RAM efficiency over throughput.
6. **Widgets stay LVGL objects above the canvas.** Anything with its own lifetime (the AMOLED's
   planned shapes, buttons, touch targets) is created after the canvas and renders on top of it.
   `clear_screen()` fills the canvas and deletes every other child of the screen, as before.
7. **"Set background" becomes "fill screen with".** The canvas has no "behind": recolouring the
   background means filling the canvas, which erases drawings. `set_screen_background_color()`
   keeps its name and signature and fills the canvas; the common block's label says what it does.
8. **Colour conversion in one place.** `rbg_to_rgb()` stays the single entry point (the AMOLED
   helper blocks call it) and delegates to `spotpear_draw.to_rgb()`. Verified by eye on the MiniTV
   (2026-09-09): with the swap off, a green block value shows blue and blue shows green, yellow
   shows purple and magenta shows yellow-green, on the framebuf path and LVGL's draw path alike;
   with it on, red/green/blue, white/yellow/cyan/magenta, coloured text and an arc are all right.
   So `SWAP_GB = True`: the inherited G/B swap was correct for this panel (TODO 49 closed).
   Revisited 2026-12-18: that exchange made up for the driver swapping LVGL's already swapped
   bytes back on every flush, which sent the panel little-endian pixels: pure red, black and white
   survived, other colours did not (a grey ramp came out green and magenta). The C3 now sets the
   panel's MADCTL BGR bit and drops the driver's swap (`bgr=True` in `init_display`), and its
   `spotpear.py` sets `SWAP_GB = False`, as the BOX's does; labelled R G B Y C M bars drawn
   through `draw_rectangle` are right. The manifest's `display.swapGB` (sprite palettes) is false too.
9. **Everything common.** The painter lives in one shared module,
   `board-firmware/modules-common/spotpear_draw.py`, symlinked into both boards' `modules/` and
   frozen by both manifests. Each board's `spotpear.py` only sets up its panel and delegates.
   The four pen extras that only the AMOLED block file carried as inline helpers (rectangle
   outline, circle outline, rounded rectangle, arc) become firmware functions on both boards and
   move to the common block set. **API 1.2.0 on both boards** (additions only; no signature
   changes; the draw functions now return None instead of an LVGL object — no block used the
   value).
10. **Out of scope, recorded as TODO rows:** the AMOLED "Animation" helper blocks stay in its block
    file as LVGL objects and roll into the sound + sprite phase (row 55); the Touch blocks are
    handled while debugging the AMOLED (row 56); the AMOLED canvas (466x466x2 = 434 KB, in the
    8 MB PSRAM) is written and tested against the fakes but unverified on hardware until its
    bring-up (row 57).

11. **Fonts (2026-09-09).** The 4-bit built-in Montserrat 14/16 blur one-pixel stems on the
    128 px panel. Both images now compile six fonts, chosen by eye from a mock written into the
    MiniTV's canvas: our own Montserrat 12 (1 bpp), 14 (2 bpp, also `LV_FONT_DEFAULT`) and 16
    (1 bpp), all generated with strong hinting by `tools/gen_fonts.sh` (lv_font_conv 1.5.3) into
    `cmodules/spotpear_fonts/`, plus LVGL's Montserrat 24 (4 bpp, the AMOLED and old programs)
    and Unscii 8/16 (1 bpp pixel fonts). The font is a second parameter next to the size, so the
    API stays append-only: `display_text_at_position(text, x, y, color, size=14, font="Montserrat")`,
    `spotpear.fonts()` lists the names, `spotpear_draw.font_for(size, font)` resolves them and
    falls back to Unscii-8 for any pair not compiled in (never an exception). The block's dropdown
    is `FONT` ("Montserrat-14", …) whose item `python` is the `size, 'Family'` pair, on both
    boards; the S3 `create_text` helper passes the pair through. **API 1.3.0 on both boards.**
    The set is defined in four places that must agree (fonts script, `patches/0002-lvgl-fonts.patch`,
    `spotpear_draw.FONTS`, the `font` menu); the firmware tests and the boards' template audit
    cover the last two.

## RAM budget on the C3 after this change

| | Before | After |
|---|---|---|
| Display (driver + draw buffers + screen) | 24 KB (2 x 8 KB buffers) | 16 KB (1 x 8 KB) |
| Canvas | — | 34.7 KB fixed |
| Per drawing call | ~300 B per object, never freed | 0 |
| 16x16 show-image call | 36 KB | 0 |

## Verification

- Host: `board-firmware/tests/draw_canvas.py` (the shared painter) and the drawing sections of `c3_spotpear_api.py` / `s3_spotpear_api.py` against the fake `lvgl` (which
  gains `canvas`, `layer_t`, the draw descriptors and the `draw_*` functions as recorders) and
  the real `framebuf`: tests assert pixels read back from the shared bytearray, plus the recorded
  LVGL draw calls for text, outlines, arcs and thick lines.
- MiniTV: before/after of a `forever` + show-image program (heap flat over minutes, redraw time),
  the three colour swatches read by the owner, the pen extras drawn once.
- Editor: block-set fixtures, generator tests and the api.json audit updated for the moved
  blocks, the label change and API 1.2.0.
