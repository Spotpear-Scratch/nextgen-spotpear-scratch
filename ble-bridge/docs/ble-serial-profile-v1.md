# SpotPear BLE Serial profile v1

Status: **frozen 2026-09-07** (protocol_version 1). `profile.json` next to this file is the
machine-readable copy; the firmware header, the Python tools and `@spotpear/web-serial-ble` are
generated from or checked against it. Changing a UUID, a bit or a layout means protocol_version 2.

The profile turns a GATT server into a serial port. The bridge (ESP32-S3, NimBLE) stands in for a
USB-UART chip: UART on one side, this service on the other. In the browser the polyfill maps the
Web Serial `SerialPort` surface onto it, so esptool-js and the MicroPython REPL session see an
ordinary serial port. A board can also run the profile itself ("direct mode", WS7).

## 1. UUIDs

128-bit vendor base `0000XXXX-5350-4541-5242-4C4553455249` (the tail spells `SPEARBLESERI`);
the 16-bit slot from the bleRoids table sits in bytes 2..3, the Bluetooth base layout. The raw
16-bit values are never advertised.

| Slot | Name | Properties | Length | Payload |
|---|---|---|---|---|
| FFF0 | service | primary | | advertised as a complete 128-bit UUID |
| FFF1 | LINE_STATUS | read, notify | 1 | bit0 RI, bit1 CTS, bit2 DSR, bit3 DCD, bit6 TARGET_POWERED, bit7 TARGET_LINK_UP |
| FFF2 | CTRL_LINES | read, write | 1 | bit0 DTR, bit1 RTS, bit2 BREAK, bit3 POWER |
| FFF3 | STATUS | read, notify | 1 | bit0 ERROR, bit1 DATA_READY, bit2 TX_DONE, bit4 RX_OVERFLOW, bit5 TX_OVERFLOW, bit6 UART_ERROR |
| FFF4 | LINE_CODING | read, write | 7 (8) | baud u32 LE, stop u8, parity u8, data bits u8, [flow u8] |
| FFF8 | TXD | write-without-response, write | ≤ max_payload | host → target bytes |
| FFF9 | RXD | notify | ≤ max_payload | target → host bytes |
| FFFA | INFO | read | 16 | see §4 |
| FFFB | CREDITS | write-without-response, write, notify | 2 | u16 LE byte grant, see §5 |

FFF5..FFF7 (bleRoids' separate data-bits, parity and flow characteristics) are reserved; they were
folded into LINE_CODING.

Advertising: flags + the complete 128-bit service UUID in the ADV packet, the name in the scan
response. Names: `SpotPear-Bridge-XXXX` (bridge) and `SpotPear-<board>-XXXX` (direct mode), `XXXX`
being the last two bytes of the address. The polyfill filters on the service UUID first and on the
`SpotPear` name prefix second.

## 2. Line status and control lines

CTRL_LINES is *write with response* so a host can sequence a reset. The pin mapping is the NodeMCU
auto-reset circuit, so esptool's sequences work unchanged:

| DTR | RTS | EN | BOOT (IO0) |
|---|---|---|---|
| 0 | 0 | released | released |
| 0 | 1 | **low** | released |
| 1 | 0 | released | **low** |
| 1 | 1 | released | released |

EN and BOOT are open-drain outputs; the target's own pull-ups define the idle level. BREAK holds the
UART TX line low while set. POWER switches the optional 5 V feed to the target. Lines the bridge
does not have (INFO features) are accepted and ignored, so a host can always run the classic
sequence and then read INFO to learn whether it did anything.

On BLE disconnect the bridge releases DTR, RTS and BREAK and keeps POWER. Unlike Chrome's native
Web Serial, the polyfill does **not** assert DTR on `open()`; the target is left alone until the
caller sets signals.

LINE_STATUS mirrors the RS-232 inputs (all zero on a bridge without CTS/DSR wiring),
TARGET_POWERED echoes POWER and TARGET_LINK_UP is held for 2 s after the last byte from the target.
It is notified on change.

## 3. Line coding

Same layout as USB CDC `SET_LINE_CODING`: `baud u32 LE, bCharFormat u8 (0 = 1, 1 = 1.5, 2 = 2
stop bits), bParityType u8 (0 none, 1 odd, 2 even, 3 mark, 4 space), bDataBits u8 (5..8)`, plus an
optional eighth byte `flow (0 none, 1 hardware)`. Default 115200 8N1, no flow control. The bridge
applies a write immediately (`uart_set_baudrate` etc.) and answers ATT application error 0x80 for
values it cannot apply. Baud range 300 to 3 000 000. esptool-js changes baud by closing and
reopening the port; the polyfill turns that into a LINE_CODING write on the same GATT connection.

## 4. INFO

16 bytes, little-endian:

| Offset | Field | Meaning |
|---|---|---|
| 0 | protocol_version u8 | 1 |
| 1 | mode u8 | 0 bridge, 1 direct |
| 2 | max_payload u16 | largest TXD write / RXD notification = min(ATT_MTU − 3, 512); 20 until the MTU exchange has happened |
| 4 | features u16 | bit0 HAS_EN, bit1 HAS_BOOT, bit2 HAS_POWER, bit3 HAS_BREAK, bit4 CREDITS, bit5 LINE_CODING, bit6 HW_FLOW, bit7 NUS_COMPAT, bit8 BOOTLOADER_CMD, bit9 USB_CDC |
| 6 | rx_buffer u16 | target → host ring, bytes |
| 8 | tx_buffer u16 | host → target ring, bytes |
| 10 | fw_major, fw_minor, fw_patch u8 | firmware version |
| 13 | board_id u8 | 0 unknown, 1 Freenove S3 WROOM Lite bridge, 2 SpotPear kit dongle, 16 C3 MiniTV direct, 17 S3 box direct |
| 14 | reserved u16 | 0 |

Read INFO after subscribing to notifications: by then the central has exchanged the MTU and
`max_payload` is final. A host that gets a write rejected for length halves its chunk size and
re-reads INFO.

## 5. Flow control: credits

Credits count bytes and are additive. Both counters start at 0 on connect and again whenever the
host (re)subscribes to CREDITS; the bridge then notifies its initial grant, the free space of its
host → target ring.

* Host → bridge (TXD): the bridge notifies CREDITS with `n`; the host may write `n` more TXD bytes.
  The bridge replenishes when the UART has drained at least a quarter of the ring.
* Bridge → host (RXD): the host writes CREDITS with `n`; the bridge may notify `n` more RXD bytes.
  The host replenishes when its consumer has taken at least a quarter of its window. Writing 0
  resets the bridge → host counter (used when the host recreates its streams).

A host that never subscribes to CREDITS gets an unthrottled bridge: RXD is sent as it arrives and
bytes that do not fit in a ring are dropped with RX_OVERFLOW / TX_OVERFLOW set in STATUS. That is
the NUS-style behaviour and it is fine for a REPL; flashing needs credits.

## 6. Data path rules

* MTU: the bridge prefers 517 and accepts anything ≥ 23. Connection interval 7.5 to 15 ms
  (Apple centrals pick 15 ms), latency 0, supervision timeout 4 s, data length 251, 2M PHY when the
  central supports it. Web Bluetooth cannot influence any of this; the bridge requests it.
* RXD coalescing: notify when `max_payload` bytes are queued or 5 ms after the first byte,
  whichever comes first.
* STATUS notifications are rate limited to one per 50 ms; sticky bits (ERROR, RX_OVERFLOW,
  TX_OVERFLOW, UART_ERROR) clear on read.
* The UART task never blocks on BLE and the BLE host task never blocks on the UART: two 16 KB ring
  buffers in between, credits on top.
* Zero-length TXD writes are ignored. Writes longer than `max_payload` are rejected with ATT
  "invalid attribute value length" (0x0D).

## 7. NUS compatibility

The bridge also exposes the Nordic UART Service (`6E400001-B5A3-F393-E0A9-E50E24DCCA9E`; RX
`…0002` write / write-without-response, TX `…0003` notify) on the same UART, feature bit
NUS_COMPAT. Generic BLE terminal apps work with it. The polyfill falls back to NUS when the v1
service is absent (stock MicroPython `ble_uart_repl`, third-party bridges): no control lines, no
credits, no line coding; `setSignals()` resolves without effect and `getInfo()` reports which mode
is active so the flasher can pick a reset strategy.

## 8. Reset and bootloader entry

esptool-js drives DTR/RTS through `SerialPort.setSignals()`; every sequence below maps 1:1 onto
CTRL_LINES writes.

| Situation | Sequence |
|---|---|
| Target with EN and BOOT wired (devkits, Freenove, a MiniTV with a test-point lead) | **classic**: `DTR=0 RTS=1`, 100 ms, `DTR=1 RTS=0`, 50 ms, `DTR=0` — `ESPLoader.main('default_reset')`. After flashing **hard_reset**: `RTS=1`, 100 ms, `RTS=0` (esptool-js only issues the final `RTS=0`, so the flasher asserts RTS first). |
| MiniTV over the header (RX/TX/GND only), MicroPython running with the board hook | **bootloader_cmd**: TXD `\r\x03\x03`, 100 ms, `\r\x01` (raw REPL), 50 ms, `import machine\r\nmachine.bootloader()\r\n\x04`, wait 500 ms and discard RXD, then `ESPLoader.main('no_reset')` at 115200. Needs `MICROPY_BOARD_ENTER_BOOTLOADER` → `machine_bootloader_rtc()` in the C3 board (one line; ships with the next C3 image). |
| MiniTV, firmware not answering, or an image without the hook | **manual_recovery**: the UI says "hold BOOT, tap RESET, release BOOT, press Continue", then `ESPLoader.main('no_reset')`. |
| After flashing without EN | **after_flash_no_en**: `flashBegin(0, 0)` + `flashFinish(true)` (stub `FLASH_END` with reboot, a software system reset that re-samples the strapping pins with BOOT released). `after('soft_reset')` cannot be used: esptool-js only implements it for ESP8266. If no banner arrives within 2 s the UI asks for a tap on RESET. To be verified on hardware. |
| REPL use | Ctrl-C / Ctrl-D over TXD, unchanged. |

The flasher chooses from INFO: `HAS_EN && HAS_BOOT` → classic; else `BOOTLOADER_CMD` or a
MicroPython banner → bootloader_cmd with manual_recovery as the fallback; NUS mode → bootloader_cmd
only. The bridge never touches EN or BOOT on its own.

## 9. Direct mode (reserved for WS7)

`mode = 1`. A frozen `ble_serial.py` on the board implements TXD/RXD/INFO/CREDITS/LINE_CODING over
`bluetooth.BLE()` with `os.dupterm()`. CTRL_LINES: a DTR rising edge runs `machine.soft_reset()`, an
RTS rising edge `machine.reset()`, BREAK is ignored; features = CREDITS | LINE_CODING |
BOOTLOADER_CMD. Firmware updates in direct mode use the MicroPython OTA API, never the ROM (the
radio dies on reset).

## 10. Conformance checks

`ble-bridge/tools` (Python, `bleak`) provides the reference central and an in-process mock bridge;
`web-serial-ble` tests the polyfill against a mock GATT built from `profile.json`. A bridge is
conformant when the central's suite passes against it: INFO decode, line coding round trip, all
four reset sequences (pin transitions observed on the bridge's LINE_STATUS echo or with a logic
probe), 1 MB loopback in each direction without loss under credits, and overflow flags without
credits.
