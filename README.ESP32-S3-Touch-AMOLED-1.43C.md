# ESP32-S3-Touch-AMOLED-1.43C — pins, buses and chips

The SpotPear "ESP32-S3 1.43inch AMOLED AI development board" (SKU 020813800000) is the Waveshare
**ESP32-S3-Touch-AMOLED-1.43C** design. This file is the wiring reference for the MicroPython board
`board-firmware/boards/SPOTPEARS3AMOLED143` (editor board id `spotpear-s3-amoled-143`): which GPIO
carries what, on which bus, to which chip, and how each chip identifies itself. Sources: the vendor
`bsp_config.h` and `esp32_s3_touch_amoled_1.43c.cpp` (`02_Example/espidf_v5.5.3/06_LVGL_V9_Test/`),
`board_cfg.txt` (`externlib/codec_board`), the schematic
`04_Schematic/ESP32-S3-Touch-AMOLED-1.43C-Schematic.pdf` (Altium export, read with `pdftotext`) in
`../ESP32-S3-Touch-AMOLED-1.43C/`, checked on 2026-09-11. Where a fact comes from the schematic
alone (LED polarity, the pull resistors on the enables) it says so; nothing in this file has been
measured on the board yet — see "Still to verify".

Firmware notes that build on this: `board-firmware/docs/amoled-143c-hardware.md` (init tables,
timings, MicroPython calls) and `board-firmware/README.md` ("Display path (S3)").

## 1. The board

| Part | Reference | What it is |
|---|---|---|
| MCU | U1 ESP32-S3-PICO-1-N8R8 | 8 MB QIO flash, 8 MB octal PSRAM (`CONFIG_SPIRAM_MODE_OCT`, GPIO33–37 are the PSRAM bus), 240 MHz, native USB |
| Display | J4 (28-pin FPC), **CO5300** driver | 1.43" AMOLED, 466×466 RGB, QSPI (IM0/IM1 select resistors not fitted = QSPI), VCI_EN pulled to 3V3 through R40 10 kΩ (panel supply always on) |
| Touch | **CST820** (on the display FPC) | capacitive touch, I2C address 0x15, chip-id register 0xA7 = 0xB7 |
| Codec | U2 **ES8311** | mono DAC (+ unused ADC), I2C address 0x18 (CE pin pulled low through R25), I2S slave, MCLK from the ESP32 |
| Amplifier | U3 **NS4150B** | mono class-D, IN± from ES8311 OUTP/OUTN, enable pin CTRL pulled low through R32 10 kΩ, speaker on the PH1.25 2-pin connector |
| Microphones | U9 **ES7210** + 2 MEMS mics | four-channel ADC with MIC1 and MIC2 wired (MIC3/MIC4 parts not fitted), I2C address 0x40 (A0 = A1 = 0), chip-id registers 0xFD/0xFE = 0x72/0x10 |
| Audio LDO | U4 **RT9193-33PB** | 3.3 V "A3V3" rail for ES8311, ES7210 and the mic bias; EN = CODEC_EN (GPIO18), pulled up to 3V3 through R18 10 kΩ, so the rail is **on at power-up** |
| Charger | U5 **ETA6098** | Li-Po charger from VBUS; STAT pin (open drain) to GPIO7; battery on the second PH1.25 2-pin connector |
| Battery sense | R7 / R5 200 kΩ + 200 kΩ | VBAT ÷ 2 → BAT_ADC (GPIO4); 100 nF filter |
| System supply | U6 TPS63020 buck-boost | VSYS → VCC3V3 |
| Power button | U8 ECJ23001 + Q1/Q2 AO3401 | PWR key (K2) latches the battery power path; hold BOOT and press PWR for download mode |
| Boot button | K1 | GPIO0, active low, 10 kΩ pull-up |
| LED | LED1 green 0602 | anode to VCC3V3, cathode through R9 10 kΩ to GPIO5 → **lights when GPIO5 is low** (schematic; polarity to confirm at the bench) |
| USB | Type-C, D1 LTVS16 ESD | GPIO19/20 native USB, enumerates as USB-Serial-JTAG `303a:1001` |
| Pads | test points / pad header | VCC3V3, GND, U0TXD (GPIO43), U0RXD (GPIO44), AUDIO_SCL (GPIO48), AUDIO_SDA (GPIO47) |

## 2. GPIO map

| GPIO | Net (schematic) | Direction | Bus / peripheral | Connected chip | Notes |
|---|---|---|---|---|---|
| 0 | GP0 / KEY | in | GPIO, `Pin(0, IN, PULL_UP)` | K1 BOOT button | active low; strapping pin (download mode with PWR) |
| 1, 2, 3, 6, 21, 45 | GP1… | — | — | — | not used on this board |
| 4 | BAT_ADC | in (analog) | ADC1 channel 3, 12 dB attenuation | R7/R5 divider from VBAT | volts = 2 × pin voltage (vendor: calibrated mV × 2) |
| 5 | GP5 | out | GPIO | LED1 (through R9 10 kΩ) | active **low** per the schematic |
| 7 | STAT | in | GPIO, `Pin(7, IN, PULL_UP)` | ETA6098 STAT (open drain) | low = charging, high-impedance (reads high) = charge complete or no VBUS |
| 8 | LCD_TE | in | GPIO | CO5300 TE | tearing-effect pulse, optional (`0x35 00` in the init table turns it on) |
| 9 | LCD_SIO0 / LCD_D0 | i/o | SPI2_HOST QSPI data 0 | CO5300 | GPIO-matrix routed (not the FSPI IOMUX pins) |
| 10 | LCD_SIO1 / LCD_D1 | i/o | SPI2_HOST QSPI data 1 | CO5300 | |
| 11 | LCD_SIO2 / LCD_D2 | i/o | SPI2_HOST QSPI data 2 | CO5300 | |
| 12 | LCD_SIO3 / LCD_D3 | i/o | SPI2_HOST QSPI data 3 | CO5300 | |
| 13 | LCD_RESET | out | GPIO | CO5300 RESX | active low; low ≥ 10 ms, then 150 ms before the first command |
| 14 | LCD_CLK | out | SPI2_HOST SCLK | CO5300 | 40 MHz, mode 0 |
| 15 | LCD_CS | out | SPI2_HOST CS | CO5300 | no D/C line: commands are 32-bit QSPI words |
| 16 | TP_RESET | out | GPIO | CST820 RST | vendor pulse: high 200 ms, low 200 ms, high 200 ms |
| 17 | TP_INT | in | GPIO IRQ | CST820 INT | falling edge on touch events |
| 18 | CODEC_EN | out | GPIO | RT9193 EN (audio A3V3 rail) | high = codecs powered; R18 10 kΩ pull-up → on by default, drive low to power the audio stage down |
| 19 | ESP_USB_N | — | USB D- | Type-C | USB-Serial-JTAG console |
| 20 | ESP_USB_P | — | USB D+ | Type-C | |
| 38 | MCLK | out | I2S0 MCLK | ES8311 MCLK (pin 2) and ES7210 MCLK (pin 5, through R49 51 Ω) | 256 × sample rate |
| 39 | I2S_SCLK | out | I2S0 BCLK | ES8311 SCLK, ES7210 SCLK | |
| 40 | I2S_LRCK | out | I2S0 WS | ES8311 LRCK, ES7210 LRCK | |
| 41 | I2S_DSDIN | out | I2S0 data out (`sd` in TX mode) | ES8311 DSDIN (DAC input) | playback |
| 42 | I2S_DSOUT | in | I2S0 data in (`sd` in RX mode) | ES7210 SDOUT1 | microphones (the ES8311's own ASDOUT is not wired) |
| 43 | U0TXD | out | UART0 | pad | REPL on the UART pads |
| 44 | U0RXD | in | UART0 | pad | |
| 46 | AUDIOCTR | out | GPIO | NS4150B CTRL (pin 1) | high = amplifier on; R32 10 kΩ pull-down → muted at boot (also a strapping pin: keep it low at reset) |
| 47 | AUDIO_SDA = TP_SDA | i/o | I2C0 SDA | CST820, ES8311, ES7210, pad | R41 4.7 kΩ pull-up |
| 48 | AUDIO_SCL = TP_SCL | out | I2C0 SCL | CST820, ES8311, ES7210, pad | R42 4.7 kΩ pull-up, 400 kHz |

## 3. Buses and who sits on them

| Bus | Pins | Devices | MicroPython |
|---|---|---|---|
| I2C0 (the only I2C) | SDA 47, SCL 48 | 0x15 CST820 touch, 0x18 ES8311 codec, 0x40 ES7210 mic ADC; the same wires go to the pads | `machine.I2C(0, scl=Pin(48), sda=Pin(47), freq=400_000)`; `spotpear.i2c(1)`; `i2c.scan()` → `[21, 24, 64]` with the audio rail on |
| SPI2_HOST, quad | SCLK 14, D0–D3 9/10/11/12, CS 15, RST 13, TE 8 | CO5300 AMOLED | `co5300.Display(...)` (C module, `esp_lcd_panel_io_spi` in quad mode); `machine.SPI` cannot drive four data lines |
| I2S0 | MCLK 38, BCLK 39, WS 40, DOUT 41, DIN 42 | ES8311 (playback on DOUT) and ES7210 (record on DIN) share MCLK/BCLK/WS, so playback and recording are exclusive in `machine.I2S` (one direction per object) | `machine.I2S(0, sck=Pin(39), ws=Pin(40), sd=Pin(41), mck=Pin(38), mode=I2S.TX, bits=16, format=I2S.STEREO, rate=16000)`; `sd=Pin(42), mode=I2S.RX` for the mics |
| ADC1 | GPIO4 (channel 3) | battery divider | `machine.ADC(Pin(4), atten=ADC.ATTN_11DB).read_uv() * 2` |
| USB-Serial-JTAG | GPIO19/20 | host | the REPL / editor link, VID:PID `303a:1001` |
| UART0 | GPIO43/44 | pads | second REPL (`MICROPY_HW_ENABLE_UART_REPL`) |

Power-up state that matters for a driver: the audio rail (CODEC_EN) is **on** and the amplifier
(AUDIOCTR) is **off** before any GPIO is driven; the display's own supply (VCI_EN) is on; the LED is
off only while GPIO5 is high or floating high (a `Pin(5, OUT)` that defaults low would turn it on).

## 4. Chip identification

| Chip | How to identify | Expected |
|---|---|---|
| ESP32-S3 | `esptool --before usb_reset chip_id`; `os.uname().machine` | `ESP32-S3 (QFN56) (revision …)`, `Spotpear S3-1.43 AMOLED (version <sha>) with ESP32S3` |
| CST820 | I2C 0x15, register 0xA7 | 0xB7 (the CST816S family answers 0xB4/0xB5) |
| ES8311 | I2C 0x18, registers 0xFD and 0xFE | 0x83, 0x11 |
| ES7210 | I2C 0x40, registers 0xFD and 0xFE | 0x72, 0x10 |
| CO5300 | no read path in the driver (QSPI read opcode 0x03 is not implemented); a red `fill_screen` is the identity test | picture, no two-column shift with `x_gap=8` |
| ETA6098 | GPIO7 with and without the USB cable | low while charging, high otherwise |

## 5. Driver conventions used by the firmware

* Display: 32-bit QSPI command words, `0x02<<24 | cmd<<8` for parameters (one data line) and
  `0x32<<24 | 0x2C<<8` for pixels (four data lines), the vendor init table (`0xFE 00, 0xC4 80,
  0x3A 55, 0x35 00, 0x53 20, 0x51 FF, 0x36 C0, 0x63 FF, 0x2A 0006 01D7, 0x2B 0000 01D1, 0x11 +100 ms,
  0x29`), a window gap of **8 columns** (`esp_lcd_panel_set_gap(panel, 0x08, 0)` in every vendor
  demo; the init table's own CASET says 6 — pass `x_gap=6` to `co5300.Display` if the picture is
  two columns off), windows aligned to 2 pixels, brightness through command 0x51 (0–255).
* Touch: read 6 bytes from register 0x01 (gesture, finger count, X high/low, Y high/low); pressed
  = finger count ≠ 0 and event ≠ lift-up; the point is mirrored (`466 - x`, `466 - y`) to match
  MADCTL 0xC0.
* Audio: raise CODEC_EN (already high), configure the ES8311 (slave, MCLK from pad, I2S 16-bit)
  and only then raise AUDIOCTR; drop AUDIOCTR before touching the codec clocks. The ES7210 is
  configured for MIC1 + MIC2 at 30 dB.
* Battery: average of 8 `read_uv()` samples × 2; charging = GPIO7 low.
* LED: `Pin(5, OUT)`, on = low.

## 6. Measured at the bench (2026-09-11, session 12)

* GPIO47/48 idle high with the external pull-ups, drive and read back; GPIO18 reads pulled up,
  GPIO46 pulled down, GPIO16 floats low until driven; the flash chip is 16 MB.
* With USB power only and no battery: `BAT_ADC` reads 0 V, STAT high, **I2C0 is empty** (no
  0x15 / 0x18 / 0x40) with CODEC_EN high, low or floating — under our firmware and under both
  vendor images (`01_fac_v1.0.bin` logs `I2C_If: Fail to write to dev 30/80`, `02_xiaozhi_v2.2.6.bin`
  asserts in its codec constructor and reboots). The panel answers no register read and shows
  nothing under any image. The PWR key power-cycles the whole board (USB drops for 2 s).
* Still to verify with a battery attached and a meter: VSYS / A3V3 / the panel connector's VBAT
  pins, then the LED polarity, the 8-column gap, the CST820 gesture ids, MCLK from
  `machine.I2S(mck=38)`, the ES7210 mic selection (the vendor picks MIC1+MIC3 in I2S mode and all
  four in TDM; the schematic wires MIC1 and MIC2), and the battery reading against the meter.
