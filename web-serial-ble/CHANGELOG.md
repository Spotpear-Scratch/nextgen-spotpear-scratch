# Changelog

## 0.1.0 (2026-09-07)

Initial release.

- `Serial` / `SerialPort` over Web Bluetooth for the SpotPear BLE Serial profile v1
  (protocol_version 1, frozen 2026-09-07): LINE_CODING, CTRL_LINES with the NodeMCU
  DTR/RTS mapping, byte-counted credits both ways, INFO-driven fragmenting, STATUS and
  LINE_STATUS decoding.
- Nordic UART Service fallback (no credits, no line coding, no control lines).
- Link lingering after `close()` so esptool-js's close/open baud change reuses the GATT
  connection; automatic reconnect with backoff while a port is open.
- Codec helpers (`encodeLineCoding`, `decodeInfo`, `encodeCredits`, ...) and the generated
  `profile.ts` constants are exported.
- Vitest suite against a scripted GATT mock and an esptool-js 0.6.1 `Transport` smoke test.
