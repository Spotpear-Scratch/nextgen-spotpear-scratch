# SpotPear BLE-to-UART bridge firmware

ESP-IDF 5.5 / NimBLE firmware for the Freenove ESP32-S3 WROOM Lite (N8R8) that
implements the [SpotPear BLE Serial profile v1](../docs/ble-serial-profile-v1.md)
plus the Nordic UART Service on one target UART. The bridge stands in for a
USB-UART chip: `@spotpear/web-serial-ble` in the browser turns it into a Web
Serial port, so esptool-js and the MicroPython REPL work over Bluetooth.

`main/ble_serial_profile.h` is generated from `../docs/profile.json` by
`../tools/gen_profile.py`. Do not edit it by hand.

## Wiring (defaults, all changeable in menuconfig)

| Bridge pin | Direction | Target | Notes |
|---|---|---|---|
| GPIO17 | out | RX | UART1 TX |
| GPIO18 | in | TX | UART1 RX |
| GPIO21 | open-drain out | EN / RESET | low iff `RTS && !DTR`; target pull-up sets the idle level |
| GPIO47 | open-drain out | BOOT / IO0 | low iff `DTR && !RTS` |
| GPIO45 | push-pull out | 5 V feed switch gate | optional, off by default (`HAS_POWER`); active-low P-MOSFET by default |
| GPIO16 / GPIO15 | out / in | CTS / RTS | only with `HW_FLOW` |
| GPIO48 | out | - | on-board WS2812 status LED |
| GND | - | GND | |

The EN/BOOT mapping is the NodeMCU auto-reset circuit, so esptool's classic
`default_reset` and `hard_reset` sequences work unchanged (spec section 8).
Console output stays on UART0 / USB-Serial-JTAG.

Status LED: blue breathing = advertising, green = connected, white flash =
traffic, red latched = overflow or UART error (cleared by the next STATUS read).

## Build, flash, monitor

```sh
source ../../.tools/env-idf.sh          # ESP-IDF v5.5.1
cd ble-bridge/firmware
idf.py set-target esp32s3
idf.py build
idf.py -p /dev/ttyACM0 flash monitor    # or /dev/ttyUSB0 for the CH343 port
```

`idf.py menuconfig` -> "SpotPear BLE bridge" for the options below. The build
needs the component manager (network) once to fetch `espressif/led_strip`;
`dependencies.lock` pins the version.

## Kconfig options (`SPOTPEAR_BRIDGE_*`)

| Option | Default | Effect |
|---|---|---|
| `BOARD_ID` | 1 | INFO byte 13 (1 = Freenove S3 WROOM Lite bridge) |
| `UART_PORT`, `UART_TX_GPIO`, `UART_RX_GPIO` | 1, 17, 18 | target UART |
| `HW_FLOW`, `UART_RTS_GPIO`, `UART_CTS_GPIO` | n, 16, 15 | RTS/CTS wired; enables LINE_CODING flow = 1 and INFO `HW_FLOW` |
| `HAS_BREAK` | y | CTRL_LINES.BREAK holds TX low; INFO `HAS_BREAK` |
| `HAS_EN`, `EN_GPIO` | y, 21 | INFO `HAS_EN` |
| `HAS_BOOT`, `BOOT_GPIO` | y, 47 | INFO `HAS_BOOT` |
| `HAS_POWER`, `POWER_GPIO`, `POWER_ACTIVE_LOW`, `POWER_ON_AT_BOOT` | n, 45, y, y | 5 V feed switch; INFO `HAS_POWER`; state survives disconnects |
| `LED_ENABLE`, `LED_GPIO`, `LED_BRIGHTNESS` | y, 48, 32 | WS2812 status LED |
| `USB_CDC` | n | reserved; only a stub (TODO for esp_tinyusb), INFO `USB_CDC` stays 0 |

Lines that a build does not have are still accepted by CTRL_LINES writes (and
read back) but drive nothing, so a host can always run the classic reset
sequence and then read INFO to learn whether it did anything.

## Layout

| File | Role |
|---|---|
| `main/main.c` | NVS, then LED, UART + rings, control lines, BLE |
| `main/ble_serial.c` | NimBLE GATT server: v1 service (8 characteristics) + NUS, advertising, GAP events, credits, coalescing, STATUS rate limiting. One `ble_pump` task sends every notification. |
| `main/uart_bridge.c` | UART driver with event queue, RX/TX tasks, 16 KB rings each way, line coding, BREAK, `TARGET_LINK_UP` 2 s timer |
| `main/ctrl_lines.c` | DTR/RTS -> EN/BOOT open-drain mapping, BREAK, POWER, INFO feature bits |
| `main/status_led.c` | WS2812 via `espressif/led_strip` (RMT) |
| `main/byte_ring.c` | byte FIFO used for both rings |
| `main/version.h` | firmware version reported in INFO (0.1.0) |
| `sdkconfig.defaults` | NimBLE on, MTU 517, BLE 5 / 2M PHY, larger mbuf pools |
| `sdkconfig.defaults.esp32s3` | 8 MB flash, single large app partition |

## Behaviour notes

* Advertising: flags + complete 128-bit service UUID in the ADV packet; the
  name `SpotPear-Bridge-XXXX` (last two address bytes) in the scan response.
* On connect the bridge asks for 7.5-15 ms interval, latency 0, 4 s timeout,
  251-byte data length and 2M PHY. `max_payload` is 20 until the MTU exchange,
  then `min(MTU - 3, 512)`.
* RXD notifications are coalesced: sent at `max_payload` bytes or 5 ms after
  the first byte. The same chunk goes out on NUS TX when that is subscribed
  (credits are consumed once, never per service).
* Credits (spec section 5): both counters reset on connect and whenever the
  host (re)subscribes to CREDITS; the initial grant is the free tx ring; the
  bridge replenishes after the UART drained a quarter of the ring. Without a
  CREDITS subscription the bridge is unthrottled and drops on overflow with
  `RX_OVERFLOW` / `TX_OVERFLOW` in STATUS.
* When the rx ring is full under credits, incoming bytes wait in the UART
  driver buffer (4 KB) and, with `HW_FLOW`, in the target; a hardware overflow
  is reported as `RX_OVERFLOW`.
* STATUS sticky bits clear on read; notifications are limited to one per
  50 ms. `DATA_READY` mirrors the rx ring, `TX_DONE` the tx ring plus the UART
  FIFO.
* LINE_CODING accepts 7 or 8 bytes; other lengths get ATT 0x0D. Mark/space
  parity, flow = 1 without `HW_FLOW`, and anything the UART driver rejects get
  application error 0x80. Reads return 8 bytes (flow included).
* On disconnect DTR, RTS and BREAK are released, POWER is kept, credits and
  subscriptions reset, advertising restarts.

## Verification status

Verified: `idf.py build` for `esp32s3` with `-Wall -Wextra` on `main/` (no
warnings), ESP-IDF v5.5.1, led_strip 3.0.3.

Still needs a board:

* BLE link behaviour: MTU 517 negotiation, conn-param / data-length / PHY
  requests against Chrome (Linux, macOS, Android) and iOS centrals.
* 1 MB loopback each way with and without credits (spec section 10), and the
  ENOMEM back-off under sustained 2M PHY throughput.
* The four reset sequences on real EN/BOOT pins (open-drain timing, the
  "BOOT low before EN release" ordering in `ctrl_lines.c`).
* BREAK via TX line inversion (`uart_set_line_inverse`) on the S3.
* `TX_DONE` at very low baud rates (the idle wait caps at 200 ms).
* LED colours / brightness on the Freenove WS2812.
* `HAS_POWER` with a real MOSFET (polarity, boot default).
