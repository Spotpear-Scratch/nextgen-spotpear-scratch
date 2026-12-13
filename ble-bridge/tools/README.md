# spotpear-ble-serial — host tools for the SpotPear BLE Serial profile v1

Python side of `ble-bridge`: the reference central on [bleak](https://github.com/hbldh/bleak),
an in-process model of a conformant bridge, and a [bless](https://github.com/kevincar/bless)
mock peripheral so the browser polyfill can be exercised without a board.

Everything (UUIDs, bit positions, layouts, reset sequences, link parameters) is loaded from
`../docs/profile.json` at import time; `profile.py` holds no duplicated constants. The profile
is frozen (see `../docs/ble-serial-profile-v1.md`).

## Install

```sh
source ../../.tools/env-py.sh            # project venv: Python 3.14, bleak 3.0.2, bless 0.3.0, pytest
cd ble-bridge/tools
pytest -q                                # runs from the source tree, nothing to install

pip install -e .                         # optional: `spotpear-ble-serial` console script
pip install -e '.[mock]'                 # + bless for the mock peripheral (Linux BlueZ)
```

The package finds `profile.json` relative to itself (`../../docs/profile.json`, i.e. an editable
install or running from the tree); set `SPOTPEAR_BLE_PROFILE=/path/to/profile.json` otherwise.

## Commands

```
python -m spotpear_ble_serial scan [-t SECONDS] [--all]
python -m spotpear_ble_serial info      [-a ADDR] [--baud N]
python -m spotpear_ble_serial loopback  [-a ADDR] [--bytes N] [--chunk N] [--timeout S]
python -m spotpear_ble_serial reset classic|hard|bootloader [-a ADDR] [--wait S]
python -m spotpear_ble_serial repl      [-a ADDR] [--baud N]        # Ctrl-] quits
python -m spotpear_ble_serial mock      [--target loopback|micropython] [--name NAME] [--adapter hci0]
python -m spotpear_ble_serial gen-check                              # gen_profile.py --check
```

Without `-a` the first device advertising the v1 service UUID (or a `SpotPear…` name) is used.
`scan` lists both v1 bridges and NUS-only devices (stock MicroPython `ble_uart_repl`); the
central falls back to NUS when the v1 service is absent (no control lines, credits or line coding).

## Library

```python
from spotpear_ble_serial import BleSerialCentral

c = BleSerialCentral()
devs = await c.scan(5)
await c.connect(devs[0].device)          # -> "v1" or "nus"
info = await c.open(baud=115200)         # subscribe RXD/STATUS/LINE_STATUS/CREDITS, read INFO, LINE_CODING, CTRL_LINES=0, grant window
await c.write(b"\x03")                   # fragmented at max_payload, blocks on credits
print(await c.read(timeout=1))
await c.set_signals(dtr=False, rts=True) # CTRL_LINES with response; no-op on NUS
await c.reset_classic()                  # sequences come from profile.json §8
await c.enter_bootloader_cmd()           # \r\x03\x03, raw REPL, machine.bootloader()
print(await c.loopback_test(1 << 20))    # throughput and loss
await c.close()
```

`open()` does **not** assert DTR (unlike Chrome's native Web Serial); the target is left alone
until you call `set_signals()`.

### Bridge model and fakes

`bridge_model.BridgeModel` is the behavioural reference for a bridge: two 16 KB rings, byte
credits with the initial grant on CREDITS subscribe and replenishment after a quarter of the ring,
unthrottled drop-on-overflow when the host never subscribes, RXD coalescing (max_payload or 5 ms),
STATUS sticky bits cleared on read with the 50 ms notify rate limit, the NodeMCU EN/BOOT derivation
with a pin transition log, LINE_CODING validation raising `AttError(0x80/0x0D)`, INFO following
the MTU, NUS on the same rings, and the disconnect rules (release DTR/RTS/BREAK, keep POWER, reset
credits). Targets: `LoopbackTarget` and `FakeMicroPythonTarget` (ident banner, raw REPL,
`machine.bootloader()` → `bootloader` state until EN cycles; `state` is observable).

`fake_client.FakeBleakClient` puts the bleak client surface in front of a model, driven by a
`VirtualClock` that only advances when every task is idle, so 5 ms coalescing and 100 ms reset
waits complete in microseconds. `fake_client.fake_central()` wires a central to it:

```python
from spotpear_ble_serial.fake_client import fake_central
from spotpear_ble_serial.bridge_model import FakeMicroPythonTarget

s = fake_central(FakeMicroPythonTarget())
await s.central.connect("AA:BB:CC:DD:EE:FF"); await s.central.open()
await s.central.reset_classic()
assert s.model.pin_transitions() == [("EN", True), ("BOOT", True), ("EN", False), ("BOOT", False)]
assert s.target.state == "bootloader"
```

## Mock peripheral for the polyfill

On a Linux machine with BlueZ (and a second machine or phone for the browser, since a single
adapter cannot be both sides):

```sh
pip install -e '.[mock]'
python -m spotpear_ble_serial mock --target micropython     # advertises SpotPear-Bridge-MOCK
```

The v1 service is added first so bless advertises its 128-bit UUID (bless advertises only the
first service); NUS is present too. In the browser, `navigator.bluetooth.requestDevice` with the
v1 service UUID filter finds `SpotPear-Bridge-MOCK`; the polyfill's open/INFO/credits/line-coding
paths and the reset sequences then run against `BridgeModel` and the chosen target. Pin
transitions are logged on the mock's console. Limits: bless cannot return ATT error codes, so a
rejected LINE_CODING write is logged and surfaces to the central as a D-Bus failure; disconnects
are detected by polling `is_connected()` every 0.5 s.

## What is verified where

Verified in-process (`pytest -q`, no radio):

* `profile.py` codecs (INFO 16 B, LINE_CODING 7/8 B), UUID derivation from the vendor base, enum
  bits against `profile.json`, reset step parsing.
* `BridgeModel`: credits both ways incl. unthrottled mode with RX/TX_OVERFLOW, replenish at 1/4,
  coalescing timing, STATUS sticky/rate limit, CTRL_LINES truth table + BREAK/POWER, LINE_CODING
  validation, INFO vs MTU, TARGET_LINK_UP hold, disconnect semantics, 1 MB loopback without loss.
* `BleSerialCentral` against the fake: open order (subscriptions before INFO, no DTR), fragmentation,
  credit stall/resume, host-side credit replenishment, classic/hard/bootloader_cmd sequences with
  pin transitions and timing, NUS fallback, chunk halving on a length rejection, link drop,
  1 MB `loopback_test`, scan filtering.
* `gen_profile.py --check` exits 0 (the generated header and TS constants match the JSON).

Needs a radio (not covered here):

* Real bleak scanning/connecting (BlueZ/WinRT/CoreBluetooth quirks, MTU negotiation, 2M PHY,
  connection interval), actual throughput numbers.
* The bless mock end to end with a browser or phone; BlueZ notification pacing under load.
* A real bridge: the conformance suite in §10 of the spec is this package's central against the
  firmware (`info`, `loopback`, `reset …` with a probe on EN/BOOT).
