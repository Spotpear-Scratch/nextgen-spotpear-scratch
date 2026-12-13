# SpotPear Scratch — Analysis and Implementation Plan (v2.2)

Date: 2026-09-07
Revision notes: v2.2 records what `NewVersion/` actually did (section 10): the editor went straight
to route B (a `scratch-editor` fork with the device layer, decision 5 amended), the GATT profile is
frozen in `NewVersion/ble-bridge/docs/`, and the bridge, host tools and polyfill are being built
against it. v2 reworks the bridge around a **UART-wired** design (the bridge stands in for the
USB-UART chip and appears to the browser as a Web Serial port routed over BLE), adds the effort
analysis for refreshing `git@github.com:Spotpear-Scratch/development-top.git` and its sub-repos plus
`git@github.com:Spotpear-Scratch/board_firmware.git`, and folds in what was found in an earlier, private
BLE bridge repository (a README and a LICENSE, no code).

All repository references below are SSH (`git@github.com:...`), matching the umbrella Makefile.

---

## 1. Executive summary

* **Product today**: a Spotpear fork of OpenBlock (Scratch 3 for hardware) on
  `https://spotpear-scratch.github.io/`, one board (ESP32-C3 1.44" MiniTV), MicroPython + LVGL
  firmware, programmed over Web Serial from desktop Chrome or over WebUSB on Android.
* **The Spotpear delta is small and portable**: 20 + 18 + 19 + 4 commits ahead of upstream OpenBlock,
  about 4,300 lines of non-translation code across 37 files. The refresh problem is not the fork; it
  is that upstream OpenBlock (dormant since June 2025) is itself on webpack 4, React 16, jest 21 and
  a 2018 Closure Compiler, so "freshen the libraries" means modernizing OpenBlock, not rebasing.
* **The BLE polyfill does not exist yet**: the five `serial.ts` copies are upstream files or a stub.
  The BLE bridge exists as three unmerged experiments; the one that moves bytes (`UART2BLE_Bridge`)
  is a USB-host design. Reworked here as a UART-wired "USB-UART dongle over BLE", which is simpler
  firmware, needs no USB host stack, and matches the MiniTV's exposed header (RX, TX, GND).
* **Flashing without EN/BOOT wires is solvable in software**: the MiniTV header has no EN or BOOT
  pad, but the ESP32 MicroPython port provides `machine_bootloader_rtc()` (force-download-boot flag
  plus restart) behind a one-line board hook, and esptool-js supports `no_reset` mode. Bricked boards
  fall back to the physical BOOT+RESET buttons.
* **Both Spotpear boards have their own BLE radio**, so after one wired flash the same GATT serial
  profile can run on the board itself ("BLE-UART direct mode") and Scratch can push generated Python
  with no bridge in the loop. The bridge stays as the universal and recovery path.
* **Effort, one experienced developer**: bridge firmware 2 to 3 weeks; BLE polyfill 1.5 to 2 weeks;
  transport rewrite 2 to 3 weeks; in-place web refresh 3 to 4 weeks; board manifest 2 to 3 weeks; new
  board firmware 3 to 4 weeks; feature blocks plus asset store plus file manager 5 to 6 weeks.
  Roughly 20 to 26 developer-weeks in total, of which firmware and web tracks can run in parallel.

---

## 2. What exists today

### 2.1 Live site and repositories

* `https://spotpear-scratch.github.io/` — OpenBlock GUI build deployed 2025-09-30 from
  `openblock-gui@spotpear` with `gh-pages` into `git@github.com:Spotpear-Scratch/spotpear-scratch.github.io.git`
  (branch `gh-pages`; `main` is README, LICENSE and the wiki). 28 MB `lib.min.js` with the firmware
  inlined as base64. Manual deploy from a dev box; the inherited GitHub Action never fires on the
  `spotpear` branches.

| Repo (`git@github.com:Spotpear-Scratch/…`) | Branch | Ahead of upstream | Non-JSON files changed | Lines added |
|---|---|---|---|---|
| openblock-gui | spotpear | 20 commits, 0 behind | 12 | ~880 (of which 630 are two SVGs) |
| openblock-vm | webserial | 18 commits, 0 behind | 9 | ~2,500 (`scratch-link-websocket.js` 924, `devices/spotpear/spotpear.js` 866, dead `scratch3_spotpear` 655) |
| openblock-blocks | spotpear | 19 commits, 0 behind | 16 | ~870 (`generators/python/spotpear.js` 252, `event.js` 139, hat blocks, 16x16 matrix) |
| openblock-l10n | spotpear | 4 commits | 0 | translation JSON only |
| board_firmware | main | n/a (own repo) | 15 files | overlay for `SPOTPEARC3`, Makefile, frozen modules |
| development-top | main | n/a | Makefile + submodules | |

"0 behind" because upstream `openblockcc` stopped in June 2025; the forks already sit on its last
commits.

### 2.2 How much of OpenBlock is "device layer" (what any GUI migration must carry)

Measured against the archived `scratchfoundation/scratch-gui` and `scratch-vm`:

* openblock-gui adds 24 files / 3,600 lines (`code-editor`, `hardware`, `hardware-header`,
  `hardware-console`, `upload-progress`, `device-library`, `lib/device.js`, device manifest, four
  reducers) and modifies 123 shared files with about 6,500 diff lines (menu bar, GUI container,
  toolbox generation, alerts, program-mode switch).
* openblock-vm adds 31 files / 21,000 lines: 16 device directories (Arduino family, micro:bit,
  spotpear, `common`), the Firmata library, `io/serialport.js`, program-mode types.

The Spotpear fork uses one device directory and none of the Arduino/Firmata code, so the part that
must survive a migration is roughly: the 3,600-line GUI device layer, the `common` peripheral base,
the spotpear device, the Python generator and the transport. Around 8,000 lines.

### 2.3 Local working tree verdicts

| Path | What it is | Verdict |
|---|---|---|
| `BLE-Bridge/UART2BLE_Bridge` | ESP-IDF 5.5.1, NimBLE NUS ↔ `usb_host_cdc_acm`, works both ways, no DTR/RTS, no chunking | Seed for the NimBLE GATT server and task structure |
| `BLE-Bridge/bleRoids` | Bluedroid, `ble_uart_service.c` with the 0xFFF0..0xFFF9 virtual-RS232 profile; UART calls are stubs; 8-byte buffers; advertises 0xFF00 | Take the characteristic table and the header-comment survey; drop Bluedroid, HRM, AutoIO |
| `BLE-Bridge/tusbhost` | esp-usb VCP host example with line coding and DTR/RTS | Only needed if the USB-host add-on mode is built later |
| `BLE-Bridge/BLE-Scanner`, `devHTTPSD` | Web Bluetooth explorer, HTTPS static server | Keep as dev tools in the bridge repo |
| `BLE-Bridge/*test*`, `*.backup*`, `bluetoothtest3` | Unmodified IDF examples, snapshots, BT Classic SPP | Delete |
| `Web-Polyfill-Serial/openblock-*` | Dirty checkouts (`package.json`, `menu-bar.jsx`, `gui.jsx`, `alerts.js`, `webpack.config.js`) | Diff against the clean clone, commit or drop. **Keep `openblock-vm`**: `NewVersion/openblocks/tools/legacy-python-generator` reads it for the golden fixtures |
| `Web-Polyfill-Serial/gui.new`, `vm.new`, `YYY/` | Stale staging copies and an older umbrella checkout | Delete after diffing |
| `Web-Polyfill-Serial/upLGVL` | esp-idf v5.2.2 + lv_micropython (MP 1.24.1, LVGL 9.3.0) build tree | Keep as build cache or rebuild from `board_firmware` |
| `esptest/*` | esptool-js 0.5.7 clone with the example forced onto the stub polyfill | Delete; use esptool-js from npm |
| `Freenove_ESP32_S3_WROOM_Board_Lite-main` | Bridge host docs | Keep the pinout PNG |

### 2.4 Key technical findings

1. No `serial.ts` copy contains BLE code; three are byte-identical upstream `web-serial-polyfill@1.0.15`,
   one is a stub whose `requestPort()` returns null. Upstream polyfill was archived January 2025.
2. `openblock-vm/src/util/scratch-link-websocket.js` decodes serial as text, fakes JSON-RPC replies
   on 100/500 ms timers, uploads one line per round trip through the friendly REPL, calls
   `navigator.serial.requestPort()` directly for flashing (breaking Android), inlines ~5.5 MB of
   firmware via `url-loader`, and ships `debugger;` and `alert()` calls. The `.firmware` blobs are
   not in git; the VM cannot build without an ESP-IDF toolchain.
3. Adding a board touches 11 files in 3 repos; Pins/Sensor/Wireless generators still emit micro:bit
   APIs (`pin0.write_digital`, `button_a`, `radio`) that `spotpear.py` does not implement. No tests.
4. The C3 firmware is in fair shape: lv_micropython master (MicroPython 1.24.1, LVGL 9.3.0, ESP-IDF
   v5.2.2, unpinned), 4 MB factory app + 12 MB FAT, frozen `spotpear.py` API, `_boot.py` recovery
   (both keys held at boot deletes `main.py`), `sdkconfig.ble` compiled in, I2S off.
5. MicroPython's ESP32 port initialises both the USB-Serial/JTAG console and the UART0 REPL
   (`usb_serial_jtag_init()` then `uart_stdout_init()` in `main.c`), so the stock image already
   answers a REPL on GPIO 20/21 at 115200. The ROM bootloader also downloads over UART0.
6. `machine.bootloader()` is available on ESP32 boards that define
   `MICROPY_BOARD_ENTER_BOOTLOADER`; the port ships `machine_bootloader_rtc()` which sets the RTC
   force-download-boot flag and restarts (used by the Arduino Nano ESP32 board). esptool-js
   `ESPLoader.main("no_reset")` then syncs without touching DTR/RTS.
7. Safari has no Web Bluetooth/Serial/USB; iPhone and iPad use Bluefy or WebBLE. Plan for
   5 to 15 KB/s on iOS and 15 to 40 KB/s on Android/desktop over BLE.

### 2.5 Hardware facts

**Spotpear ESP32-C3 1.44" MiniTV (current target)**
ESP32-C3, 16 MB flash, no PSRAM, native USB-Serial/JTAG (no CH340), PL4054 LiPo charger.
ST7735 128x128: SCK 3, MOSI 4, CS 2, DC 0, RST 5. LED GPIO 11 (tied to flash VCC, off in deep
sleep). Buttons: BOOT GPIO 9, Key1 GPIO 8, Key2 GPIO 10, RESET to EN (no external pull-ups).
**6-pin header: GPIO1, GPIO6, GPIO7, GPIO20 (U0RXD), GPIO21 (U0TXD), GND.** Back pads: 3V3 and
USB charge voltage. **EN and GPIO9 are not on the header.** Note: `spotpear.py`'s `set_pin()` maps
logical pins 3 and 4 to GPIO 21 and 20, which collide with the bridge UART; those must be reserved
when a UART link is in use.

**Spotpear ESP32-S3-N16R8 1.28" round touch box (new target)** — from
`xiaozhi-esp32/main/boards/spotpear/sp-esp32-s3-1.28-box`:

| Function | Part | Pins |
|---|---|---|
| MCU | ESP32-S3 N16R8 | 16 MB flash, 8 MB octal PSRAM, native USB OTG 19/20 |
| LCD | GC9A01 240x240, SPI 40 MHz | SCLK 4, MOSI 2, CS 5, DC 47, RST 38, BL 42 (inverted PWM); `invert_color(true)`, `mirror(true,false)` |
| Touch | CST816D, I2C bus 1 | SDA 11, SCL 7, RST 6, INT 12 |
| Audio | ES8311 codec, I2C bus 0 addr 0x18 | SDA 15, SCL 14; I2S MCLK 16, BCLK 9, WS 45, DOUT 10, DIN 8; PA enable 46 |
| Battery | ADC + charge status | VBAT ADC GPIO 1, charging GPIO 41, power-save via RTC GPIO 3 |
| Misc | | BOOT GPIO 0, LED GPIO 48, SD slot per wiki (verify pins on schematic), no camera, no IMU |

Whether the box PCB exposes UART0 (GPIO 43/44) pads is **unknown** (no schematic online; the wiki
lists only USB and SD). Assume not: the box gets its first flash over USB and is then served by
direct BLE mode; the bridge's optional USB-host mode covers it later if needed.

**Freenove ESP32-S3 WROOM Lite (bridge host)**
ESP32-S3 N8R8. Left USB-C = CH343 on UART0 (43/44); right USB-C = native OTG (19/20). WS2812 GPIO 48,
LED GPIO 2, BOOT GPIO 0. Free UART1 pins on the header (17/18 default). DIP switch isolates
RX/TX/IO2/IO48. No VBUS switch on the OTG port.

---

## 3. The bridge, reconsidered: a USB-UART dongle whose host side is BLE

### 3.1 Concept

The bridge replaces the USB-to-UART chip. On one side it speaks a hardware UART to the target
(RX, TX, GND, optional EN and BOOT lines, optional 5 V feed). On the other side it exposes a GATT
"serial port" service. In the browser, a `SerialPort` polyfill maps Web Serial calls onto that
service, so OpenBlock, esptool-js and the REPL session see a normal serial port. Nothing above the
polyfill knows the byte path is BLE.

```
 Browser ── Web Serial API ──► @spotpear/web-serial-ble (polyfill)
                                       │ GATT (notify / write-without-response / control chars)
                              ┌────────▼────────────────────────────┐
                              │ Bridge: ESP32-S3, NimBLE peripheral │
                              │  UART1 ⇄ ring buffers ⇄ GATT        │
                              │  GPIO: EN (RTS), BOOT (DTR), 5V EN  │
                              │  optional: USB CDC device to a PC   │
                              └────────┬────────────────────────────┘
                                       │ 3.3 V UART0 + GND (+ EN/BOOT where available)
                              ┌────────▼────────────────────────────┐
                              │ Target: MiniTV C3 / any ESP32 board │
                              │  ROM bootloader (flash) or          │
                              │  MicroPython REPL (uploads)         │
                              └─────────────────────────────────────┘
```

Why UART rather than USB host:

* The firmware drops the `usb_host` stack, VCP drivers, enumeration and VBUS problems; the data path
  is `uart_read_bytes` / `uart_write_bytes` with a ring buffer each way.
* It works with every ESP32 board that has TX/RX pads, including boards with no native USB.
* The bridge can also power or charge the target from its own 5 V rail, giving a single-cable kit.
* The same firmware can enumerate as a USB CDC device when plugged into a PC (`esp_tinyusb`), so the
  dongle doubles as a conventional USB-UART adapter with the same reset lines.

What is lost versus USB host: boards that only expose USB (a boxed product with no pads) cannot be
reached. That is the case to keep a USB-host add-on mode in the design, gated behind a Kconfig
option and built only if the S3 box turns out to have no UART pads.

### 3.2 Reset and bootloader entry without EN/BOOT wires

| Situation | Method | Notes |
|---|---|---|
| Target exposes EN and BOOT (devkits, Freenove, custom cable to a MiniTV test point) | Bridge drives RTS→EN and DTR→BOOT GPIOs exactly like a CP210x; esptool-js "classic" sequence | Fully automatic |
| MiniTV via header (RX/TX/GND only), MicroPython running | Session sends Ctrl-C, `import machine; machine.bootloader()`; board restarts in ROM download mode; esptool-js `main("no_reset")` | Requires `MICROPY_BOARD_ENTER_BOOTLOADER` → `machine_bootloader_rtc()` in the board port (one line). Add to the C3 image at the next firmware release; old images fall back to the row below |
| MiniTV, firmware not responding | Browser shows "hold BOOT, tap RESET, then Continue"; bridge waits for the ROM's sync | Both buttons are on the board |
| After flashing | esptool-js hard reset needs EN; without it send the ROM `run_user_code` / soft reset, or ask the user to tap RESET | Handled in the flasher by capability flag |
| Soft reset / interrupt during REPL use | Ctrl-C / Ctrl-D over the UART | Works on both boards already |

The polyfill reports whether control lines are wired (INFO characteristic feature bits), and the
flasher chooses the strategy from that plus the board manifest.

### 3.3 GATT profile v1 (from bleRoids, corrected)

**Frozen 2026-09-07** in `NewVersion/ble-bridge/docs/ble-serial-profile-v1.md` + `profile.json`;
the table below is the summary, the spec wins on detail (INFO layout, credit rules, NodeMCU
EN/BOOT mapping, reset sequences, NUS mode). 128-bit vendor base UUID with the bleRoids 16-bit slots
embedded (`0000FFF0-5350-4541-5242-4C4553455249`), so the C code keeps its constants. Do not
advertise raw 16-bit 0xFFFx.

| Slot | Name | Props | Payload |
|---|---|---|---|
| FFF1 | LINE_STATUS | read, notify | bit0 RI, bit1 CTS, bit2 DSR, bit3 DCD, bit7 target-link-up |
| FFF2 | CTRL_LINES | read, write | bit0 DTR, bit1 RTS, bit2 BREAK, bit3 POWER (NodeMCU mapping: EN low iff RTS && !DTR, BOOT low iff DTR && !RTS) |
| FFF3 | STATUS | read, notify | bit0 ERROR, bit1 DATA_READY, bit2 TX_DONE, bit4 RX_OVERFLOW, bit5 TX_OVERFLOW, bit6 UART_ERROR (sticky, clear on read) |
| FFF4 | LINE_CODING | read, write | baud u32 LE, stop u8, parity u8, data bits u8 |
| FFF8 | TXD | write-no-response | up to MTU-3 bytes, host → UART |
| FFF9 | RXD | notify | up to MTU-3 bytes, UART → host |
| FFFA | INFO | read | 16 bytes: protocol version, mode (bridge / direct), max payload = min(MTU−3, 512), features (EN, BOOT, 5V, break, credits, line coding, hw flow, NUS, bootloader cmd, USB CDC), buffer sizes, firmware version, board id |
| FFFB | CREDITS | write-no-response, notify | byte-count credits, additive, both directions; a host that never subscribes runs unthrottled with overflow flags |

Rules: MTU 247 or higher, connection interval 7.5 to 15 ms, 2M PHY when available, coalesce UART
bytes for up to 5 ms before notifying, credits protect the 16 KB PSRAM ring buffers, never block
the UART task on BLE. The polyfill also drives plain Nordic UART Service (6E400001/2/3) for the
stock MicroPython `ble_uart_repl` and third-party bridges, in a no-control-lines mode.

### 3.4 Bridge hardware

* Development on the Freenove ESP32-S3 WROOM Lite: UART1 on GPIO 17 (TX) / 18 (RX), EN drive on
  GPIO 21, BOOT drive on GPIO 47 (open-drain outputs, target-side pull-ups), 5 V feed switched by a
  P-MOSFET from GPIO 45 to the MiniTV charge pad, status on the WS2812 (GPIO 48).
* Cable for the MiniTV: 6-pin 1.27 mm to the header (GPIO20 RX, GPIO21 TX, GND) plus a 2-wire lead to
  the 5 V charge pad on the back.
* Kit hardware later: a small ESP32-S3-MINI board with a JST-SH UART connector, 5 V switch, and the
  USB-C for PC use. No USB host circuitry required.

### 3.5 Direct mode on the targets

`ble_serial.py` (frozen) implements the same profile with `bluetooth.BLE()`, `config(mtu=247)`,
`gatts_set_buffer` ≥ 512, `os.dupterm()` of the stream. CTRL_LINES writes map to `machine.soft_reset()`
and `machine.bootloader()`; INFO reports `mode=direct`. Firmware updates in direct mode use
MicroPython's OTA partition API, not the ROM. On the S3 box this is the default everyday path. On the
C3 it is a stretch goal pending a heap measurement with NimBLE and LVGL loaded.

### 3.6 Reaching the boards from Apple devices (Safari has no Web Serial, WebUSB or Web Bluetooth)

WebKit lists all three hardware APIs as "opposed", so every iPhone/iPad route is a workaround:

| Route | How | Cost | Verdict |
|---|---|---|---|
| Third-party BLE browsers | Bluefy / WebBLE wrap WKWebView with CoreBluetooth and inject `navigator.bluetooth`; the iOSWebBLE Safari extension does the same inside Safari | None beyond the BLE polyfill | **v1 path** |
| Wi-Fi + WebSocket | Bridge or board runs a WebSocket-to-UART service; MicroPython WebREPL already exists for direct mode. Safari blocks `ws://` from an https page with no override, so either serve the editor from the bridge over http (`spotpear.local`, captive portal) or relay through a `wss://` cloud endpoint with a pairing code | Second transport in device-link, http hosting of a slimmed bundle, optional relay server | **Add as second transport**; stock Safari, no installs |
| Native wrapper app | WKWebView app with a CoreBluetooth-backed `navigator.serial` polyfill (what Bluefy does, under our name); can also use Local Network for Wi-Fi bridges | Apple developer account, a few weeks of Swift, App Review | Polished route once the polyfill is stable |
| DriverKit USB on iPad | USBDriverKit driver inside an app on M-series iPads; `USBSerialDriverKit` is not available on iPadOS, so a raw CDC driver plus entitlements | High, M-series iPads only | Not pursued |
| WebRTC data channel | `esp-webrtc-solution` on the ESP32 + Safari WebRTC | Needs signaling anyway | Footnote only |

EU alternative browser engines (iOS 17.4+) have not shipped in practice; do not plan on Blink for iOS.
Consequences for the workstreams: WS2 gains a `ws`-to-UART mode (bridge as AP/STA with mDNS and an
http file server for the editor), WS4 gains a WebSocket transport with WebREPL for direct mode, and a
wrapper app is budgeted after M2.

---

## 4. What it will take

### 4.1 Refreshing development-top and the sub-repos

Two routes were sized. Both keep the ~8,000 lines of Spotpear and OpenBlock device-layer code.

**Route A — modernize OpenBlock in place (recommended first)**

| Repo | Work | Effort | Risk |
|---|---|---|---|
| development-top | `.nvmrc` Node 22, remove `--openssl-legacy-provider` from every target, make `clone`/`setup-dev-link` idempotent, CI workflow that builds gui+vm and deploys to the test site on PR, production on tag | 2 days | Low |
| openblock-l10n | Bump to webpack 5 / babel 7 latest, drop `download` and `mkdirp`, keep the JSON | 1 day | Low |
| openblock-blocks | Leave the Closure build alone; publish `*_compressed.js` as a GitHub release artifact consumed by gui/vm; port `generators/python/*` to plain ES modules so they can later run on modern Blockly; fix the paren/colour regex hacks; fix Pins/Sensor/Wireless generators to match `spotpear.py` | 3 to 4 days | Medium (Closure needs Java + python on every dev box; freezing it as an artifact removes that from the daily loop) |
| openblock-vm | webpack 4 → 5, babel, `core-js` 3, `browserslist` = browsers with Web Serial or Web Bluetooth; delete `scratch3_spotpear` and the Firmata/Arduino devices from the build; esptool-js `^0.6.1`; replace `url-loader` firmware inlining with runtime fetch; add jest/tap tests for the device and transport | 1 week (plus the transport rewrite in WS4) | Medium (worker-loader and the `scratch-render` prerelease need webpack 5 equivalents) |
| openblock-gui | webpack 4 → 5, dev-server 5, babel, `core-js` 3, Monaco 0.20 → current with the webpack 5 plugin, `.pem` reading behind `HTTPS=1`, remove the 60 dead board icon imports and `xdeviceData`, remove `alert()` paths, fix `userAgentData` crash on Firefox/Safari with an unsupported-browser panel, keep React 16 | 1.5 to 2 weeks | Medium (123 modified shared files, but the changes are mechanical; React 18 is deliberately out of scope because react-redux 5, react-intl 2, enzyme and the 2021 scratch-render/paint prereleases block it) |
| board_firmware | Pin lv_micropython and the binding to SHAs; add `MICROPY_BOARD_ENTER_BOOTLOADER`; enable I2S; derive the version from the git tag via a generated header instead of `sed` on a tracked file; publish `bootloader.bin`, `partition-table.bin`, `micropython.bin` as release assets; CI build in the ESP-IDF v5.2.2 container | 3 to 4 days | Low |

Route A total: **3 to 4 weeks** for the web side plus 1 week firmware/CI. Outcome: same UI, builds on
current Node, testable, CI-deployed, firmware fetched at runtime, dead code gone.

**Route B — new editor base (spike, then decide)**

Scratch's current stack is the `scratch-editor` monorepo (`@scratch/scratch-gui` 15.1, React 18,
webpack 5) with `scratch-blocks` 2.x on Blockly 13 as a library. scratch-blocks 2 removed code
generators, but the blocks are Blockly blocks, so a `Blockly.Generator('Python')` written against the
same opcodes (ported from `openblock-blocks/generators/python/*`) satisfies goal 3.1 and is the
"something better" the goals file asks about. The cost is rebuilding OpenBlock's device layer
(3,600 lines of GUI, 6,500 diff lines in shared GUI files, the `common` peripheral base and device
definitions in the VM) as a plugin on the new GUI. Estimate **6 to 8 weeks** after a 2-week spike, on
top of Route A's transport and manifest packages, which carry over unchanged. Recommendation: do
Route A now, run the spike after the board manifest lands, and decide with data.

**Route B detail — scratch-blocks 2 and Python generation.** Verified against scratch-blocks 2.1.19
(develop, 2026-09-05): it depends on `blockly` ^12.4 and its `index.ts` does `export * from
'blockly/core'`, so `ScratchBlocks.CodeGenerator` is available from the same import; blocks are plain
`Blockly.Blocks[type]` built with `jsonInit`; scratch-gui 15 registers extension/device blocks at
runtime from the VM's `getInfo()` JSON exactly as OpenBlock does; the workspace is injected in the
GUI's blocks container, the same place OpenBlock calls `workspaceToCode`. The "no generators" note in
the README means Scratch does not ship any, not that they are blocked. Port OpenBlock's
`generators/python.js` + `generators/python/*.js` (~2,500 lines) to a `CodeGenerator` subclass:
`Blockly.Python['x'] = fn(block)` becomes `gen.forBlock['x'] = fn(block, gen)`, `ORDER_*` becomes the
`Order` enum, `init`/`finish`/`scrub_` carry over. Rework needed for procedures (new
`procedures.ts` mutation API) and variable naming (`ScratchVariables`); `field_matrix` exists in 2.x.
Write it as a standalone package with headless (Node + jsdom) tests so it also runs on the old fork.
About 1 to 1.5 weeks; the remaining Route B cost is the GUI device layer, not generation.

### 4.2 Writing the bridge

| Piece | Work | Effort |
|---|---|---|
| Protocol spec | `docs/ble-serial-profile-v1.md` + JSON for UUIDs/features; bleak mock central — **done**: `NewVersion/ble-bridge/docs`, `tools/gen_profile.py` emits the C header and the TS constants; `tools/spotpear_ble_serial` is the central, the in-process bridge model and the `bless` mock peripheral | 3 to 4 days |
| Firmware | ESP-IDF 5.5, NimBLE GATT server from `UART2BLE_Bridge` structure with the bleRoids table; UART1 driver with 16 KB ring buffers (internal RAM; PSRAM optional); EN/BOOT/5V GPIO drivers; line coding → `uart_set_baudrate` etc.; break; credits; MTU/PHY/interval negotiation; WS2812 status; Kconfig for pin map; optional `esp_tinyusb` CDC device mode; optional USB-host mode stub — `NewVersion/ble-bridge/firmware`, build-verified, not yet run on a board | 2 to 3 weeks |
| Polyfill | `@spotpear/web-serial-ble`: `Serial`/`SerialPort` surface identical to `web-serial-polyfill`; streams with backpressure; fragmentation at MTU-3; `setSignals`/`getSignals`; NUS fallback; reconnect across target resets; mock-GATT unit tests; Playwright test against real hardware — `NewVersion/web-serial-ble`, mock-verified, wired into the VM's `web-serial-link-socket.js` behind a capability check | 1.5 to 2 weeks |
| Integration | esptool-js `Transport` over the polyfill, reset strategy chosen from INFO features, `machine.bootloader()` path, manual-recovery UX, throughput measurements on Android, desktop, Bluefy | 1 week |

Bridge total: **5 to 7 weeks**, firmware and polyfill can proceed in parallel against the mock.

### 4.3 Rewriting the transport (`@spotpear/device-link`)

Replace `scratch-link-websocket.js` + `io/serialport.js` with a tested package that keeps the
JSON-RPC vocabulary the VM devices already speak. Byte-oriented session with a request/response
correlator and timeouts; transport picker by capability (native serial → BLE → WebUSB polyfill);
uploads via raw REPL + raw-paste mode (flow-controlled, whole-file, error parsing) instead of one
line per round trip; probe via `spotpear_board.info()` JSON with `os.uname()` fallback; flasher on
esptool-js 0.6 with manifest-driven offsets and runtime-fetched images; hook in via the existing but
unused `Runtime.configureScratchLinkSocketFactory`. **2 to 3 weeks.** This is also where the file
operations for WS9 live (`mpremote`-style list/stat/read/write/remove/statvfs over raw REPL).

### 4.4 Board firmware for the S3 box (`board_firmware`)

New board `SPOTPEARS3BOX128` on the same lv_micropython tree: `sdkconfig.spiram_oct`, `.ble`,
`.usb`, 16 MB, I2S on, OTA partitions (2 x 3 MB) + `assets` LittleFS + `vfs` LittleFS; frozen
drivers `gc9a01.py` (modelled on the patched `st77xx.py`), `cst816.py` touch + gestures,
`es8311.py` codec + `machine.I2S` playback/record, `battery.py`, `backlight.py`, `led.py`,
`button.py`, `power.py`; `spotpear_box.py` block API and `spotpear_board.py` info; `ble_serial.py`
direct mode; `ota.py` for BLE firmware updates; `_boot.py` recovery. **3 to 4 weeks.** Fallback if
the Python GC9A01 path is too slow: lvgl_micropython's C driver (a different fork of the binding;
pushed June 2026).

### 4.5 Feature enhancements

| Feature | Work | Effort |
|---|---|---|
| Board manifest (goals 4, 4.1, 4.2) | `manifest.json` schema, `blocks.json` + Python templates, generic VM device and generic generator, generic `event_whenboardbegin` hat, build-time glob of `boards/*`, "Add board from URL" with schema validation and IndexedDB cache, migrate the C3 as proof | 2 to 3 weeks |
| New blocks for the box (display extras, animation, touch, sound, microphone, power, board/BLE) | Data files plus the Python behind them; shared `common` block set for both boards | 2 weeks (after manifest + firmware) |
| Flash asset store (goal 5) | `assets` partition with `index.json`; browser-side conversion of costumes to RGB565 LVGL blobs / GIF and sounds to WAV; upload through device-link; asset menus in blocks | 1.5 to 2 weeks |
| File manager (goal 6) | Modal over device-link file ops: tree, upload/download/delete/rename/mkdir, free space, factory reset, view running `main.py` | 1 week |
| Stage mirroring ("video") | Browser sends JPEG frames at low fps; LVGL TJpgDec on the box | 3 to 4 days, optional |

### 4.6 Roll-up

| Track | Weeks | Depends on |
|---|---|---|
| Cleanup and repo consolidation | 0.5 | — |
| Route A web refresh | 3 to 4 | — |
| Protocol spec | 0.75 | — |
| Bridge firmware | 2 to 3 | spec |
| BLE polyfill | 1.5 to 2 | spec |
| device-link transport | 2 to 3 | polyfill (for the BLE backend), refresh (webpack 5) |
| Board manifest | 2 to 3 | device-link |
| S3 box firmware | 3 to 4 | — (parallel) |
| Box blocks | 2 | manifest, box firmware |
| Asset store + file manager | 2.5 to 3 | device-link, box firmware |
| Route B spike | 2 | manifest |
| **Total** | **20 to 26 developer-weeks** | two people (web, firmware) bring calendar time to ~14 weeks |

---

## 5. Workstreams and sequencing

```
WS0 cleanup ─┐
WS1 spec ────┼─► WS2 bridge FW ─────┐
             └─► WS3 BLE polyfill ──┼─► M2 flash + REPL over BLE from Android and iPad via the bridge
WS6 route A refresh ─► WS4 device-link ┘
                                   WS5 manifest ──► M3 C3 on manifest; second board from a folder or URL
WS7 box firmware ────────────────────────────────► M4 box runs MicroPython; direct BLE upload; BLE OTA
WS8 blocks + WS9 assets/file manager ────────────► M5 audio/touch/animation blocks, asset store, file manager
WS6 route B spike (after M3) ────────────────────► editor migration decision
```

| WS | Content | Acceptance |
|---|---|---|
| WS0 | Commit or drop dirty checkouts, delete `Web-Polyfill-Serial` and `esptest`, seed the bridge repository from `UART2BLE_Bridge` + `bleRoids/ble_uart_service.c` + dev tools, pin firmware deps | Clean Fedora box reproduces site and firmware with `make` |
| WS1 | Profile v1 doc + JSON + bleak mock | Mock passes the esptool reset sequences and a 1 MB loop |
| WS2 | Bridge firmware (section 3) | MiniTV flashed and REPL opened from Android Chrome and from Bluefy on an iPad in one session |
| WS3 | `@spotpear/web-serial-ble` | esptool-js `Transport` syncs through it against mock and hardware; unit tests |
| WS4 | `@spotpear/device-link` | Upload of a 30 KB `main.py` in under 10 s over BLE; flashing from Android via WebUSB works again; Firefox/Safari get a clear message |
| WS5 | Board manifest and data-driven boards | C3 defined entirely by `boards/spotpear-c3-minitv-144/`; a manifest loaded from a URL shows up with its blocks |
| WS6 | Route A refresh; route B spike | Builds on Node 22 without legacy flags; CI green; spike report with go/no-go |
| WS7 | S3 box firmware | Display, touch, sound, mic, battery demos from the REPL; direct BLE upload; OTA over BLE |
| WS8 | Box blocks | Each block has a generator test and a hardware demo project |
| WS9 | Asset store and file manager | Costume and sound from a Scratch project play on the box; file manager round-trips files |
| WS10 | CI, release, hardware-in-the-loop checklist | Release workflow publishes firmware assets and bumps manifests |

---

## 6. Decisions (recommendations in bold)

1. Bridge link to the target: **UART-wired** (this revision) with optional EN/BOOT/5V lines; USB-host
   mode kept as a Kconfig add-on for boards without pads.
2. Bridge BLE stack: **NimBLE**.
3. Wire protocol: **profile v1 with control lines, credits and INFO, plus NUS compatibility**.
4. Bootloader entry on the MiniTV: **`machine.bootloader()` via the board hook, with manual
   BOOT+RESET as the recovery path**; ship the hook in the next C3 image.
5. GUI: ~~Route A now, Route B spike after the manifest~~ **Amended 2026-09-07: route B directly** — `NewVersion/openblocks/` is a `scratch-editor` fork carrying the device layer, verified equivalent for everything that does not need a board (section 10). Route A is dropped.
6. LVGL binding for the box: **stay on lv_micropython** (same tree as the C3), evaluate
   lvgl_micropython only if display performance forces it.
7. Filesystem on the box: **LittleFS**; leave the C3 on FAT until its next major image.
8. Direct BLE on the C3: **decide after measuring heap**.
9. Security on the bridge: **none in v1**, whitelist later.

## 7. Risks

* BLE throughput on iOS makes a 1.5 MB compressed image take 2 to 5 minutes; mitigate with 2M PHY,
  247+ MTU, credits, progress UI, and small direct-mode OTA images. Measure at M2.
* Centrals sometimes drop the link while the peripheral is busy; the bridge keeps BLE independent
  of UART state and the polyfill reconnects.
* `machine.bootloader()` only helps once the new C3 image is on the board; the first upgrade of an
  existing MiniTV over the bridge needs the manual BOOT+RESET step, so the UX must explain it well.
* GPIO 20/21 double as user pins in the current block set; reserving them changes the Pins category
  for the C3 when a bridge is attached.
* UART0 on the C3 is also the boot-log console; noise at reset is harmless but the session must
  discard it.
* ES8311 init must match xiaozhi's register sequence exactly; keep that board file as the reference.
* Route B scope creep is fenced by the spike and by keeping device-link, the polyfill and the
  manifest GUI-agnostic.

## 8. Repository layout

```
git@github.com:Spotpear-Scratch/development-top.git        umbrella Makefile + submodules (keep)
git@github.com:Spotpear-Scratch/openblock-{gui,vm,blocks,l10n}.git   forks; route A refresh
git@github.com:Spotpear-Scratch/board_firmware.git         lv_micropython overlay
    ports/esp32/boards/{SPOTPEARC3, SPOTPEARS3BOX128}/
git@github.com:Spotpear-Scratch/spotpear-boards.git        (new) manifests, blocks.json, python templates, icons
git@github.com:Spotpear-Scratch/device-link.git            (new) @spotpear/device-link
git@github.com:Spotpear-Scratch/web-serial-ble.git         (new) @spotpear/web-serial-ble + profile JSON
(a bridge repository)                                     bridge firmware, docs/ble-serial-profile-v1.md, tools/
(the development repository)                               (current) the NewVersion tree, all four directories, until they are split

Superseded 2026-12-13: everything stays in one repository, Spotpear-Scratch/nextgen-spotpear-scratch
(docs/design-repo-migration.md).
```

## 9. First two weeks

1. WS0: diff and commit or drop the dirty `Web-Polyfill-Serial` checkouts; delete the tree and
   `esptest`; push the bridge seed (`UART2BLE_Bridge` skeleton, `ble_uart_service.c`, BLE-Scanner,
   HTTPS server) to the bridge repository on `main`; pin lv_micropython SHAs.
2. WS1: write the profile doc and the bleak mock.
3. WS2 start: NimBLE skeleton with the profile table and UART1; wire a MiniTV header; get REPL
   echo over BLE; add `MICROPY_BOARD_ENTER_BOOTLOADER` to the C3 board and prove
   `machine.bootloader()` + esptool-js `no_reset` flashes through the bridge.
4. WS3 start: polyfill package with the `SerialPort` surface and mock-GATT tests; esptool-js
   `Transport.sync()` through it.
5. WS6: webpack 5 branches for vm and gui behind CI, so later work has a build gate.

## 10. NewVersion working tree (started 2026-09-07)

`NewVersion/` is one git repository (published as `Spotpear-Scratch/nextgen-spotpear-scratch`, `main`) holding
the four workstreams, with project-local toolchains in `NewVersion/.tools` (Node 24, Node 20,
ESP-IDF 5.5.1, a Python venv; see `NewVersion/README.md` for the `env-*.sh` scripts and the full
verification list):

| Directory | Content | State |
|---|---|---|
| `openblocks/` | Fork of `scratchfoundation/scratch-editor` at `d4eb487` with the OpenBlock device layer, CodeMirror 6 editor, `@spotpear/python-generator` (data-driven), `@spotpear/boards` (WS5), file manager and asset store (WS9) | Verified without hardware (see `openblocks/SPOTPEAR-PORT.md`) |
| `ble-bridge/` | `docs/` profile v1 (frozen) + `profile.json`; `firmware/` ESP-IDF 5.5 NimBLE bridge; `tools/` bleak central, bridge model, bless mock, `gen_profile.py` | Spec frozen; firmware build-verified; tools tested in-process |
| `web-serial-ble/` | `@spotpear/web-serial-ble` polyfill (WS3) | Mock-GATT tests |
| `device-link/` | `@spotpear/device-link` (WS4, WS9 store + converters) | Fake-board tests; VM and GUI wired |
| `board-firmware/` | Pinned lv_micropython tree, C3 overlay with the bootloader hook, **ESP32-S3 1.43" AMOLED** board port (the WS7 target changed from the 1.28" round box to this board on 2026-09-07; see `board-firmware/docs/amoled-143c-hardware.md`), MicroPython tests | Both boards build; unit-tested with fakes; not run on hardware |

Order of attack: openblocks (done), bridge + polyfill (done to mock level), WS4–WS9 (done to
build/unit-test level, session 2), then hardware bring-up of everything (M2, M4, M5 on real boards). The structural note on moving the device layer to a plugin on
`@scratch/scratch-gui` is in `NewVersion/README.md`.
