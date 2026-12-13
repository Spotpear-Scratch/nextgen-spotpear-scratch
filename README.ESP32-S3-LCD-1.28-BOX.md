# ESP32-S3-LCD-1.28-BOX — pins, buses, chips and headers

The SpotPear **ESP32-S3 1.28" round LCD BOX** ("ESP32-S3-N16R8 AI DeepSeek XiaoZhi … 1.28 inch Round
LCD BOX TouchScreen", product page
https://spotpear.com/shop/ESP32-S3-N16R8-AI-DeepSeek-XiaoZhi-XiaGe-Qwen-DouBao-1.28-inch-Round-LCD-BOX-TouchScreen.html;
variants with and without touch and battery are sold, the touch + battery one is the target). This
file is the wiring reference for the editor board `spotpear-s3-lcd-128-box` and the MicroPython
port that will follow it (`board-firmware/boards/SPOTPEARS3LCD128BOX`, TODO 20). Sources: the pin
list supplied at the bench (2026-09-11), the vendor samples in `../ESP32-S3-LCD-1.28-BOX/` — the
xiaozhi board definition `xiaozhi-esp32-main-V3-OFF-OTA/main/boards/sp-esp32-s3-1.28-box/`
(`config.h`, `sp-esp32-s3-1.28-box.cc`: the I2S and codec pins, the two I2C buses, the backlight
polarity, the GC9A01 init, the power-hold line), the Arduino `Video-Key-Switch/Arduino/main/main.ino`
(SD card and display pins) and the weather clock's `TFT_eSPI/User_Setup.h` (`GC9A01_DRIVER`,
`TFT_INVERSION_ON`). No schematic is available; anything marked *to verify* has not been measured.

## 1. The board

| Part | What it is |
|---|---|
| MCU | ESP32-S3 **N16R8**: 16 MB QSPI flash (W25Q128 on the SPI flash port), 8 MB octal PSRAM, 240 MHz, native USB on GPIO19/20 (USB-Serial-JTAG `303a:1001`) |
| Display | 1.28" round IPS, **240×240**, **GC9A01A** driver over 4-wire SPI (SCLK, MOSI, CS, DC, RESET), backlight on a PWM pin, active **low** (xiaozhi `DISPLAY_BACKLIGHT_OUTPUT_INVERT true`); colour order BGR, inversion on, mirror X (xiaozhi `LCD_RGB_ENDIAN_BGR`, `invert_color(true)`, `mirror(true, false)`) |
| Touch | **CST816** capacitive controller on its own I2C bus, address 0x15, reset and interrupt lines; xiaozhi probes TP_INT at boot (high = touch variant fitted) and reads registers 0x02.. (finger count, X, Y) — the CST8xx map `cst820.py` already decodes |
| Audio | **ES8311** codec (I2C 0x18 on the codec bus, I2S slave with MCLK from the ESP32): DAC → speaker through an amplifier enabled by PA_CTRL; ADC ← the two microphones (MIC1/MIC2 on the ES8311 analog input); xiaozhi runs it at 24 kHz |
| Storage | micro-SD slot on SDMMC (1-bit: CLK, CMD, D0, D3) |
| Buttons | **K2 = BOOT** on GPIO0 (active low, strapping pin); a hardware **power** button (the product's "Power Control"; not a GPIO) |
| LED | a **WS2812** RGB LED on GPIO48 (xiaozhi `BUILTIN_LED_GPIO` drives it through `led_strip`); `led.py` uses `neopixel` |
| Battery | VBAT sense on GPIO1 (ADC1 channel 0; divider ratio *to verify*); USB charging; a **power-hold line on GPIO3** that xiaozhi drives high at boot and low to switch the board off (`rtc_gpio` with hold enabled) — the same GPIO is on header pad P9 |
| Modem | header P5 carries a UART for a 4G module (TXD_4G GPIO40, RXD_4G GPIO39) |
| USB | Type-C: power, charging, firmware, REPL |

## 2. GPIO map

| GPIO | Signal | Direction | Bus / peripheral | Chip | Notes |
|---|---|---|---|---|---|
| 0 | BOOT / K2 | in | GPIO, `Pin(0, IN, PULL_UP)` | button | active low; strapping pin; also on header pad P13 |
| 1 | VBAT_ADC | in (analog) | ADC1 channel 0 | battery divider | ratio *to verify* (2:1 is the usual) |
| 2 | TFT_MOSI | out | SPI (display) | GC9A01 SDA | xiaozhi uses `SPI3_HOST`; MicroPython: `machine.SPI(2, …)` |
| 3 | power hold / P9 | out | GPIO (RTC) | power latch | xiaozhi: high at boot keeps the board on, low powers it off; header pad P9 |
| 4 | TFT_SCLK | out | SPI (display) | GC9A01 SCL | 40 MHz |
| 5 | TFT_CS | out | SPI (display) | GC9A01 CS | |
| 6 | TP_RST | out | GPIO | CST816 RST | |
| 7 | TP_SCL | out | I2C1 SCL | CST816 | touch bus |
| 8 | I2S DOUT | out | I2S0 data out | ES8311 DSDIN | playback (xiaozhi `AUDIO_I2S_GPIO_DOUT`) |
| 9 | I2S BCLK | out | I2S0 BCLK | ES8311 SCLK | |
| 10 | I2S DIN | in | I2S0 data in | ES8311 ASDOUT | microphones (xiaozhi `AUDIO_I2S_GPIO_DIN`) |
| 11 | TP_SDA | i/o | I2C1 SDA | CST816 | touch bus |
| 12 | TP_INT | in | GPIO IRQ | CST816 INT | high at boot when a touch panel is fitted |
| 13 | SDMMC_D3 | i/o | SDMMC data 3 | micro-SD | 1-bit mode: D3 is the card-select line, keep it high |
| 14 | codec SCL | out | I2C0 SCL | ES8311 | codec bus |
| 15 | codec SDA | i/o | I2C0 SDA | ES8311 | codec bus |
| 16 | I2S MCLK | out | I2S0 MCLK | ES8311 MCLK | 256 × sample rate |
| 17 | SDMMC_CLK | out | SDMMC clock | micro-SD | |
| 18 | SDMMC_CMD | i/o | SDMMC command | micro-SD | |
| 19 | USB D- | — | USB | Type-C | |
| 20 | USB D+ | — | USB | Type-C | |
| 21 | SDMMC_D0 | i/o | SDMMC data 0 | micro-SD | |
| 38 | TFT_RESET | out | GPIO | GC9A01 RES | active low |
| 39 | RXD_4G / P5 | in | UART (4G module) | header P5 | |
| 40 | TXD_4G / P5 | out | UART (4G module) | header P5 | |
| 41 | P14 | i/o | GPIO | header pad P14 | free |
| 42 | TFT_BL | out (PWM) | LEDC | backlight | **active low** |
| 43 | U0TXD / P11 | out | UART0 | header pad P11 | ROM banner at every reset |
| 44 | U0RXD / P10 | in | UART0 | header pad P10 | ROM download request at boot |
| 45 | I2S WS (LRCK) | out | I2S0 WS | ES8311 LRCK | strapping pin (VDD_SPI voltage): keep it free at reset |
| 46 | PA_CTRL | out | GPIO | speaker amplifier | high = speaker on (xiaozhi `AUDIO_CODEC_PA_PIN`); strapping pin, pulled down at reset |
| 47 | TFT_DC | out | GPIO | GC9A01 D/C | |
| 48 | LED | out | RMT / bitstream | WS2812 | one RGB pixel; colour order *to verify* |

Not used: GPIO 33–37 are the octal PSRAM bus; 22–32 do not exist on the S3.

## 3. Buses and who sits on them

| Bus | Pins | Devices | MicroPython |
|---|---|---|---|
| I2C0 "codec" | SDA 15, SCL 14 | 0x18 ES8311 | `machine.I2C(0, scl=Pin(14), sda=Pin(15), freq=400_000)` |
| I2C1 "touch" | SDA 11, SCL 7 (RST 6, INT 12) | 0x15 CST816 | `machine.I2C(1, scl=Pin(7), sda=Pin(11), freq=400_000)` |
| SPI display | SCLK 4, MOSI 2, CS 5, DC 47, RST 38, BL 42 | GC9A01A 240×240 | `machine.SPI(2, baudrate=40_000_000, sck=Pin(4), mosi=Pin(2), miso=None)` + a GC9A01 LVGL driver (the binding's `ili9XXX.gc9a01`, or `st77xx`-style Python) |
| I2S0 | MCLK 16, BCLK 9, WS 45, DOUT 8, DIN 10 | ES8311 (playback on DOUT, microphones on DIN, one direction per `machine.I2S` object) | `machine.I2S(0, sck=Pin(9), ws=Pin(45), sd=Pin(8), mck=Pin(16), mode=I2S.TX, bits=16, format=I2S.STEREO, rate=16000)`; `sd=Pin(10), mode=I2S.RX` |
| SDMMC | CLK 17, CMD 18, D0 21, D3 13 | micro-SD | `machine.SDCard(slot=1, width=1, sck=17, cmd=18, data=(21,))` (S3: SDMMC pins through the GPIO matrix; `cmd` / `data` need patch 0006 of the pinned MicroPython) |
| ADC1 | GPIO1 | battery divider | `machine.ADC(Pin(1), atten=ADC.ATTN_11DB)` |
| LEDC | GPIO42 | backlight | `machine.PWM(Pin(42), freq=1000)`; duty inverted (0 = full) |
| UART0 | GPIO43/44 | pads P11/P10 | REPL / bridge |
| UART (4G) | GPIO40/39 | pad P5 | `machine.UART(1, tx=40, rx=39)` |
| USB-Serial-JTAG | GPIO19/20 | host | VID:PID `303a:1001` |

## 4. Headers

| Pad | Signal | GPIO | Use |
|---|---|---|---|
| P5 | TXD_4G / RXD_4G | 40 / 39 | UART for a 4G module (or a free UART) |
| P9 | GP3 | 3 | the power-hold line (xiaozhi drives it high; a low switches the board off) — *to verify before offering it as a pin* |
| P10 | U0RXD | 44 | UART0 RX |
| P11 | U0TXD | 43 | UART0 TX |
| P13 | GP0 | 0 | BOOT / K2 button line |
| P14 | GP41 | 41 | free GPIO |

## 5. Chip identification

| Chip | How | Expected |
|---|---|---|
| ESP32-S3 | `esptool --before usb_reset chip_id`; the flash size from `flash_id` | 16 MB flash, 8 MB PSRAM |
| CST816 | I2C1 0x15, register 0xA7 (chip id; xiaozhi reads 0xA3) | CST816S 0xB4, CST816T 0xB5, CST816D 0xB6 |
| ES8311 | I2C0 0x18, registers 0xFD / 0xFE | 0x83 / 0x11 |
| GC9A01A | RDID commands 0x04 / 0xD3 over SPI (MISO not wired: no read path); a red fill is the identity test | |

## 6. Driver conventions to reuse from the other boards

* Display: the AMOLED's pattern, not the C3's (`docs/design-lcd-128-box.md` decision 1): the user C
  module `cmodules/gc9a01` (esp_lcd_panel_io_spi, DMA, the vendor init table) under the LVGL glue
  `lcd128.py`; 240×240, BGR in MADCTL and **no software green/blue exchange** (`spotpear_draw.SWAP_GB = False`
  in `spotpear.py`, `swapGB: false` in the manifest: with the exchange on, the R G B W Y C M strip read
  R B G W M C Y — session 16), inversion on, MADCTL mirror X; backlight
  PWM inverted, brightness through the PWM duty (the AMOLED uses the panel register).
* Touch: `cst820.py` as is (CST8xx register map, 0x15), on I2C1, `mirror=False` (checked on the bench 2026-12-13: the dot lands under the finger across the whole panel). After a lift, x and y keep the last touched point (TODO 120).
* Audio: `es8311.py` as is on I2C0, `power.amplifier` on GPIO46; the microphones through the ES8311
  ADC on DIN 10 (no ES7210 here), so `mic_level` / `record_wav` read the ES8311.
* Battery: `battery.py` with `ADC_PIN = 1` and the divider from the bench; no charger STAT pin is
  known.
* SD card: `machine.SDCard` mounted at `/sd` (the C3 has none; the AMOLED has none).
* Power: GPIO3 must stay high while running if it is the power-hold line; GPIO45/46 are strapping
  pins (WS and PA), which xiaozhi drives after boot without trouble.

## 7. To verify at the bench

The LED polarity, the battery divider, whether GPIO3 really is the power hold (measure the board
staying on with it low), the CST816 variant and its gesture ids, the display colour order and
inversion, the PA polarity, the SD slot in 1-bit mode, and which USB-Serial-JTAG serial number the
board reports (`ls -l /dev/serial/by-id/`).
