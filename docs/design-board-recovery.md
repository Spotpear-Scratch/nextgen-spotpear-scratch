# Design: recovering a board that stops answering (decided 2026-09-09)

Decisions taken in discussion with the owner during session 5 (2026-09-09), after the port diagnosis of
that session (TODO 47: the tty's `VMIN`). This file is the reference for TODO 47/48 and the new
row 58. It replaces the ad-hoc retry that lived in the editor's socket.

## The problem

Two different faults look the same to a user ("the board stopped working"), and one of them is not
a fault of the board at all:

* **The port is unreadable.** The tty's `VMIN` is 0 (left by esptool or any pyserial program), so
  Chromium's first read returns zero bytes and Web Serial reports `NetworkError: The device has
  been lost`. No amount of retrying helps: the setting belongs to the tty and survives every
  reopen. Fixed outside the browser (`board-firmware/tools/serial_ready.py`) or by a replug.
* **The board is deaf.** The ESP32 USB-Serial-JTAG stops delivering input, or the chip is held in
  reset. Writes are accepted, nothing ever comes back. A reset pulse revives it every time.

Only the **scan** recovered from the second one, in 25 lines inside
`openblocks/packages/scratch-vm/src/util/web-serial-link-socket.js`. Upload, the file operations
and the post-flash reconnect went at the board with no recovery at all, and a deaf board gave the
user a raw timeout.

## Decisions

1. **One module owns recovery: `device-link/src/recovery.ts`.** The layer that knows how to talk to
   a board is the layer that knows how to get it talking again. The editor's socket keeps only the
   user-facing part: turning recovery events into the `[link] …` lines in the hardware console.
   device-link already owns the reset pulse and the port re-acquisition, and it has the fake board,
   so the policy can be tested exhaustively without hardware.

2. **Diagnose before acting.** A failure is classified first, because the remedies differ:
   `unreadable-port`, `port-gone`, `silent`, `desync`, `busy`. Silence wants a reset; a
   conversation out of step wants a resync, not a reset; a board that is answering wants patience.
   A board that answers with a Python traceback is not a recovery case at all and is rethrown.

3. **Never repeat an attempt unchanged.** Every retry is preceded by a strategy that changes
   something. When no untried strategy applies, stop immediately instead of trying again.

4. **The ladder, gated on what the hardware offers.**

   | Strategy | What it changes | Needs | Cost |
   |---|---|---|---|
   | `resync` | interrupt, discard buffered bytes, re-enter the raw REPL | nothing | ~0.2 s |
   | `reset-pulse` | control lines pull EN low (RTS asserted, DTR released) | a port that can drive signals; over BLE, a bridge that advertises the lines | ~1.5 s |
   | `reacquire` | close, wait for the device to re-appear on the bus, reopen | the port list | ≤ 5 s |
   | `user-action` | ask for a replug or a press of RESET | always, and terminal | — |

   No software reset (`\x04`, `machine.reset()`): it needs the board to be listening, which is
   exactly what is missing, and on the C3 a soft reboot kills the display panel so the firmware
   forces a full reset anyway (decision 6 of the discussion).

5. **Budget: two recovery actions per operation, 10 s wall clock for the whole thing.** A third
   attempt on a board that ignored two different strategies is not sensible. The clock cap stops a
   slow ladder from outliving the user's patience.

6. **Deadlines follow evidence, not the clock.** A board that has produced *no bytes at all* for
   1.5 s is unresponsive. A board that keeps producing bytes is alive and busy: keep waiting up to
   the operation's own deadline. This is what makes "wait less when it is dead" safe for a board
   that is merely slow.

7. **Capabilities are declared per board *and* verified in use.** The board manifest lists what the
   hardware has (`connection.recovery`), because some facts cannot be discovered — a panel that
   dies on a soft reset, a button a human must press. The transport then reports what it can
   actually do right now, since the same board may be reached through an unknown UART adapter, a
   bridge or a cable that does not wire the reset line. A declared strategy that the transport
   cannot perform is reported as unavailable with the reason. A strategy that runs but does not
   change the diagnosis is marked **failed** for the rest of the session, is not tried again, and
   is reported. The editor can therefore say "this board says it can be reset through the cable,
   and that did not work" instead of silently burning the budget.

8. **Operations declare a policy and are told what happened.**

   | Operation | Policy | Why |
   |---|---|---|
   | scan / probe / file read, list, stat | `restart` | idempotent |
   | upload, file write | `restart` from the beginning, never resumed | the upload writes `main.py.tmp` and renames on success, so an interrupted one leaves the previous program intact |
   | firmware flash | `never` | a reset mid-flash is the thing to avoid; the flasher owns its own reset sequences |

   An in-flight write is aborted before any strategy runs, so nothing keeps writing into a
   rebooting board. After a recovery the REPL's beliefs are invalidated (`repl.reset()`) and the
   operation re-establishes its own state. An upload that fails twice stops with an error naming
   what was tried, rather than a third silent attempt.

9. **The unreadable port is a diagnosis, not a rung.** It stops on first detection with the
   instruction that actually works: replug, or run `board-firmware/tools/serial_ready.py`. This is
   the banner of TODO 48; the three cases the editor must distinguish are *port unreadable*,
   *board quiet* and *board present without MicroPython*.

10. **The BLE bridge is prepared for, not guessed at.** The bridge maps DTR/RTS onto the same
    auto-reset circuit and advertises which lines it has, so `reset-pulse` applies there through
    the same code path once its feature flags say so. The bridge cannot power-cycle a target on
    command today, so no `power-cycle` rung is written; the ladder is open for it and the
    capability report says plainly what the transport does and does not support. Verified during
    the bridge's own bring-up (TODO 1–3), not before.

## Shape

```
device-link/src/recovery.ts
  diagnose(error, evidence) -> Diagnosis
  Capabilities            declared ∩ available, with per-strategy verification state
  withRecovery(ctx, run, options) -> Promise<T>      the single entry point
  RecoveryEvent           diagnosis | strategy | strategy-result | retry | gave-up | capability
```

`withRecovery` runs the operation, and on a recoverable failure diagnoses it, picks an untried
strategy that the capabilities allow, runs it, and tries the operation again from the start. The
*next attempt* is the verification of the strategy that preceded it: same diagnosis again means
that strategy changed nothing and is marked failed.

## Verification

* device-link: the fake board gains a "deaf" mode (accepts writes, answers nothing) that a reset
  pulse through `setSignals` revives, so the whole ladder is exercised in tests: a board revived by
  a pulse, a board that ignores everything, a port that cannot drive signals, a declared capability
  that turns out not to work, the budget, the clock cap, and the unreadable-port stop.
* The editor: upload to a deaf board recovers by itself and says so; two failures stop with an
  error; a flash never auto-recovers.
* On the MiniTV: a deaf board recovers on scan and on upload — **still to do** (TODO 58): holding
  RTS with `-hupcl` does not stage one, because the browser's open raises both lines and releases
  the reset before the scan starts.

## As implemented (2026-09-09, same session)

* `device-link/src/recovery.ts`: `diagnose()`, `Capabilities` (declared ∩ available, verified in
  use, `summary()` for banners), `withRecovery()`, `UnrecoverableError` (carries the advice),
  `RecoveryExhaustedError` (carries what was tried). A sixth diagnosis, `other`, hands an
  operation's own error back untouched: a missing file or an oversized asset says nothing about the
  board and must never earn it a reset.
* The silence budget is a watchdog on the session's byte counter (`SerialSession.bytesReceived`,
  `cancelReads()`): an attempt that has received nothing for 1.5 s is failed as `silent`; one that
  has received bytes keeps the operation's own deadline.
* The session keeps the fatal read error that closed it (`lastError`): Chrome errors the read first
  and the operation then fails on a write, so the unreadable-port signature is read off the session.
* `Capabilities.probe()` **does not drive the lines**: on the C3, releasing DTR then RTS one after
  the other passes through the reset condition and reboots the board (measured). A USB port with
  `setSignals` is taken at its word, a refused pulse is discovered when tried and costs no budget,
  and the BLE bridge is asked whether its EN line is wired (`getBridgeInfo().featureFlags.hasEn`).
* Board manifests declare `connection.recovery: ["reset-pulse", "reacquire"]`; the descriptor the
  VM receives carries it; the editor's socket builds one `Capabilities` per board.
* The fake board plays `deaf` / `deafForever` (revived by a pulse through `setSignals`) and the fake
  port `canSignal: false` and `unreadable: true`, so the whole ladder runs in tests.

## Measured: the deaf USB port (session 10, 2026-09-10)

The user's MiniTV was "stuck" after a flash from the editor: `fuser` showed nobody on the port, the
tty was readable, the ROM banner came back after a DTR/RTS pulse, but every host write timed out and
MicroPython never printed a byte. Measured on the C3 with pyserial and esptool (the scripts are in
the session log; every step ends with `make serial-ready`):

| Sequence | Result |
|---|---|
| Clean reset with the port closed (`esptool --after hard_reset`), 2.5 s quiet, Ctrl-C | alive: `KeyboardInterrupt` at `main.py` line 16, the prompt, 512 bytes accepted |
| Reset, one byte at 0.1–0.4 s, quiet, Ctrl-C | deaf (write timeout) |
| Reset, one byte at 0.5 s or later | alive |
| Deaf board, DTR/RTS pulse (port open or reopened), 2.5 s quiet, Ctrl-C | still deaf |
| Deaf board, bootloader round trip (`esptool --before usb_reset`), then hard reset, quiet | alive |
| Image with patch 0004, one byte at 0.1–0.4 s | alive |
| Image with patch 0004 (first version), 320 bytes during boot | deaf (ring buffer full, FIFO unread) |
| Image with the final patch 0004, 320 bytes during boot | alive (Ctrl-C honoured, the rest dropped) |

Mechanism: the ESP32-C3's USB-Serial-JTAG survives a chip reset, so a packet the host sends while the
ROM or the bootloader runs stays in the peripheral's RX FIFO. MicroPython's `usb_serial_jtag_init()`
clears the receive interrupt and arms it; the packet already there never raises a new one, nothing
reads the FIFO, the peripheral NAKs every later packet, and the interrupt character can never arrive.
Only reading the FIFO clears it: the ROM in download mode (the flasher's connect), or a program at
the REPL. The stdin ring buffer (260 bytes) full while a program never reads stdin has the same
effect. The editor probed the board within milliseconds of its post-flash reset (`_flashFirmware`:
`flash()` → `_ensureSession()` → `_classifyBoard()`), which is why every flash from the editor left
the board stuck, and the recovery ladder's reset pulse followed by a resync repeated it; the
"unreadable port" found in session 9 is a different state (the tty's `VMIN`, TODO 47).

Fixes (TODO 74): firmware patch 0004 drains the FIFO at USB init and keeps Ctrl-C reachable when the
ring buffer is full; device-link's `flash()` and the `reset-pulse` strategy wait
`POST_RESET_QUIET_MS` (1.5 s, a margin over the measured 0.45 s) before anything may be written.

Proposed, not decided (they need the user):

11. **A bootloader round trip as the cure for a deaf board on an unpatched image.** The flasher's
    connect (`default_reset` into the ROM, no write, then `hard_reset` and the quiet period) is the
    only thing the browser can do that clears the FIFO. Offer it as a "Reset through the
    bootloader" rung after `reset-pulse` has changed nothing, gated on `setSignals` like the pulse.
12. **Abort pending writes before a pulse.** A write the board never accepted stays queued in the
    kernel and is delivered during the next boot, which re-arms the deafness on an unpatched image:
    the session should abort its writer (`writable.abort()`, which flushes the tty's transmit side)
    before `pulseReset`. To be measured in the tab (whether Chromium's abort reaches `tcflush`).
13. **The banner names the fix.** A board whose image predates patch 0004 (API < 1.6.1) gets the
    hint "update the firmware: this image can be left deaf by a reset" next to the update button.

## Identification deadline (as implemented, session 12)

Every exchange while identifying a board at connect time is bounded by `IDENTIFY_TIMEOUT_MS` (2.5 s;
`probe(repl, {timeoutMs})`), not by the REPL's 10 s: a MicroPython REPL answers within a fraction of
a second, and a board still printing something else after that — a vendor firmware's log, a boot
loop — keeps the silence watchdog quiet, so only this deadline ends the attempt. The ladder still
runs (resync, reset pulse), then the board is reported as `no-firmware` with the Reflash offer:
"This board does not answer like a board with MicroPython installed (…). Reflash it to use it with
this editor?". Tests: `device-link/test/probe.test.ts` (a chatty board on the virtual clock),
`scratch-vm/test/unit/util_device-link-socket.js` ("keeps printing but is not MicroPython").

## Cancelling and serialising scans (session 14, 2026-09-11)

The user's report: the serial port got stuck after the connect dialog was closed while it was
scanning, and only a page reload cleared it. Reproduced in the stuck tab over CDP before anything
was changed: the granted port was open with both streams locked, the dialog's next attempt failed
with "Failed to execute 'open' on 'SerialPort': The port is already open", and the session holding
the locks belonged to a transport nobody referenced any more (`io/serialport.js` makes a new
transport and socket per scan). What had happened: the dialog's cancel closed the socket's session
while `withRecovery` was mid-ladder; the ladder's next rung reopened the port (`reset-pulse`
reopens a closed session, `reacquire` builds a new one), the scan ended in "did not answer after 2
recovery attempts" on a port that stayed open, and the next scan could neither open nor close it.

Which browser-side technique cleared it, in the order tried (the recorded answer to the session-14
briefing §1): `vm.disconnectPeripheral(deviceId)` did nothing (the orphan is not the current
transport); `port.close()` failed with "Cannot cancel a locked stream"; finding the orphaned
`SerialSession` through DevTools' `queryObjects(SerialSession.prototype)` and calling `close()` on
it released the port at once (`port.readable === null`), after which "Try again" ran a scan to a
verdict. `port.forget()` was not needed.

Decisions (implemented the same day):

14. **A scan is cancellable, down through the ladder.** `withRecovery` takes `options.signal`
    (an `AbortSignal`). It is checked at the top of every attempt, before a strategy runs and after
    one has run; while an attempt is in flight the signal fails its pending reads through
    `session.cancelReads()`, the way the silence watchdog does. An aborted ladder rejects with the
    signal's reason and runs no strategy after it (a pulse under way completes; nothing follows).
    The session is left as it is: the caller closes it.
15. **Closing the socket cancels the scan and closes only once it has settled.** The socket keeps
    the scan in flight (`_scan`) and its `AbortController`; `close()` aborts it, waits for the scan
    and for any open in flight (the chooser may be up), then closes the session, so no rung reopens
    the port behind the closed dialog. `isOpen()` is true while a scan or an open is in flight, so
    the transport's `disconnect()` (which closes only an open socket) reaches it. A cancelled scan
    resolves quietly: no `didDiscoverPeripheral`, no verdict, no error, one `[link] identification
    cancelled` line; a port granted after the close is left unopened.
16. **One identification at a time on the port.** A second `discover` on the same socket aborts
    and waits for the first (the later one wins); a new socket's open waits for the previous
    socket's release (a module-level promise), because the transport makes a new socket per scan.
    Two ladders never interleave their pulses and prompts on one port.

Tests: `device-link/test/recovery.test.ts` (abort during the attempt, during a strategy, already
aborted), `scratch-vm/test/unit/util_device-link-socket.js` (cancel mid-scan: the port ends closed
and nothing reopens or pulses it; the dialog reopened while the last scan winds down; a second scan
on the same socket; a close while the chooser is up), Playwright `board-compatibility.spec.js`
(close the dialog during identification on a deaf fake board, connect again to the version dialog).
Not covered: a cancel that lands inside `reacquire`'s wait for the port (up to 5 s) still lets that
rung reopen the port; the close then closes it right after, so nothing leaks, but the next scan
waits those seconds.

## The ROM download mode (session 14, later the same day)

Found while chasing the AMOLED's silence: after every USB-JTAG reset the ROM printed
`rst:0x15 (USB_UART_CHIP_RESET),boot:0x2 (DOWNLOAD(USB/UART0))` and `waiting for download`, and
nothing answered the REPL. `RTC_CNTL_OPTION1_REG` (0x6000812C) read 0, so it was not a lingering
`machine.bootloader()` flag: BOOT0 (GPIO0) was low at reset, a key held or a strap tied down. The
editor reported this as "Unknown board software … did not answer after 2 recovery attempts", which
hid the cause. The user's decisions:

17. **The ROM banner is a diagnosis: `rom-download`.** The session keeps the last 2 KB it received
    (`SerialSession.recentText()`); the ladder hands the text received since the attempt began, or
    since the strategy before it began (a pulse's boot banner arrives during the quiet period), to
    `diagnose()` as `evidence.recent`; `boot:0x… (DOWNLOAD` or `waiting for download` in it is
    `rom-download`, whatever the operation threw (a lost port stays `port-gone`). Its ladder is one
    `reset-pulse`: BOOT0 is usually a momentary key, so the board is assumed released and restarted;
    decision 3 forbids a second pulse, so the same banner again ends the ladder with the diagnosis
    (`RecoveryExhaustedError.diagnosis`).
18. **The verdict names the key.** The VM's `classifyBoard` turns `rom-download` into
    `state: 'in-bootloader'` with "This board is in its ROM download mode (the BOOT0 emergency /
    reflash mode, boot:0x2): its BOOT0 key is held down or GPIO0 is tied low, so it did not start its
    firmware. The editor reset it once and it came back the same way. Release the key and try again
    to boot normally, or reflash it and then release it." (`action: retry`). The connect dialog shows
    its own step, "Board in BOOT0 reflash mode" (`data-outcome="inBootloader"`), with Back to editor,
    Try again (`connect-retry`, identifies again) and Flash / Update board (the flash works from this
    mode; only the boot after it needs the key released). The console gets `[link] the board is in
    its ROM download mode (BOOT0 held at reset)` before the pulse.

Tests: `recovery.test.ts` (`diagnose` on the banner; the ladder on `FakeBoard({romDownload:
'until-reset' | 'stuck'})`, which prints the ROM banner when the port opens and after every reset),
`util_device-link-socket.js` (both cases through the socket), `devices_board-compatibility.js` (the
verdict), Playwright `board-compatibility.spec.js` (the step, then Try again with the key released
reaches the version dialog). Not yet seen on hardware: the AMOLED's key is still down as of this
session.
