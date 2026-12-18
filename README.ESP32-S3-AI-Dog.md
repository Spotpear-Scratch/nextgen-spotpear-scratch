# ESP32-S3 AI Dog — pins, chips, open questions (WORK IN PROGRESS)

> **Work in progress.** Everything for this board was written before the dog arrived. Nothing here has run on
> the real dog: the firmware builds and passes its host tests, the editor board loads and generates Python, and
> that is all. Every value marked *TO VERIFY* is a guess from the pin list, the parts and the XiaoZhi reference
> design, and the firmware marks each such constant `# TO VERIFY on the real dog`.

The SpotPear **ESP32-S3 AI Dog**: a small four-legged robot with an OLED face, a speaker and a battery, sold with
the XiaoZhi voice-assistant firmware. This file is the wiring reference for the editor board
`spotpear-s3-ai-dog` (device id `spotpears3aidog`, manifest `"status": "wip"`) and the MicroPython port
`board-firmware/boards/SPOTPEARS3AIDOG`. Sources: the pin list supplied at the bench (2026-12-17: the OLED on IO41
and IO42, the four servos, the battery sense on IO2 and its divider, the NS4168 on IO7/IO15/IO16) and the XiaoZhi
reference design `eda-robot-pro` (an SSD1306 at 0x3C, on other pins; read for the parts it uses, its code is not
copied). No schematic is available.

## 1. The board

| Part | What it is | Known / to verify |
|---|---|---|
| MCU | ESP32-S3; taken to be **N16R8** (16 MB QSPI flash, 8 MB octal PSRAM) like the BOX, native USB (USB-Serial-JTAG `303a:1001`) | *TO VERIFY*: flash size, PSRAM size and mode (`esptool flash_id`, the XiaoZhi boot log) |
| Display | a **128×64 monochrome OLED** on I2C (IO41, IO42); an ST7735 is ruled out (that is SPI and colour) | *TO VERIFY*: the controller (**SSD1306** or **SH1106**), which pin is SDA, the address (0x3C assumed) and the orientation |
| Legs | **four hobby servos** at 4.2 V (straight from the battery), 50 Hz PWM: front left IO17, front right IO13, back left IO18, back right IO14 | *TO VERIFY*: 180° position servos (not 360° continuous), pulse range 500–2500 µs, which ones are mounted mirrored, the angles of the poses |
| Audio out | **NS4168** mono class-D amplifier with an I2S input, no codec and no MCLK: IO7 = SDATA, IO15 = BCLK, IO16 = LRCLK | known from the pin list; *TO VERIFY*: whether its CTRL/SD pin is wired to a GPIO (left alone today), the loudness |
| Microphone | unknown | *TO VERIFY*: a XiaoZhi dog listens, so there is probably one (a PDM or I2S MEMS mic); left out until its pins are known |
| Battery | Li-ion cell, 3.0–4.2 V; VBAT through a 100 kΩ / 100 kΩ divider with 100 nF to IO2 (ADC1 channel 1), so the pin sees VBAT/2 | known from the pin list; *TO VERIFY*: the reading against a multimeter, the charger and whether a charge-status line exists |
| Buttons | **BOOT** on GPIO0 (active low, strapping pin) | *TO VERIFY*: any other button, the power switch |
| USB | Type-C: power, charging, firmware, REPL | *TO VERIFY*: native USB (USB-Serial-JTAG) rather than a USB-UART bridge |

## 2. GPIO map

| GPIO | Signal | Direction | Peripheral | Notes |
|---|---|---|---|---|
| 0 | BOOT | in | GPIO, `Pin(0, IN, PULL_UP)` | active low; strapping pin; held at boot: `main.py` is not run (recovery) |
| 2 | VBAT/2 | in (analog) | ADC1 channel 1, `ADC(Pin(2), atten=ADC.ATTN_11DB)` | `read_uv() * 2` is VBAT |
| 7 | I2S SDATA | out | I2S0 data out | NS4168 SDATA |
| 13 | servo front right (leg 2) | out | PWM 50 Hz | mirrored (assumed) |
| 14 | servo back right (leg 4) | out | PWM 50 Hz | mirrored (assumed) |
| 15 | I2S BCLK | out | I2S0 BCLK | NS4168 BCLK |
| 16 | I2S LRCLK | out | I2S0 WS | NS4168 LRCLK (it also picks the channel: left on low) |
| 17 | servo front left (leg 1) | out | PWM 50 Hz | |
| 18 | servo back left (leg 3) | out | PWM 50 Hz | |
| 19, 20 | USB D-, D+ | — | USB | |
| 41 | OLED SDA (assumed) | i/o | I2C0 | *TO VERIFY*: SDA and SCL may be the other way round |
| 42 | OLED SCL (assumed) | out | I2C0, 400 kHz | |

Other GPIOs: unknown. The editor board lists **no pins** (no Pins or Engines blocks) until it is known which
GPIOs, if any, reach a connector.

## 3. What the software does with it

**Display: LVGL rendered in colour, thresholded to 1 bit.** `oled.py` keeps the LVGL display the other boards
have, so `spotpear_draw` (text, shapes, the 16×16 grid) and `spotpear_sprites` work unchanged. LVGL renders the
whole 128×64 frame in RGB565 into one 16 KB draw buffer; the flush callback turns the area it is given into the
OLED's page layout (8 rows per byte, `MONO_VLSB`, a 1 KB frame) with a viper function and sends only the pages and
columns that changed. A pixel is lit when any of red, green or blue is at half or more (`0x8410` in RGB565), so
pure red, green and blue all show; black and dark greys stay off. Rejected: LVGL's own 1-bit format
(`LV_COLOR_FORMAT_I1`, compiled in) thresholds on luminance at a compile-time 127, which loses pure red and blue,
and it wants areas rounded to 8 pixels and writes rows, not pages; MicroPython's `framebuf` palette blit cannot take a
65536-entry palette (the width is 16 bits). The editor dithers sprite costumes and backdrops to black and white
(Floyd-Steinberg, `display.monochrome` in the manifest) before uploading them.

`oled.py` has its settings at the top: `CONTROLLER = "ssd1306"` (or `"sh1106"`, which adds the 2-column offset of
its 132-column RAM), `I2C_SDA = 41`, `I2C_SCL = 42`, `ADDR = 0x3C`, `FLIP` (rotate 180°), `CONTRAST`. Brightness
maps to the contrast register.

**Legs: `dog.py`.** Leg angles are the leg's, not the servo's: 90 is straight down, more swings the foot forward.
`MIRROR` flips the right-hand servos, `TRIM` corrects each leg by a few degrees (the **trim** block sets it at run
time, ±30). A servo is powered by its first move and holds until **relax**; nothing moves at import or at boot.
Poses: stand (all 90), sit (back legs 150), lie down (front 170, back 10), bow (front 160). Walking is a trot (the
diagonal pairs swing together, `GAIT_AMPLITUDE` 25° either side), turning reverses one side; the dog stands after
each walk.

**Sound: NS4168 through `machine.I2S`.** Mono 16-bit at 16 kHz on I2S0 (BCLK 15, WS 16, SD 7), no MCLK. Tones,
notes, sound files (WAV and IMA ADPCM) and the volume work as on the BOX ("speaker #1"); the volume scales the
samples, since the amplifier has no volume control of its own.

**Battery**: `battery.py`, VBAT = 2 × the pin, 3.0 V empty, 4.2 V full. **Button**: BOOT, `get_button(1)`.

**Blocks** (the BOX's, minus touch, microphone, LED and pins): Display (with the 16×16 image centred as a 64×64
square, text, shapes, brightness), Sprites, Animation, **Legs** (pose, walk N steps, wave a paw, set / move a leg,
leg angle, relax, trim), Sound, Sound files, Power (battery, sleep, restart), Board (button, name, info, free
memory, BLE connected?), Timers, Console. Native MakeCode C++ extensions are not offered for the dog yet (the
editor builds them against a header bundle that comes with a firmware release).

## 4. What CI, releases and the site do with it

- **Editor**: the board is bundled and selectable, with a "Work in progress" label and a note on its card (seven
  languages). Its manifest has no `firmware` block: the connect dialog offers no Flash button, and a dog without
  SpotPear firmware gets "This editor has no firmware for this board yet." instead of a Reflash button.
- **Firmware**: `make build-SPOTPEARS3AIDOG` builds it; `make test-board` runs `tests/dog_*.py`; `make check-api`
  checks its committed `api.json`. `make stage-SPOTPEARS3AIDOG` and `make release-SPOTPEARS3AIDOG` refuse it
  (`WIP_BOARDS` in `board-firmware/Makefile`; `ALLOW_WIP=1` overrides on the day it is brought up).
- **Site**: `site_firmware.py` skips a manifest without `firmware.release`, so the test site and the release
  deploy download no images for it.

Build of 2026-12-18 (MicroPython master `483a622c`, ESP-IDF 6.1.1): app image 2,709,392 bytes, 1,484,912 bytes
free in the 4 MB OTA slot; partition table as the BOX (two 4 MB OTA slots, 2 MB assets, the rest a LittleFS VFS).

## 5. Open questions

1. **Display controller and pins**: SSD1306 or SH1106? Which of IO41/IO42 is SDA? Address 0x3C or 0x3D? Mounted
   upside down?
2. **Servos**: 180° position servos or 360° continuous? Pulse range? Which ones are mirrored, which angle is
   "straight down", what range a leg has before it hits the body? Do the servos brown out the ESP32 when all four
   start at once on a low battery?
3. **Microphone**: is there one, which kind (PDM or I2S), on which pins?
4. **Flash and PSRAM**: N16R8 as assumed? If the flash is 8 MB, the partition table must shrink.
5. **Power and charging**: a power switch, a charge-status line, an NS4168 shutdown line, a servo power switch?
6. **Anything else** on the board: an LED, a second button, sensors, free GPIOs on a connector?

## 6. When the dog arrives: checklist

Do these in order. Keep the dog lifted off the table (legs in the air) for anything that can move a servo.

1. **Back up the whole flash first**, before anything else touches it: the XiaoZhi firmware must be kept and can
   only be restored from this copy.
   `esptool.py --chip esp32s3 --port /dev/ttyACMx read_flash 0 ALL aidog-xiaozhi-full.bin` (and `flash_id` for
   the flash size). Store it with the other board backups, not in `/tmp`.
2. **Read the backup** (as data, never run it): `strings -n 6 aidog-xiaozhi-full.bin | grep -iE
   'ssd1306|sh1106|oled|board|dog|i2c|servo|mic|es8311|ns4168'` for the panel driver, the board name in the
   XiaoZhi build (its `BOARD_NAME`), I2C addresses and any microphone driver.
3. **Identity**: the XiaoZhi boot log on the serial port (chip, flash, PSRAM).
4. **I2C scan, both pin orders**, from a MicroPython REPL (our image: `make -C board-firmware
   deploy-SPOTPEARS3AIDOG PORT=...`, only after the backup of step 1; it does not move a servo at boot): `SoftI2C(sda=Pin(41), scl=Pin(42)).scan()` and `SoftI2C(sda=Pin(42), scl=Pin(41)).scan()`; the
   order that finds 0x3C (or 0x3D) is the right one; set `I2C_SDA`/`I2C_SCL`/`ADDR` in `oled.py` and in
   `mpconfigboard.h` (`MICROPY_HW_I2C0_SCL/SDA`) and the manifest's `buses`.
5. **SSD1306 or SH1106**: with `CONTROLLER = "ssd1306"`, draw a 1-pixel frame round the screen
   (`from spotpear import *; init_display(); draw_rectangle_outline(0, 0, 128, 64, 0xffffff)`). On an SSD1306 all four edges show. On an SH1106 the
   picture is shifted by 2 columns: the left edge is missing (or the right one wraps) and with horizontal
   addressing the rows smear. Then set `CONTROLLER = "sh1106"` and check the frame is whole. If the picture is
   upside down, set `FLIP = True`.
6. **Servos, one at a time, small range, dog lifted**: `import dog; dog.set_angle(1, 90)` then 80 and 100 only;
   check it holds still at 90 (a continuous servo would keep turning: stop with `dog.relax()` at once). If the
   ESP32 resets when a servo starts, the servos brown out the supply: note it before going further. Find which
   way each leg swings and fix `MIRROR`; then widen slowly to find `ANGLE_MIN`/`ANGLE_MAX`, set `TRIM` so 90 is
   straight down, tune `POSES` and the gait. Watch the battery voltage while all four move.
7. **Battery**: compare `battery_voltage()` with a multimeter on the cell at two charge levels; adjust `DIVIDER`
   in `battery.py` if they differ by more than a few percent.
8. **Sound**: `play_tone(440, 500)` at volume 30 first; check the channel (mono left) and loudness.
9. **Microphone**: look for it (step 2, the board photos), then add it like the BOX's.
10. **Release**: when the above is done, take `SPOTPEARS3AIDOG` out of `WIP_BOARDS`, build, `make
    stage-SPOTPEARS3AIDOG` (it writes the manifest's `firmware` block), remove `"status": "wip"` from the
    manifest, run the hardware tests (`board-firmware/hw-tests/`) and release.
