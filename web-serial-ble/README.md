# @spotpear/web-serial-ble

The Web Serial `Serial` / `SerialPort` surface over **Web Bluetooth**, speaking the
[SpotPear BLE Serial profile v1](../ble-bridge/docs/ble-serial-profile-v1.md) with a
Nordic UART Service (NUS) fallback.

A SpotPear bridge (or a board in direct mode) turns its UART into a GATT service. This
package maps that service onto the API that esptool-js, the MicroPython REPL session in
scratch-vm and any other Web Serial consumer already use, so they flash and talk to a
board over BLE without knowing it is not a USB-UART.

```js
import { serial, isSupported } from '@spotpear/web-serial-ble'

if (!isSupported()) throw new Error('This browser has no Web Bluetooth')

const port = await serial.requestPort() // Web Bluetooth chooser, filtered on the SpotPear service
await port.open({ baudRate: 115200 })

const writer = port.writable.getWriter()
await writer.write(new TextEncoder().encode('\x03print(1)\r\n'))
writer.releaseLock()

const reader = port.readable.getReader()
const { value } = await reader.read()
reader.releaseLock()

await port.close()
```

esptool-js works unchanged:

```js
import { ESPLoader, Transport } from 'esptool-js'

const transport = new Transport(port)
const loader = new ESPLoader({ transport, baudrate: 921600, terminal })
await loader.main() // classic DTR/RTS reset over CTRL_LINES, then sync
```

`src/profile.ts` is generated from `ble-bridge/docs/profile.json` (UUIDs, bit masks,
layouts, link constants) and re-exported; do not edit it.

## API

### `isSupported(): boolean`

`true` when `navigator.bluetooth` exists.

### `serial` / `createSerial(bluetooth?, options?)`

`serial` is a `Serial` bound lazily to `navigator.bluetooth` (importing the module never
throws, even in Node). `createSerial()` builds one over any `Bluetooth`-like object (tests,
dependency injection) with the options below.

| Option                  | Default | Meaning                                                                        |
| ----------------------- | ------- | ------------------------------------------------------------------------------ |
| `closeLingerMs`         | 3000    | How long `close()` keeps the GATT link so a reopen (baud change) can reuse it. |
| `reconnectAttempts`     | 5       | Reconnect attempts after an unexpected `gattserverdisconnected` while open.    |
| `reconnectBackoffMs`    | 500     | First reconnect delay; doubles per attempt.                                    |
| `reconnectBackoffMaxMs` | 4000    | Cap for the reconnect delay.                                                   |
| `receiveWindow`         | 16384   | RXD credit window granted to the bridge, in bytes.                             |
| `nusMaxPayload`         | 20      | TX fragment size in NUS mode, where no INFO characteristic reports the MTU.    |

### `class Serial`

- `requestPort(options?)` shows the Web Bluetooth chooser with the filters
  `[{ services: [SERVICE_UUID] }, { namePrefix: 'SpotPear' }]` and
  `optionalServices: [SERVICE_UUID, NUS.SERVICE]`. Extra options: `namePrefix`, `acceptNus`
  (adds a `{ services: [NUS.SERVICE] }` filter), `acceptAllDevices`. Web Serial's USB filters
  are ignored; `allowedBluetoothServiceClassIds` are added to `optionalServices`.
- `getPorts()` wraps `bluetooth.getDevices()` (`[]` when the browser lacks it).
- `addEventListener('disconnect' | 'connect', ...)`, `ondisconnect`, `onconnect`. A port's
  `disconnect` bubbles here as a `SerialPortEvent` whose `port` is the port concerned.
  `connect` never fires: Web Bluetooth has no availability notification.

### `class SerialPort`

Implements the Web Serial `SerialPort` interface (`readable`, `writable`, `open()`,
`close()`, `forget()`, `getInfo()`, `setSignals()`, `getSignals()`, `connected`,
`onconnect`/`ondisconnect`), plus:

- `getInfo()` returns `{ bluetoothServiceClassId }`: the v1 service UUID, or the NUS UUID
  after a NUS fallback, so a flasher can pick a reset strategy.
- `getBridgeInfo()` (non-standard): `{ mode: 'v1' | 'nus', deviceName, maxPayload, info }`
  with the decoded INFO record (`null` in NUS mode, `null` before the first `open()`).
- `readStatus()` (non-standard): reads STATUS, which clears the sticky bits. `lastStatus`
  and `lastLineStatus` expose the last notifications without touching the bridge.
- `state`: `'closed' | 'opening' | 'open' | 'closing'`.

### Behaviour that differs from a native port

- **`open()` does not assert DTR.** The target is left alone until the caller sets signals
  (profile §2). CTRL_LINES is written as 0 on a fresh link.
- **`close()` keeps the GATT link for `closeLingerMs`.** A reopen within that time reuses it
  and only re-subscribes, re-reads INFO, rewrites LINE_CODING and re-grants credits; the
  control lines keep their state. That is how esptool-js's `close()` + `open()` baud change
  becomes one LINE_CODING write. After the linger the link is dropped without a `disconnect`
  event.
- **Reconnect.** A `gattserverdisconnected` while open triggers reconnects with backoff
  (500 ms doubling to 4 s, 5 attempts). While reconnecting, writes wait and reads stay
  pending; on success the same streams continue after INFO, LINE_CODING, CTRL_LINES and the
  credits have been re-applied. After the last failure the readable errors with
  `DOMException('The device has been lost.', 'NetworkError')` (the wording esptool-js's
  `rawRead()` looks for), the writable aborts, `readable`/`writable` become `null` and
  `disconnect` fires on the port and the `Serial`.
- **Credits.** The port grants `receiveWindow` bytes on open and returns credits once the
  consumer has taken a quarter of the window. It never writes TXD beyond the credits the
  bridge granted, waiting for a CREDITS notification instead.
- **Fragmenting.** Writes are cut at `max_payload` from INFO (20..512). A write the bridge
  rejects while the link is up halves the fragment size (not below 20), re-reads INFO and
  retries; a rejection at 20 bytes is surfaced. A write that fails because the link dropped
  is repeated after the reconnect (a fragment can therefore arrive twice in that corner).
- **Option validation** follows Google's WebUSB polyfill: `baudRate` required (300 to
  3 000 000), `dataBits` 7 or 8, `stopBits` 1 or 2, `parity` none/even/odd, `flowControl`
  none/hardware; `bufferSize` is accepted and ignored.
- `close()` rejects with `InvalidStateError` while a stream is locked (spec) and is a no-op
  on a closed port (Google polyfill behaviour; friendlier to `finally { close() }`).
- **NUS mode** (`ble_uart_repl`, third-party bridges): no credits, no line coding, no
  control lines. `setSignals()` resolves without effect, `getSignals()` is all false,
  `readStatus()` is all zero and writes are cut at `nusMaxPayload`.

## Verified against the mock, needs hardware

`npm test` runs against `test/mock-gatt.ts`, a scripted Web Bluetooth stack whose bridge
model implements the profile: INFO with a configurable MTU and feature set, the LINE_CODING
and CTRL_LINES stores with the NodeMCU EN/BOOT derivation and a pin transition log, credits
in both directions, RXD coalescing, STATUS sticky bits, pluggable targets (loopback echo and
a fake MicroPython REPL that answers the ident banner and accepts `machine.bootloader()`),
forced disconnects, refused reconnects and over-long write rejection. The suite covers:

- `requestPort()` filters and `optionalServices`, `getPorts()`, port identity;
- `open()` writes LINE_CODING, releases CTRL_LINES, never asserts DTR, grants the window,
  subscribes RXD/STATUS/LINE_STATUS/CREDITS and reads INFO after subscribing;
- TXD fragmenting at 512 and at a small MTU, no TXD beyond credits and resumption on a
  CREDITS notification, halving after a length rejection, `writeValue` fallback;
- in-order RXD delivery, credit replenishment only after a quarter of the window was
  consumed, throttling of a bridge by the window;
- esptool's classic reset (`DTR=0 RTS=1`, `DTR=1 RTS=0`, `DTR=0`) as CTRL_LINES writes and
  EN/BOOT transitions, `getSignals()` from LINE_STATUS, `readStatus()` clearing sticky bits;
- reconnect across a forced drop with the reader and writer alive, backoff timing, final
  failure erroring the streams and firing `disconnect`;
- NUS fallback; close linger, reopen reusing the link, linger expiry, locked-stream
  rejection, `forget()`;
- a 1 MB loopback with no loss or reordering;
- esptool-js 0.6.1 `Transport`: `connect(115200)`, `setDTR`/`setRTS`, `write`, `rawRead`,
  `disconnect()`, `connect(921600)` re-writing only LINE_CODING; the `bootloader_cmd`
  sequence against the fake MicroPython target.

What only hardware can confirm:

- the real MTU exchange, connection interval and throughput (the mock has no timing);
- that the ESP32 ROM bootloader syncs after the classic sequence through the bridge's
  open-drain EN/BOOT, and the `after_flash_no_en` reboot on the C3;
- Chrome's exact `DOMException` for an ATT length rejection (the port treats any failed
  write on a live link above 20 bytes as a length rejection);
- reconnect behaviour of real stacks (Chrome may not fire `gattserverdisconnected`
  immediately, and `gatt.connect()` may need the device to advertise again);
- `getDevices()` / `forget()` availability, which varies by browser.

## Development

```sh
source ../.tools/env.sh       # Node 24
npm install
npm run build                 # tsc + vite library build -> dist/index.js, dist/index.d.ts
npm test                      # vitest, Node environment, test/**/*.test.ts
npm run lint                  # eslint (eslint-config-scratch) + prettier --check
npm run format
```

The package is standalone (own `package-lock.json`), not an openblocks workspace member.
Library build: ESM `dist/index.js` + `dist/index.d.ts`, `"type": "module"`, exports map,
Apache-2.0.
