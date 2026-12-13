# SpotPear ESP32-S3 1.43" AMOLED AI development board — hardware facts

Product: "ESP32-S3 1.43inch AMOLED Display AI Development Board 466×466" (Spotpear SKU
020813800000), the Waveshare **ESP32-S3-Touch-AMOLED-1.43C** design. Vendor page:
https://spotpear.com/wiki/ESP32-S3-1.43-inch-C-AMOLED-Display-Capacitive-TouchScreen.html.
Demo code, schematic PDF and factory firmware: https://github.com/waveshareteam/ESP32-S3-Touch-AMOLED-1.43C
(`04_Schematic/ESP32-S3-Touch-AMOLED-1.43C-Schematic.pdf`, `02_Example/espidf_v5.5.3/*`,
`03_Firmware/01_fac_v1.0.bin`, `02_xiaozhi_v2.2.6.bin`). Facts below were taken from
`02_Example/espidf_v5.5.3/06_LVGL_V9_Test/components/port_bsp/bsp_config.h`,
`esp32_s3_touch_amoled_1.43c.cpp` and `externlib/codec_board/board_cfg.txt` on 2026-09-07; the
schematic was read on 2026-09-11 (pull resistors, LED wiring, chip references) and the full
per-GPIO table with the chips on each bus is `../../README.ESP32-S3-Touch-AMOLED-1.43C.md`.

## MCU
ESP32-S3-PICO-1-N8R8: 8 MB flash (QIO), 8 MB octal PSRAM (`CONFIG_SPIRAM_MODE_OCT`, 80 MHz),
240 MHz. Native USB on GPIO19/20 (Type-C). BOOT button GPIO0. PWR button is a power-path
control (hold BOOT, press PWR to enter download mode). Exposed pads: one I2C, one UART, USB.

## Pin map

| Function | GPIO | Notes |
|---|---|---|
| I2C SDA / SCL | 47 / 48 | one bus (`I2C_NUM_0`, 400 kHz) shared by touch, ES8311, ES7210 |
| AMOLED QSPI SCLK | 14 | `SPI2_HOST`, 40 MHz, mode 0, quad |
| AMOLED QSPI D0 / D1 / D2 / D3 | 9 / 10 / 11 / 12 | |
| AMOLED CS | 15 | no DC line (`dc_gpio_num = -1`) |
| AMOLED RST | 13 | |
| AMOLED TE | 8 | tearing effect, optional |
| Touch RST / INT | 16 / 17 | CST820 at I2C 0x15 |
| I2S MCLK / BCLK / LRCK(WS) | 38 / 39 / 40 | `I2S_NUM_0` |
| I2S DOUT (ESP → codec DSDIN) | 41 | playback |
| I2S DIN (codec DSOUT → ESP) | 42 | record (ES7210) |
| PA enable (NS4150B CTRL) | 46 | `pa_gain: 6` in the vendor config; R32 10 kΩ pull-down: muted at boot, high = on |
| Codec LDO enable (RT9193 EN, "CODEC_EN") | 18 | R18 10 kΩ pull-up: the audio 3.3 V rail is on at power-up; low switches ES8311/ES7210 off |
| Battery ADC | 4 | ADC1 channel 3, 12 dB attenuation, voltage = calibrated mV × 2 |
| Charger status (ETA6098 STAT) | 7 | input with pull-up |
| User LED | 5 | LED1 anode on 3V3, cathode through R9 10 kΩ to the pin: on when low (schematic, `led.py` `ACTIVE_HIGH = False`) |
| Button | 0 | BOOT, active low |

Nothing found for SD card, IMU, RTC or an IO expander on this variant (the `tca9554` driver in
the vendor tree is a generic codec-board component, not wired here). Verify against the schematic
before relying on that.

## Display: CO5300 AMOLED, 466×466, driven with the SH8601 command set over QSPI
The vendor uses `espressif/esp_lcd_sh8601` with `flags.use_qspi_interface = 1`, `lcd_cmd_bits = 32`,
`lcd_param_bits = 8`, 16 bpp RGB, then `esp_lcd_panel_set_gap(panel, 0x08, 0)` (every demo: the
window gap at run time is 8 columns although the init table's CASET says 6; `co5300.X_GAP` is 8,
`x_gap=6` is the fallback if the picture is two columns off). Commands are sent
as 32-bit words: `0x02 << 24 | cmd << 8` for parameters, `0x32 << 24 | 0x2C << 8` for pixel data
(SH8601 convention). Init sequence (cmd, data, delay ms):

```
0xFE 00 | 0xC4 80 | 0x3A 55 (RGB565) | 0x35 00 (TE on) | 0x53 20 | 0x51 FF (brightness) |
0x36 C0 (MADCTL) | 0x63 FF | 0x2A 00 06 01 D7 (columns 6..471) | 0x2B 00 00 01 D1 (rows 0..465) |
0x11 (sleep out, wait 100 ms) | 0x29 (display on)
```
Brightness: command 0x51 with one byte 0..255 (vendor maps percent × 255 / 100).

## Touch: CST820 (I2C 0x15)
Reset pulse on GPIO16: high 200 ms, low 200 ms, high 200 ms. Standard CST8xx register map:
0x01 gesture, 0x02 finger count, 0x03..0x06 X/Y (12-bit, high nibble in the first byte),
0xA7 chip id. Read the vendor `bsp_touch_read` for the exact decode before writing the driver.

## Audio
ES8311 codec (I2C 0x18) for playback through the NS4150 amplifier on GPIO46, ES7210 (I2C 0x40)
for the dual-microphone array. Vendor config: `out: {codec: ES8311, pa: 46, pa_gain: 6,
use_mclk: 1}`, `in: {codec: ES7210}`. MicroPython path: `machine.I2S(0, sck=39, ws=40, sd=41,
mck=38, mode=I2S.TX, bits=16, format=I2S.MONO|STEREO, rate=16000)` after the ES8311 register
init over I2C, `I2S.RX` on sd=42 after the ES7210 init.

## Power
3.7 V LiPo on MX1.25, ETA6098 charger, PWR button power path. Battery voltage from GPIO4 ×2.
