# Design: the ESP32-S3-LCD-1.28-BOX port (decided 2026-09-11, session 14)

The board: `README.ESP32-S3-LCD-1.28-BOX.md` (pins, buses, chips, headers). The editor board
`spotpear-s3-lcd-128-box` (device id `spotpears3box`) exists since session 12 with the AMOLED block
set plus `common:pin` / `common:engines` and no `firmware` block. This note records the user's
decisions for the MicroPython board `board-firmware/boards/SPOTPEARS3LCD128BOX`, made in session 12
and confirmed with additions in session 14.

## Decisions

1. **Display: an esp_lcd C module, the AMOLED pattern.** `cmodules/gc9a01/` modelled on
   `cmodules/co5300/` (DMA flushes, the ISR yield in the flush-done callback, the deinit finaliser)
   with the vendor GC9A01 init table: 240×240 over 4-wire SPI (SCLK 4, MOSI 2, CS 5, DC 47, RST 38,
   the README's GPIO map), BGR, inversion on, mirror X, the backlight PWM on GPIO42 inverted. Not the LVGL binding's `machine.SPI` `ili9XXX` driver. The LVGL glue (`init_display()`,
   the hard-reset guard after a soft reset) is the AMOLED's `amoled.py` with the module swapped.
2. **Touch: `cst820.py` on I2C1** (SDA 11, SCL 7, RST 6, INT 12), the AMOLED's driver unchanged.
3. **Audio: `es8311.py` on I2C0** (SDA 15, SCL 14); the microphones go through the ES8311 ADC
   (I2S DIN 10), there is no ES7210. `spotpear_sound.py` stays common to both S3 boards; only the
   codec wiring differs.
4. **Power and battery.** GPIO3 is the power-hold line: driven high at boot and kept high
   (`power.py`); `battery.py` reads GPIO1 (ADC).
5. **SD card.** `machine.SDCard(slot=1, width=1, sck=17, cmd=18, data=(21,))` (patch 0006; `d0=` as first written never worked, TODO 111) mounted at `/sd` at
   boot when a card is present (a missing card is not an error). The Files category and the
   blocks that use it are their own row (TODO 83).
6. **Flash layout: 16 MB**, two OTA slots, the assets partition, vfs (`partitions.csv`).
7. **Order.** The board directory and `make build-SPOTPEARS3LCD128BOX` first (the pinned tree, the
   firmware tests against the fakes), then `make stage-SPOTPEARS3LCD128BOX`, the manifest's
   `firmware` block, `api.json`, the demos and the generator's golden test. The connect dialog's
   switch step (decision 8 of the connect flow) then offers Reflash as the way back from a BOX
   carrying the 1.43 image.

Additions asked for in session 14, for both S3 boards where the hardware has the part (the block
sets stay common):

8. **A battery-level block in the Sensors group**: an ADC reading through `battery.py`
   (percent, with the raw voltage available), replacing nothing.
9. **Touch input in the Sensors group**: touched? / touch x / touch y reporters next to the other
   sensors, in addition to the Touch category's hat blocks.
10. **A speaker mute block (0 / 1)** in the Sound group: `set speaker mute [0/1]`, the amplifier
    enable line (AMOLED: AUDIOCTR GPIO46; BOX: see the README) through `spotpear_sound`.

## Verification

Firmware tests against the fakes (`board-firmware/tests`), `make build-SPOTPEARS3LCD128BOX` from a
committed tree, flash and `amoled_bench.py`-style checks at the bench (display fills, touch,
battery, sound, mic, SD), the demos through the editor, the generator's golden fixture for the new
blocks, the boards package's api.json audit.

## As implemented (session 14, 2026-09-12)

* `board-firmware/cmodules/gc9a01/` (decision 1): `gc9a01.Display(sclk=4, mosi=2, cs=5, dc=47,
  rst=38, freq=40_000_000, madctl=0x48, invert=True)`, `init()`, `flush()`, `alloc_buffer()`,
  `madctl()`, `invert()`, `sleep()` / `wake()`, `write_cmd()`; the same object API as `co5300`
  minus the register reads (no MISO) and the brightness register (the backlight is a PWM).
* `boards/SPOTPEARS3LCD128BOX/`: `lcd128.py` is the AMOLED glue without the 2-pixel rounder, plus
  the backlight on GPIO42 (`machine.PWM`, duty inverted, 100 % at start); `led.py` drives a
  **WS2812** on GPIO48 through `neopixel` (xiaozhi's `SingleLed` is an `led_strip`, not a plain
  LED; `set_led(1)` is a soft white, `led.color(r, g, b)` any colour); `power.py` has `hold()` for
  GPIO3 (called first thing in `_boot.py`), `amplifier()` for GPIO46, `power_off()`, and a no-op
  `codec_power()` because the board has no codec LDO enable; `battery.py` reads GPIO1 with a 2:1
  divider assumed and reports `is_charging()` False (no STAT line); the microphones are the
  ES8311's own ADC (`_mic_get` returns the codec with `MIC_GAIN_DB` 30 dB applied); the touch
  controller is created with `mirror=False` until the bench says otherwise; `PIN_MAP` = P14 41,
  P9 3, TX 40, RX 39, P13 0, P11 43, P10 44, `ADC_PINS` = (P9,); engines: UART #1 on TX/RX by
  default, PWM on any pad, soft I2C / SPI on two pads (no hardware I2C/SPI engine, as the
  manifest says); `_boot.py` mounts a FAT card at `/sd` when `machine.SDCard(slot=1, width=1,
  sck=17, cmd=18, data=(21,))` opens; an empty slot stays silent, any other failure prints `sd: ...`; BLE direct mode advertises `SpotPear-BOX128-…`.
* Tests: `tests/box_*.py`, `tests/lcd128_display.py`, fakes `gc9a01.py`, `neopixel.py`.
* Still to verify at the bench (README section 7): the LED type and colour order, the battery
  divider, the touch mirror, the PA polarity, the SD slot, and whether the power hold is needed on
  USB power.
* Decisions 8–10 (same session): `spotpear_engines.set_mute()` / `volume()` (the effective volume, 0
  while muted; `configure(mute_hook=)` for the amplifier) and `spotpear.set_speaker_mute(mute=1)` on
  all three boards, API **1.8.0** everywhere; the common Sound category's `speaker mute [on/off]`
  block (`set_speaker_mute(1)`); a **Sensors** category on both S3 block sets after Touch:
  `battery level %` (`battery_percent()`), `screen touched?`, `touch position x` / `y` (the same
  `touch_get()` as the Touch category). Demos: `sensors.sb3` for both S3 boards (battery level and
  the touch position on screen, mute / unmute around a tone on the button). The BOX gets the AMOLED
  demo set laid out for 240×240 (`scripts/demos/box.mjs`, `node scripts/build-demos.mjs box`) plus
  `pin.sb3` and `engines.sb3` for its pads; `test/box-blocks.test.js` in the generator is its
  golden test (98 blocks).
* Session 16, the colour order at the bench: a strip of red, green, blue, white, yellow, cyan,
  magenta drawn through the pen blocks and through the backdrop image path read R B G W M C Y on
  both — the shared module's green/blue exchange (right for the MiniTV) on top of the GC9A01's
  MADCTL BGR order. The BOX module sets `spotpear_draw.SWAP_GB = False` and the manifest
  `display.swapGB: false` (test `tests/box_colors.py`); red was in place, so MADCTL stays as it is.

## Unplugging restarts the BOX sometimes (TODO 121; proposed 2026-12-13, waiting for the user's approval)

**What the bench showed (2026-12-13).** With a program running, pulling the USB cable restarted the board in four
runs out of six. The board reported `PWRON_RESET` within the same second, and a log file in flash stopped
mid-run before any sleep. Idle at the REPL and one run of the power demo stayed up; plugging back in never
restarted it. The power latch (GPIO3) reads high, and holding it with pad hold changed nothing. MicroPython
reports a brown-out and a real power loss the same way (`ESP_RST_BROWNOUT` and `ESP_RST_POWERON` are both
`PWRON_RESET`), so the cause is still open.

**Proposed decisions.**

1. **Measure first.** `spotpear_board.reset_reason()` returns ESP-IDF's own `esp_reset_reason()` name (a few lines
   in an existing C module), and `info()` reports it. Then ten unplugs on the bench, each followed by a read.
2. **If it says `BROWNOUT`:** the chip's brown-out detector trips on the dip as the power switches from USB to the
   battery. Lower its threshold for the BOX (`CONFIG_ESP_BROWNOUT_DET_LVL_SEL`) rather than switching it off,
   because the detector also protects flash writes on a dying battery. Then ten unplugs without a restart.
3. **If it says `POWERON`:** the supply really drops out, and firmware can't fix that. The BOX README and the guide
   say that unplugging may restart the BOX, and that the program saved on the board then starts again.
4. **Sleep on battery is tested after this**, because every attempt so far restarted at the unplug, before any
   sleep: light sleep from the power demo's double-click, and deep sleep from its long press (wakes after 30 s).
