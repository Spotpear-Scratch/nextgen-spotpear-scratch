# ble-bridge — BLE Serial profile, bridge firmware, host tools

| Path | What | Verify |
|---|---|---|
| `docs/ble-serial-profile-v1.md`, `docs/profile.json` | The frozen GATT profile (v1) and its machine-readable copy | `python3 tools/gen_profile.py --check` |
| `firmware/` | ESP-IDF 5.5.1 + NimBLE bridge for the Freenove ESP32-S3 WROOM Lite: UART1 ⇄ GATT, EN/BOOT/5V lines, WS2812 status | `source ../.tools/env-idf.sh && cd firmware && idf.py set-target esp32s3 && idf.py build` |
| `tools/` | Python package `spotpear_ble_serial`: `bleak` central (scan, open, resets, loopback, REPL), in-process bridge model with fake targets, `bless` mock peripheral, `gen_profile.py` | `source ../.tools/env-py.sh && cd tools && pytest -q` (69 tests) |

`tools/gen_profile.py` writes `firmware/main/ble_serial_profile.h` and
`../web-serial-ble/src/profile.ts` from `docs/profile.json`; edit the JSON, rerun the script, never
the outputs. Seeds for the firmware were an earlier `BLE-Bridge/UART2BLE_Bridge` experiment
(NimBLE structure) and `BLE-Bridge/bleRoids/main/ble_uart_service.c` (characteristic table).
Plan: `../docs/README.SpotPearPlan.md` sections 3 and 4.2.
