# The parts catalogue: the working list (generated 2026-12-19)

What `tools/parts-survey/` found and wrote to `openblocks/packages/spotpear-boards/parts/listing.json`, for
deciding which parts to make ready next. The format and the rules are in
[design-parts-catalogue.md](design-parts-catalogue.md); this page is the result, and changes whenever the listing
is regenerated.

## Inputs (pinned)

| Source | Version read | What became entries |
|---|---|---|
| SpotPear Blocks (`parts/`, `packs/`, `kits/`) | this repository | 31 bundled parts |
| Adafruit CircuitPython bundle, py source release | `20261219` | 309 library records (of 422 libraries: 138 helpers are not parts); tiers: portable 286, displayio 76, ble 17, chip-specific 16, pulse 10, network 9, audio 6, linux 2 |
| micropython-lib `micropython/drivers`, `micropython/lora` | commit `0fe96b4d29c5` | 18 drivers (of 20: `onewire` is a bus, `lora-stm32wl5` is a microcontroller's own radio) |
| MakeCode extensions (tools/makecode-survey, corpus of 2026-12-17) | 573 folders, 558 repositories, 341 approved by Microsoft | 377 extensions (299 approved, 78 not approved) |
| C++ coverage snapshot (`tools/parts-survey/cpp-coverage.json`) | the coverage tool's run of 19 December: the released header bundles of `fw-bbc-microbit-2.1.2_spotpear3` and the ESP32 firmware `f9a1239e72` (micro:bit 126 of 192 link, 123 with every function; C3 and S3 123 and 119) | only softens a target's answer for an extension with C++ |

The importer's regression over the 573 folders gave the same numbers as `tools/makecode-survey/regression-baseline.json`
(527 valid, 20 without blocks, 26 not imported, no crash; 7506 blocks).

## The listing in numbers

641 entries.

| Status | Entries | Meaning |
|---|---|---|
| ready | 102 | a bundled part: wire it today (51 of them use the pin blocks, `pinLevel`; 5 fetch their driver from its repository when added) |
| pins | 0 | works today with the pin blocks, no wireable part yet (added 2026-12-19; the fourteen pin-level parts it was made for are bundled now, so it is empty until a new one is listed) |
| driver | 240 | a MicroPython driver exists (micropython-lib, or an Adafruit library of the portable tier) |
| makecode | 265 | a MakeCode extension imports with blocks that work on at least one target |
| unsupported | 34 | none of the routes works yet; `reason` says why (2 of them have no source at all) |

| Category | ready | pins | driver | makecode | unsupported | total |
|---|---|---|---|---|---|---|
| sensors | 26 |  | 120 | 43 | 9 | 198 |
| kits | 1 |  |  | 98 | 11 | 110 |
| expansion |  |  | 1 | 70 |  | 71 |
| displays | 6 |  | 30 | 7 | 11 | 54 |
| other (ADC, DAC, clocks, memory, expanders) |  |  | 31 | 10 | 2 | 43 |
| input | 13 |  | 16 | 10 |  | 39 |
| communication | 6 |  | 12 | 13 |  | 31 |
| basics | 25 |  |  |  |  | 25 |
| motors | 10 |  | 4 | 4 |  | 18 |
| lights | 3 |  | 7 | 6 | 1 | 17 |
| sound | 2 |  | 11 | 4 |  | 17 |
| power | 8 |  | 8 |  |  | 16 |
| prototyping | 2 |  |  |  |  | 2 |

Kinds: 265 chips, 156 modules, 110 kits, 71 expansion boards, 39 plain parts.

Entries by source (an entry may have several): MakeCode 313, Adafruit 276, SpotPear 102, micropython-lib 18.
Source records: MakeCode 377, Adafruit 309, SpotPear 102, micropython-lib 18.

| Target | yes | maybe | no |
|---|---|---|---|
| `bbc-microbit` | 242 | 363 | 36 |
| `esp32` | 150 | 418 | 73 |

A bundled part none of whose power pins takes 3.3 V (`needs` starting above 3.6 V) is `maybe` on the micro:bit, whose
pins give 3.3 V: it needs a 5 V supply of its own there (the ESP32 boards have a 5 V pin).

A target's answer is the best of the entry's routes: a `driver` entry is `yes` on a target when a MakeCode
extension for the same chip imports there with every block working, and `maybe` when only the driver exists (it
needs the driver importer and is unchecked; on the micro:bit memory is tight). A MakeCode kit or expansion board
is at most `maybe` on the ESP32: it is made for the micro:bit's edge connector.

**Routes that work today** (`routes`): 325 entries have at least one; 31 add a bundled part, 299 import a
MakeCode extension (359 extension routes in all), on the micro:bit for 299 entries and on the ESP32 for 257.
Every `makecode` entry has one, and so do 25 `driver` entries, whose chip also has an extension that imports
(`ssd1306` has 11): the editor can offer the import there too. The other 234 `driver` entries and all 34
`unsupported` ones have none.

## MakeCode: what was listed and what was left out

All 341 approved repositories were classified. 299 are listed; the others:

- 38 are not hardware: 21 tagged Software by Microsoft, 7 with no sign of hardware in their code (no pins,
  buses, serial or LED strips), 4 machine learning or software for the micro:bit itself, 4 Bluetooth, radio or
  app services, 1 deprecated copy, 1 Jacdac (modules of its own ecosystem, no blocks to import);
- 19 are the same repository under a second spelling in Microsoft's list (`DFRobot/pxt-maqueen` and
  `dfrobot/pxt-maqueen`), or the same extension published twice (`elecfreaks/xgo-rider` and `elecfreaks/pxt-xgo`,
  `jacdac/pxt-jacdac` and `microsoft/pxt-jacdac`): folded into one.

Of the 217 folders that are not approved (found by code search), 78 real hardware products are listed. They
were kept by hand (`makecode.include` in `tools/parts-survey/overrides.json`) or join a chip they name:

AITosee Sengo1, Sengo2 and Sentry2 vision sensors; Arya11111 natural-science board and OLED; the Calliope
SSD1306 OLED and Qwiic OpenLog ports; DFRobot IR, Wi-Fi IoT, XiaMi board, HTTP/MQTT, Micro:Diorama, NFC, OBLOQ,
DS18B20, gamepad, joystick and keyboard; Electronic Cats LoRa; JellySTEM; an ESP32 Wi-Fi module; a serial MP3
player; RobSenseTech Carbot; Robotics Brno RBCX; SGBotic AM2320, BH1750, EZO dissolved oxygen, I2C SR04, DS18B20,
I2C LCD, light, MP3, plant watering, robot board, RTC, scale and thermal printer; STEMax soil moisture; a
universal IR remote; WEEEMAKE; Fuzzy Makers; Yahboom's six IR receivers; Grove switch; d3jd IR; emakefun MQTT;
Aspara smart grower; ICM-42670-P; MagicEco fine dust; KittenBot SensorPlus and ModulePlus; Labplus blue:bit kit;
fisica:bit; Robobloq; OSOYOO IR; cBit IR; SparkFun gator:RTC; ICreateRobot; tinkertanker DS1820 and microSD;
tomato:bit; UMI IR; TK IR remote car; Waveshare 1.8" LCD; another MQTT; WLKATA; XinaBox RL0x, SG35, SL03 and
SL25; a Chinese SSD1306 OLED; YF sensors. (The full list is the `approved: false` sources of the listing.)

The other 139 non-approved folders were left out: 90 not confirmed as products (forks, tests, copies), 15 with
no sign of hardware, 34 forks of a listed extension.

## Next to make ready: the top 40 `driver` entries

Ranked by classroom popularity (the parts Mixly and Mind+ put first, and those with many MakeCode extensions),
then by how little the driver needs: a micropython-lib driver runs unchanged; an Adafruit library of the
portable tier needs the driver importer's busio / `adafruit_bus_device` layer, and a small one fits the
micro:bit better. MakeCode = how many MakeCode extensions for the same part are in the listing; targets =
micro:bit / ESP32 today.

| # | Entry | Title | Driver (source) | Bus | MakeCode | Targets |
|---|---|---|---|---|---|---|
| 1 | SSD1306 OLED (`ssd1306`) | Small OLED display (128x64 or 128x32) | micropython-lib `ssd1306` (164 lines) | i2c/spi | 11 | yes / yes |
| 2 | DHT11 / DHT22 (`dht`) | Temperature and humidity sensor | micropython-lib `dht` (47 lines) | gpio | 1 | yes / yes |
| 3 | HC-SR04 (`hcsr04`) | Ultrasonic distance sensor | Adafruit `adafruit_hcsr04` (180 lines) | gpio | 5 | yes / yes |
| 4 | IR receiver and remote (`ir-receiver`) | Infrared remote-control receiver | Adafruit `adafruit_irremote` (438 lines) | gpio | 17 | yes / maybe |
| 5 | BH1750 (`bh1750`) | Ambient light sensor | Adafruit `adafruit_bh1750` (243 lines, needs adafruit_register) | i2c | 2 | yes / yes |
| 6 | DS1307 (`ds1307`) | Real-time clock | Adafruit `adafruit_ds1307` (131 lines, needs adafruit_register) | i2c | 2 | yes / yes |
| 7 | DS3231 (`ds3231`) | Real-time clock | Adafruit `adafruit_ds3231` (181 lines, needs adafruit_register) | i2c | 2 | yes / yes |
| 8 | PCA9685 (`pca9685`) | 16-channel PWM and servo driver | Adafruit `adafruit_pca9685` (with `adafruit_motor`, `adafruit_servokit`) | i2c | 2 | yes / maybe |
| 9 | HX711 (`hx711`) | Weight sensor | Adafruit `adafruit_hx711` (233 lines) | gpio | 1 | yes / maybe |
| 10 | CCS811 (`ccs811`) | Air quality sensor | Adafruit `adafruit_ccs811` (297 lines, needs adafruit_register) | i2c | 0 | maybe / maybe |
| 11 | HTU21D (`htu21d`) | Temperature and humidity sensor | Adafruit `adafruit_htu21d` (213 lines) | i2c | 0 | maybe / maybe |
| 12 | Matrix keypad (`matrix-keypad`) | Membrane or button keypad (3x4, 4x4) | Adafruit `adafruit_matrixkeypad` (95 lines) | gpio | 0 | maybe / maybe |
| 13 | MAX31855 (`max31855`) | Temperature sensor | Adafruit `adafruit_max31855` (201 lines) | spi | 0 | maybe / maybe |
| 14 | MLX90614 (`mlx90614`) | Temperature sensor | Adafruit `adafruit_mlx90614` (137 lines) | i2c | 0 | maybe / maybe |
| 15 | MPU-6050 (`mpu6050`) | Accelerometer and gyroscope (6-axis) | Adafruit `adafruit_mpu6050` (399 lines, needs adafruit_register) | i2c | 2 | yes / yes |
| 16 | PCF8574 (`pcf8574`) | GPIO expander | Adafruit `adafruit_pcf8574` (188 lines) | i2c | 0 | maybe / maybe |
| 17 | SGP30 (`sgp30`) | Air quality sensor | Adafruit `adafruit_sgp30` (232 lines) | i2c | 0 | maybe / maybe |
| 18 | VL53L0X (`vl53l0x`) | Distance sensor | Adafruit `adafruit_vl53l0x` (646 lines) | i2c | 2 | yes / yes |
| 19 | ADS1x15 (`ads1x15`) | Analog-to-digital converter | Adafruit `adafruit_ads1x15` (687 lines) | i2c | 1 | yes / yes |
| 20 | MAX7219 (`max7219`) | LED matrix and 7-segment display driver | Adafruit `adafruit_max7219` (645 lines, needs adafruit_framebuf) | spi | 1 | yes / maybe |
| 21 | ADXL34x (`adxl34x`) | Accelerometer | Adafruit `adafruit_adxl34x` (462 lines) | i2c | 0 | maybe / maybe |
| 22 | BME280 (`bme280`) | Temperature, humidity and air pressure sensor | Adafruit `adafruit_bme280` (853 lines) | i2c/spi | 2 | yes / yes |
| 23 | DRV8833 (`drv8833`) | Dual DC motor driver | Adafruit `adafruit_motor` (545 lines) | pwm | 0 | maybe / maybe |
| 24 | INA219 (`ina219`) | Current and power monitor | Adafruit `adafruit_ina219` (737 lines, needs adafruit_register) | i2c | 0 | maybe / maybe |
| 25 | L298N (`l298n`) | Dual DC motor driver | Adafruit `adafruit_motor` (545 lines) | pwm | 0 | maybe / maybe |
| 26 | LIS3DH (`lis3dh`) | Accelerometer | Adafruit `adafruit_lis3dh` (500 lines) | i2c/spi | 0 | maybe / maybe |
| 27 | LTR390 (`ltr390`) | UV light sensor | Adafruit `adafruit_ltr390` (451 lines, needs adafruit_register) | i2c | 0 | maybe / maybe |
| 28 | SCD4x (`scd4x`) | Temperature, humidity, air quality and CO2 sensor | Adafruit `adafruit_scd4x` (611 lines) | i2c | 0 | maybe / maybe |
| 29 | SHT3x (`sht3x`) | Temperature and humidity sensor | Adafruit `adafruit_sht31d` (412 lines) | i2c | 0 | maybe / maybe |
| 30 | SI7021 (`si7021`) | Temperature and humidity sensor | Adafruit `adafruit_si7021` (417 lines) | i2c | 0 | maybe / maybe |
| 31 | TB6612FNG (`tb6612`) | Dual DC motor driver | Adafruit `adafruit_motor` (545 lines) | pwm | 0 | maybe / maybe |
| 32 | TCS34725 (`tcs34725`) | Colour sensor | Adafruit `adafruit_tcs34725` (404 lines) | i2c | 0 | maybe / maybe |
| 33 | TSL2591 (`tsl2591`) | Light sensor | Adafruit `adafruit_tsl2591` (455 lines) | i2c | 0 | maybe / maybe |
| 34 | VEML7700 (`veml7700`) | Light sensor | Adafruit `adafruit_veml7700` (394 lines, needs adafruit_register) | i2c | 0 | maybe / maybe |
| 35 | VL53L1X (`vl53l1x`) | Distance sensor | Adafruit `adafruit_vl53l1x` (377 lines) | i2c | 0 | maybe / maybe |
| 36 | HT16K33 (`ht16k33`) | LED matrix and 7-segment / 14-segment display driver | Adafruit `adafruit_ht16k33` (1438 lines) | i2c | 1 | maybe / maybe |
| 37 | seesaw (`seesaw`) | Helper chip with GPIO, ADC, PWM, NeoPixel and touch over I2C | Adafruit `adafruit_seesaw` (1440 lines, needs adafruit_pixelbuf) | i2c | 1 | maybe / maybe |
| 38 | APDS9960 (`apds9960`) | Light, colour, proximity and gesture sensor | Adafruit `adafruit_apds9960` (917 lines, needs adafruit_register) | i2c | 0 | maybe / maybe |
| 39 | GPS module (NMEA) (`gps`) | GPS receiver | Adafruit `adafruit_gps` (944 lines) | uart/i2c | 0 | maybe / maybe |
| 40 | MCP230xx (`mcp230xx`) | GPIO expander | Adafruit `adafruit_mcp230xx` (1471 lines) | i2c/spi | 0 | maybe / maybe |

Every Adafruit library above also needs `adafruit_bus_device`, except the GPIO ones (HC-SR04, IR, HX711, keypad,
the motor drivers). Rows 1 and 2 need no importer at all: micropython-lib's drivers run as they are, so they are
the cheapest first parts. Rows 23, 25 and 31 share one library: one part per board type, the same code.

Other micropython-lib drivers that run unchanged, less common in classrooms: HTS221, LPS22H, BMM150, HS3003,
LSM9DS1, MH-Z19 (CO2), SD card, BMI270, LSM6DSOX, LCD160CR, nRF24L01, WM8960, SX126x and SX127x LoRa radios.

Popular classroom parts the sources do not cover at all (no driver, no MakeCode extension in the survey) are
listed with no sources: as `unsupported` when they need a driver (next section), as `pins` when the pin blocks
drive them and no part is bundled yet.

## The pin-level parts (ready since 2026-12-19)

Fourteen parts no source covered and that need **no driver** were listed `unsupported` until 2026-12-19 and are
now bundled parts (`ready`, `pinLevel`): relay module, PIR motion sensor (HC-SR501), flame sensor, MQ gas sensor,
raindrop sensor, TTP223 touch, TCRT5000 line sensor, sound sensor (KY-037/038), photoresistor module, tilt switch,
water level sensor, LM35 / TMP36, the HC-05 / HC-06 Bluetooth serial module (on the UART blocks) and the KY-023
joystick. Their curated `boards` cap the part's answer where an electrical limit applies: `maybe` on the micro:bit
for the 5 V parts (relay, HC-SR501, MQ heater, LM35: it has no 5 V pin), `no` there for the HC-05 (no UART pins
in the editor), `maybe` on the ESP32 boards for the joystick (one analog pin on the C3 MiniTV's and the S3 BOX's
pads). Each `reason` says what to watch: 5 V supplies, outputs that rise to a 5 V supply (a divider in front of a
3.3 V pin), the LM35's 4 V minimum. The LED, LED module, button module, push button and potentiometer are marked
`pinLevel` too: 19 ready entries in all.

## What is unsupported, and why

34 entries.

- **No source at all (2)**, written from `entries` in the overrides with our own titles, keywords,
  descriptions and reasons: two chips that need a driver written for them, PAJ7620 (gesture; a long register
  set-up at power-on) and MAX30102 / MAX30100 (heart rate and SpO2; signal processing on top of the raw light
  values). `no` on both targets.

- **Needs CircuitPython's displayio (11)**: SH1106, SH1107, SSD1322, SSD1325, SSD1327, SSD1677, SPD1656,
  ST7735R, ACeP 7-colour e-paper, ILI9881 and LT8912B (MIPI DSI). A framebuf driver would replace each; SH1106
  and SSD1327 are the ones classrooms meet.
- **MakeCode extensions that bundle others and have no code of their own (10)**: the Forward Education kits
  (Climate Action, Coding for Good, Smart Hydroponics, Smart Solar, Smart Soldering, Vision AI, Voice AI, all
  blocks, fwd-edu) and OpenSciEd hardware modules. Importing the extensions they bundle works; the bundle itself
  has nothing to import.
- **Needs one microcontroller's own hardware (6)**: the OV2640, OV5640, OV5647 and OV7670 cameras, floppy
  drives, TM1814 LEDs (PIO or parallel capture).
- **Needs CircuitPython's pulse modules (2)**: DS2413 (through `onewireio`), DYMO scale (`pulseio`).
- **MakeCode extensions that import without blocks (2)**: `team-bp/pxt-bplab`, `veilkrand/pxt-robotcar`.
- **Linux only (1)**: RPLIDAR.

Many more Adafruit libraries are unsupported on their own but are not unsupported entries, because the same
chip has a better route (the displayio SSD1306 driver joins the `ssd1306` entry, whose micropython-lib driver
works).

## Titles, descriptions and licences

- Titles and keywords are our own words: written in `tools/parts-survey/overrides.json`, or generated from
  the category, kind and search words. Names are what is printed on the part or the product's name.
- Descriptions are short extracts from the sources. Each says where it came from (`descriptionFrom`): 261 from
  an Adafruit library's `pyproject.toml` (most with its module docstring appended), 226 from a MakeCode
  `pxt.json`, 30 from a MakeCode README, 14 from a micropython-lib manifest, 17 from our own `part.yaml`, 45
  written by us (16 of them for the fourteen pin-level parts and the two parts no source covers). The address
  is the raw file at the source's pinned tag or commit, so the editor can fetch the text there instead of
  storing it. Three Adafruit libraries are missing from the bundle's `VERSIONS.txt` (NeoTrellis, OV7670, TMP117): their addresses use `HEAD`.
- Each source records its licence: Adafruit libraries MIT (one per library), micropython-lib MIT, MakeCode
  extensions the licence of their `pxt.json` (`unstated` when there is none). No code is copied.

## Regenerating

From the repository root, with Node on the path (`export PATH=$HOME/.local/node/bin:$PATH`):

```sh
python3 -I tools/parts-survey/survey.py fetch   # once: the bundle, micropython-lib, READMEs, the import results
python3 -I tools/parts-survey/survey.py build --report ~/claude-work/scratch/spotpear/parts-survey/report.json
```

- `fetch` downloads into `~/.cache/spotpear/parts-survey/` (`--cache`): the Adafruit bundle release with `gh
  release download`, micropython-lib at the pinned commit, and the READMEs of the extensions without a
  description at their pinned commits. It runs the importer's regression
  (`openblocks/packages/spotpear-makecode-import/scripts/regression.mjs`, after `npm run build` in that package)
  when the results are missing. The MakeCode survey itself is `tools/makecode-survey/fetch.sh`'s work folder
  (`--survey`, default `~/.cache/spotpear/ext-survey`).
- `build` writes `listing.json`; the same inputs give the same bytes. `--report` also writes what was read and
  left out (software extensions, forks, tier counts).
- `--coverage-microbit FILE --coverage-esp32 FILE` refresh `tools/parts-survey/cpp-coverage.json` from the C++
  coverage tool's output (the spotpear-makecode-coverage skill) before building.
- Hand corrections go in `tools/parts-survey/overrides.json`: names, chips, categories, curated classroom
  entries, which MakeCode extensions are products and which chip an extension joins. Never edit `listing.json`.
- The pins (bundle release, micropython-lib commit, survey date) and the `generated` date are at the top of
  `survey.py`; change them together.
- Tests: `~/.cache/spotpear/venv/bin/pytest -q tools/parts-survey/tests`, and `npm test` in
  `openblocks/packages/spotpear-boards` (the listing against its schema and validator).
