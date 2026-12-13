# Engines, pins and pack binding (design, decided 2026-09-10)

The phase between sprites (design-sprites-and-sound.md) and sampled sound: how a program claims
the header pins of a board, how bus and output "engines" are created once and shared, how a block
pack borrows an engine instead of constructing its own, and how a pack advertises a new sound
output. Discussed with the user on 2026-09-10.

## Facts the decisions rest on

* **ESP32-C3 muxing.** Nearly every peripheral goes through the GPIO matrix: UART (2, UART0 is
  the console), I2C (1 controller, plus `machine.SoftI2C`), LEDC PWM (6 channels, 4 timers),
  I2S (1, PDM output supported by the SoC, compiled out of the image), RMT, SPI2. Fixed: flash on
  GPIO12–17, USB-Serial-JTAG on GPIO18/19, ADC1 on GPIO0–4 (GPIO5 is ADC2, dead next to Wi-Fi),
  strapping pins 2, 8, 9. **SPI2 is the only general-purpose SPI and the display owns it**
  (GPIO3/4), so the header has software SPI only.
* **The MiniTV header** carries five IO pads by silk name: IO1, IO6, IO7, IO20, IO21 (GPIO1, 6,
  7, 20, 21). The firmware's `PIN_MAP` knew four (logical 1..4 = GPIO1/6/21/20); GPIO7 was the
  documented default I2C SCL. Only IO1 has an ADC.
* **IO20/IO21 are UART0's pads, not USB.** The REPL is on USB-Serial-JTAG (the port enables the
  UART REPL only without a USB path; `uart.h`), so nothing of ours drives them, but the ROM
  bootloader prints its banner on GPIO21 at 115200 on every reset and listens on GPIO20 for a
  download request. A device on IO21 sees the banner; IO1/IO6/IO7 see nothing.
* **The AMOLED has no user pads.** Its I2C0 (47/48) and I2S0 are internal. Engines exist on it
  only as the built-in codec output; the header engine blocks are hidden there by the badges.
* **Packs today construct their own bus.** `envsensor.py` hard-codes `machine.I2C(0, sda=6,
  scl=7)`; two packs on the bus each build an I2C0 object. Nothing can follow a pin change.
* **Heap.** With a display program resident the C3 has about 4 KB of MicroPython heap free
  (design-packs-and-capabilities.md, API table). Audio chunk and DMA buffers must be static or
  IDF-heap allocations on the C side.
* **Audio formats.** 16 kHz 16-bit mono PCM is 32 KB/s; the MiniTV file system is 960 KB (30 s).
  IMA ADPCM is 4 bits per sample at any rate: 4 KB/s at 8 kHz, 8 at 16, 11 at 22.05, 16 at
  32 kHz. Its decoder is ~30 lines of C and negligible CPU; MP3/Opus decoders do not fit. A piezo
  on a PWM pin rolls off above ~5 kHz, so rates above 8 kHz pay off only through an I2S module or
  the codec. Flash read speed was never the limit; storage is.

## Decisions

1. **Order.** Engines and the pin registry first, then the pack format (binding, `provides`),
   then the buzzer engine and the common Note/Tone blocks measured on the MiniTV, then sampled
   sound (the section "Sound" below and design-sprites-and-sound.md). Everything is built
   against the fakes; the buzzer is the first thing the user tests on hardware.
2. **Pins are named by silk screen, capability-tagged in the manifest.** `board.json` gains
   `header.pins`: `{name: "IO6", gpio: 6, caps: [...]}` with caps from `in out pwm adc i2c uart
   spi i2s` and a `note` for IO20/IO21 ("console at boot"). Pin dropdowns list silk names,
   filtered by the capability the argument declares (`"type": "pin", "caps": ["adc"]`); the
   generator emits the GPIO number. The firmware's `PIN_MAP` gains GPIO7 as logical pin 5 and a
   `PIN_NAMES` table; the logical numbers 1..4 stay as aliases so the existing Pins blocks and
   fixtures are unchanged. Reserved GPIOs (display 0/2/3/4/5, buttons 8/10, LED 11, USB 18/19)
   are listed under `header.reserved` and never offered.
3. **Engines are numbered instances created by Enable blocks.** A common "Engines" category:
   `enable I2C #[n] SDA [pin] SCL [pin] at [freq] kHz`, `enable UART #[n] TX [pin] RX [pin] at
   [baud]`, `enable SPI #[n] CLK [pin] MOSI [pin] MISO [pin]` (software SPI on the C3), `enable
   PWM #[n] on [pin] at [freq] Hz`, `buzzer #[n] on [pin]`, `sound output is [engine]`. The
   number indexes a per-protocol table in the firmware, not a hardware id: I2C #1 is the hardware
   controller, I2C #2 software I2C on its pins. The manifest's `header.engines` says how many of
   each protocol a board offers and which are `soft`. The generator hoists Enable blocks into
   setup, in workspace order, before any pack driver is instantiated.
4. **The board default.** With no Enable block, I2C #1 exists implicitly on the board's default
   pins (MiniTV: SDA IO6, SCL IO7, 100 kHz) so today's projects, fixtures and the six packs keep
   working; the registry still claims those pins as soon as an I2C block is in the workspace.
   PWM, UART and SPI have no implicit instance.
5. **A pin registry in the VM, conflicts as badges.** Every block with pin-typed arguments or an
   engine reference registers claims (pin → owner; engine → declared or not; I2C address per
   engine from pack manifests). Conflicts reuse the capability badge (✗ state, tooltip "IO6 is
   the SDA of I2C #1"): a second Enable with the same number, two owners of a pin, an engine
   reference without an Enable, two peripherals at one address on one bus. Upload refuses on a ✗
   the program uses, as it does today. Dropdowns cannot grey a single entry, so taken pins stay
   listed and are flagged when chosen.
6. **Packs bind to engines, never to pins.** Pack format version 2: a driver is a class whose
   constructor takes its engine (or pin) and never constructs a bus or touches hardware at import
   time; block arguments of `"type": "engine", "protocol": "i2c"` render a dropdown of the
   workspace's engines of that protocol (default `#1`); the generator instantiates one driver
   object per (pack, engine) in setup after the Enables, and pack block templates reference it as
   `${ENGINE}` → the instance name. `peripherals[].bus` stays; the probe (device library "is it
   plugged in") sends the project's pins for the bus instead of the manifest constants. Version-1
   packs keep loading (their drivers still build their own bus); the six bundled packs move to
   version 2.
7. **Firmware engine API (1.5.0).** `enable_i2c(n, sda, scl, freq)`, `i2c(n)`, `enable_uart(n,
   tx, rx, baud)`, `uart(n)`, `enable_spi(n, sck, mosi, miso, baud)`, `spi(n)`, `enable_pwm(n,
   pin, freq)`, `pwm(n)`, `enable_buzzer(n, pin)`, `set_sound_output(kind, n)`, `sound_output()`.
   All in the common module (`modules-common/spotpear_engines.py`) with the board module
   supplying `PIN_MAP`, `PIN_NAMES`, the hardware-controller counts and the built-in outputs. The
   AMOLED's `i2c(1)` is its internal bus. Objects are plain `machine.*` instances so packs and
   micropython-lib drivers take them unchanged. Interrupt handlers (pin, UART receive, timers,
   I2S) run in the scheduled context and get the session-6 guard for free; DMA is never exposed.
8. **Audio outputs are engines with a backend interface.** `start(rate, channels)`, `write(buf)`
   (non-blocking, returns bytes taken; DMA engines instead pass a "need more" callback that the
   firmware serves from the scheduled context), `stop()`, `set_volume(v)`, optional
   `tone(freq, ms)`; otherwise the firmware synthesises the tone as PCM. Built-in backends: the
   AMOLED codec, the MiniTV buzzer (tones only). Planned: an I2S module (`enable I2S #n BCLK
   LRCLK DATA`, three header pins) and a one-pin PDM output through the C3's I2S, unverified.
   `sound_play(name, wait)`/`sound_stop()` route to the current output; with no routing block the
   AMOLED uses its codec and the MiniTV the only audio engine in the workspace.
9. **Packs may provide engines.** Manifest `provides.engines: [{protocol: "audio", id, name,
   pins: [{role}], sampled, tones, rates}]`; the editor treats it as a gained feature (badges on
   the Sound blocks turn on when the pack's Enable block is in the workspace; the pack-library
   card says "adds: sound output"); the pack's Enable block carries `"role": "engine"` and typed
   pin arguments, and its Python registers the driver instance with the audio table. A backend
   with `sampled: false, named: true` (a DFPlayer-style module) gets only "play sound [name]"
   later. `board-firmware/tests/fakes` gains a reference backend; the loader lints `provides` and
   the driver class's methods.
10. **Sound format.** The board decoder accepts PCM WAV (hand-copied files, the AMOLED's path
    block) and IMA ADPCM WAV (format tag 0x11). The editor always encodes IMA ADPCM mono; the
    rate is a per-sound "on the board" quality dropdown in the Sounds tab (8 / 16 / 22.05 /
    32 kHz, default 16 kHz), stored in the sound's project metadata through one marked hook, with
    a project default in the Upload dialog and a "sound bytes vs free flash" total. The codec is
    never on a play block: the file header says what it is. Decoding is in C (`cmodules`).
11. **Sounds travel like costumes** (`/assets/sounds/<sprite>/<sound>.wav` + index with hashes,
    converted at Upload only when the program plays a sound, unchanged files skipped), the Sound
    category is common (play sound until done, start sound, stop all sounds, set volume, play note
    for ms, play tone for ms), "start sound" streams from the scheduled context, microphone and
    recording stay AMOLED-only. Session-7 decisions 3–8 as proposed, with 2 replaced by 10 above.
12. **The MiniTV's sampled output is the I2S PDM transmitter on one header pin** (decided
    2026-09-10 after the TODO 64 measurement; `cmodules/spotpear_pdm`, both images). Block
    `PDM output #n on [pin] CLK [none | pin]`: two pin dropdowns, CLK default none. Without a
    clock pin the DAC line mode (PDM clock 6.144 MHz, a piezo or an RC filter + amplifier); with
    one the codec line mode (PDM clock 128 × rate, PDM-input amplifiers such as the MAX98358),
    and the plan claims the second pad. It registers as the sound output "pdm #n": `sampled:
    true`, `start/write/stop` through the DMA ring, tones synthesised as PCM by the firmware
    (decision 8); the buzzer stays the tones-only output. The LEDC alternative (a timer ISR
    writing a PWM duty per sample) was rejected: per-sample CPU work in IRAM and 8-bit
    resolution against DMA and a hardware sigma-delta. `machine.I2S` stays compiled out; the
    module calls the IDF driver.
13. **Playback is pumped from the DMA "buffer sent" callback, not a timer** (decided 2026-09-10,
    session 9, with 14–18). The PDM module schedules a Python handler with `micropython.schedule`
    whenever a DMA buffer frees, as `machine.I2S.irq` does; the handler reads the next file chunk,
    calls the C decoder and writes the result. No polling, the ring never runs dry while the
    display loop runs, nothing Python runs in interrupt context (the session-6 guard stays
    intact). "Play until done" is the same pump with the program waiting on a flag.
14. **One voice per board.** Starting a sound while one plays replaces it; a note or tone takes
    the voice and stops a sound. Scratch mixes sounds freely; mixing in Python is out of reach
    on the C3 and mixing in C is a later option. The docs say so plainly.
15. **Tones on the PDM output are sine waves generated in C** inside the module, fed from the
    same DMA callback with no Python involvement, so held tones cost nothing while a program
    runs. The buzzer keeps its square wave. Volume is a linear gain applied in C to the decoder
    output and to the tone (PDM has no hardware volume).
16. **Standard IMA ADPCM WAV blocks** (256-byte block align, 505 samples per block) so the files
    also play on a PC and on the AMOLED. The C decoder works whole blocks into static buffers,
    no per-chunk allocation. The output rate follows the file: a sound at another rate stops and
    restarts the I2S channel (a few ms).
17. **The player is one common module**, `modules-common/spotpear_sound.py`, for both boards. A
    backend provides `start(rate, channels)` / `write(buf)` / `stop()` and an `on_need(callback)`
    hook; the AMOLED codec backend gets the same hook through `machine.I2S.irq` at its bring-up,
    untested until then.
18. **The Sounds tab appears in upload mode**, with the per-sound rate dropdown of decision 10
    and Scratch's own record and trim tools untouched: one marked hook in the layout file.
    Settled with them: the file lives at `/assets/sounds/<sprite>/<sound>.wav` and uploads only
    when a block plays it (decision 11); the C3 manifest lists `engines.pdm` with count 1 (one
    I2S controller).

## As implemented (2026-09-10, session 8)

* **Pins on the wire are the logical ids** the Pins blocks always used (`1..5`), not GPIO numbers:
  decision 2 amended. The manifest's `pins[]` carry `name` (silk), `id`, `gpio`, `capabilities`
  and a `note`; dropdowns show the silk name and emit the id; the firmware's `pin_gpio()` takes a
  silk name or an id. This keeps saved projects (values 1..4) and the golden fixtures meaningful;
  the old `P0` (value 0, never in `PIN_MAP`) is gone from the menu. A sourced menu that resolves to
  nothing on a board offers `none` (value `''`), because a Blockly dropdown cannot be empty.
* **Engines in the manifest**: `engines: {i2c: {count: 3, implicit: [1], soft: 2}, uart: {count:
  2}, spi: {count: 2, soft: 1}, pwm: {count: 6}, buzzer: {count: 2, audio: true}}` on the C3,
  `{codec: {count: 1, audio: true, builtin: true, implicit: [1]}}` on the AMOLED. Menus with
  `source: "engines:<protocol>"` list `#1..#count`; `engines:audio` lists every output as
  `<kind> #n` with the value `kind:n`, which `set_sound_output("buzzer:1")` accepts. Since
  session 11 (TODO 66) the blocks that *use* an engine carry `engines:<protocol>:enabled`
  (`engines:audio:enabled` for `sound output is`): the VM lists the instances of the editing
  target's pin plan when the dropdown opens (`scratch-vm/src/devices/workspace-engines.js`), a
  placeholder with an empty value until an enable block exists; the enable blocks keep the
  manifest list.
* **Blocks**: `engine: {provides, number}` marks an enable block, `engine: {needs: "audio"}` a
  block that needs a sound output; `python.hoist: "engines"` sends the rendered line to the
  generator's new `engines_` bucket (printed before the setups, once per `<protocol>#<n>`, the
  last enable wins); `python.instance: {name, code}` constructs a pack's driver object once in
  setup (`_env_1 = envsensor.EnvSensor(i2c(1))`) and `${INSTANCE}` names it in the block's code.
  The common `engines` and `sound` categories live in `boards/common/blocks.json`; the AMOLED's
  old `sound` category became the common one plus an `audio` category (`play sound file`, `audio
  off`); its `playNote` now emits `play_note` (a frequency or a note name both work).
* **Firmware**: `modules-common/spotpear_engines.py` (see `board-firmware/README.md`, "Engines and
  sound outputs"); the C3's `PIN_MAP` gained `5: 7` and `PIN_NAMES`; the S3's `i2c(n=1)`,
  `play_tone` and `set_volume` route through the engines module, its codec is `_CodecOutput`.
  `spotpear_draw.ctrl_c_pending()` stops at EOF (the host test runner has no stdin). API 1.5.0.
* **Pin plan**: `@spotpear/boards` `planMeta` / `computePinPlan` (pure), `scratch-gui`
  `spotpear-pin-plan.js` walks the workspace (fields, shadow fields, reporters as unknown),
  re-badges flagged blocks ✗ with the reasons as tooltip and adds the reasons to the upload gate.
  Two Pins blocks may share a pad; an engine's pad is exclusive; the implicit I2C #1 claims the
  default pads as soon as a block refers to it.
* **Packs**: format 2 accepted next to 1 (`example-led-strip` stays at 1 as the reference). The
  five pin packs call `spotpear.pin_gpio`; `c3-header-bmp280-aht20` is the engine-bound example.
  `provides.engines` is validated; a pack's own "sound output is <engine>" block routes to it
  (`set_sound_output(kind, n)`), the built-in outputs menu lists the board's only. The API audit
  audits `python.instance.code` and accepts `${INSTANCE}.method()` calls.
* **Not done here**: sampled sound (TODO 63, done in session 9), the PDM/I2S experiment (64),
  dynamic engine menus (66, done in session 11), Playwright coverage of the plan badges (the unit
  tests cover the walker and the plan).

## Sound (open until the buzzer is measured)

Built blind against the fakes: `enable_buzzer`, `play_note`/`play_tone` through the PWM backend,
the routing. The user tests the buzzer on the MiniTV (the pin is whichever the Enable block
names). Sampled playback needs the AMOLED, or the I2S/PDM experiment on the MiniTV (one bounded
day before buying hardware).

## As implemented (2026-09-10, session 9): decisions 12–18

* **Firmware (API 1.6.0)**: `cmodules/spotpear_pdm` (`irq(handler)` scheduled from the I2S "sent"
  callback, `tone_start/tone_stop` sine in C at most 3 buffers ahead, `set_volume`, a saturating
  unsent-bytes counter behind `queued()`), `cmodules/spotpear_adpcm` (`decode_block(src, dst,
  gain)`, `scale`), `spotpear_engines.PdmOutput` + `enable_pdm(n, pin, clk=None)` + `sampled_output()`
  + the one-voice hook, `modules-common/spotpear_sound.py` (`sound_play(name, wait)`,
  `sound_stop()`, `sound_playing()`, names resolved through `/assets/sounds/index.json` else the
  safe name), `tests/c3_sound.py` with `fakes/spotpear_pdm.py` and `fakes/spotpear_adpcm.py` (the
  reference encoder). Two reboots found on hardware and fixed: the handler root pointer starts as
  NULL, not None; absolute sent/written counters drift while the DMA idles.
* **Editor**: `enablePdm` and `playSoundUntilDone` / `startSound` in the common set; `engines.pdm`
  and `sampled` in the manifests (validator + schema); the plan's `sampled-audio` need; goldens,
  fixtures and the AMOLED sound demo. device-link `convert/adpcm.ts` (byte-identical to the Python
  reference, golden fixture), `sounds.ts`; scratch-vm `devices/sounds.js`, the upload config carries
  `sounds`; scratch-gui `lib/sound-bundles.js` (the sounds a program plays, the editing sprite
  first, the sound bank's decoded buffer else `decodeAudioData`), the Sounds tab in upload mode,
  the "on the board" rate control in the sound editor (`sound.spotpearRate`, session only: TODO 69).
* **Amended**: sounds live flat at `/assets/sounds/<name>.wav` (decision 18 said per sprite): the
  play blocks name a sound, not a sprite, and the upload picks the editing sprite's sound first.
* **Measured end to end**: from the editor, `PDM output #1 on IO1`, `play note`, `play sound Meow
  until done`, `start sound Meow`: the upload wrote `Meow.wav` (6.9 KB ADPCM) and the index, the
  program ran in 2.6 s, the meow audible on the piezo. On the REPL: 4 notes of 250 ms in 1015 ms,
  an 847 ms sound with `wait` in 884 ms, `start sound` back in 30 ms, no heap growth.

## Measured (2026-09-10, session 9): the PDM output on the MiniTV

`spotpear_pdm.start(1, 16000)` on IO1 with a bare passive piezo to GND, image `17d5e5487d`:
1 s of 440 Hz tone queued in 1006 ms and 1695 ms of the Scratch "Meow" sample (16 kHz PCM) in
1695 ms, so the transmitter drains at the sample rate with no interrupt work in Python. The user
heard the meow, quiet but recognisable; a full-scale 440 Hz tone was not audible (a piezo disc
barely moves below its 2–4 kHz resonance); the GPIO drive strength (`DRIVE_0` vs `DRIVE_3`) made
no audible difference. Conclusion: the one-pin PDM output works and needs no extra chip; a bare
piezo is a quiet transducer, real loudness is the RC filter + amplifier wiring. Decision 12 and
TODO 68 follow. Build note: a new user C module whose qstrs collide with frozen code
("redeclaration of enumerator MP_QSTR_port") needs `build-<BOARD>/genhdr`, `frozen_content.c`,
`lv_mp.c` and `lv_mp.c.pp` deleted before the rebuild; deleting only part of `genhdr` loses the
binding's names (`MP_QSTR_lvgl undeclared`).
