# Design: offline mode and the connect flow (session 12, agreed 2026-09-11)

The board profile and the hardware are two separate things. Picking a board only picks a profile;
hardware enters through one button.

## Decisions

1. **Offline mode.** Choosing a board in the device library closes the library and lands in the
   editor with no connection: the board's full palette, every capability badge "?" (nothing is
   verified until a board answers; the static check against the manifest still feeds the upload
   gate and the pack library), Upload disabled with "Connect a board to upload", the console
   reading "Offline", the menu bar's status button reading "Offline · Connect". Programs can be
   designed without hardware.
2. **One entry point.** The menu bar's status button opens the connection dialog. Disconnect
   returns to offline mode with the project untouched.
3. **Identification** in the dialog: scan the granted port (the chooser only when there is none),
   identify with the 2.5 s per-exchange cap (`IDENTIFY_TIMEOUT_MS`), then one of:
   - *Unknown board software* (no REPL, vanilla MicroPython, MicroPython without
     `spotpear_board.api()`): "Unknown board software. You may flash it with the Scratch
     MicroPython software to use it with this editor (API x, image y built z)" and a
     "Flash / Update board" button. The image is the selected board's. Cancel returns to the
     editor disconnected.
   - *Our firmware, unknown board id*: the id is searched in the registry (bundled boards and
     boards added from a URL). Not found: the board's info is shown with "This board is not in this
     editor's board list; it can be added from its URL on the boards page". The only button returns
     to the editor disconnected.
   - *Our firmware, another known id*: the profile switches to that board. If the project has
     unsaved changes it is offered for saving first, then a warning says the project will be
     replaced because the board changed, then a blank project loads under the detected board. A new
     unchanged project switches silently. Then the connection is dropped and re-made under the new
     profile (no chooser: the port is granted) and every check runs again.
   - *Our firmware, id matches*: the version dialog.
4. **Version dialog.** Two columns, board and editor: product name, image hash, build date, API.
   Cancel always. OK when the API majors match; "older" carries a warning line; incompatible and the
   unknown-software cases have no OK. Reflash always, labelled "Flash to latest" when the image
   hashes differ; a board newer than the editor keeps "Reflash" and shows the dates. The flash runs
   in the dialog with progress; afterwards the board is identified again and the checks rerun.
5. **Chip guard.** Before writing anything the flasher compares the ROM's chip (family, package,
   revision, as esptool-js reads them) with the manifest's `firmware.chip` and refuses a mismatch:
   "This is an ESP32-C3; the selected board needs an ESP32-S3. Select the right board and try
   again." The ROM cannot name the board (both S3 boards read as an S3 with 8 MB PSRAM), so there
   is no board chooser.
6. **Connected step.** Board information (name, version, API, transport, features) and Go to
   Editor; the same information later from a header popover.
7. **Not done.** No port-to-board memory (Chrome's Web Serial exposes only the shared USB ids);
   the silent re-scan after a reset (upload, flash, `machine.reset()`) stays as it is and never
   opens the dialog; the micro:bit update phase is replaced, not extended.
8. **The switch step offers three ways out** (session 14, the user's text after flashing the
   1.43 AMOLED image onto the 1.28 BOX by mistake, with no way back from the editor). Title: "The
   board you connected to identifies as a {detected}, but the project is set up for {selected}."
   Then the numbered descriptions, with the three buttons "1. Return to editor", "2. Switch",
   "3. Reflash" in the bottom row: (1) keep the editor's board as it is and disconnect from
   the detected board; (2) switch the editor to the detected board, a fresh project with its
   palette (the save prompt and the replace warning of decision 3 follow as before); (3) reflash
   the connected board to match the editor's board, with the warning "flashing the wrong software
   onto a board can result in permanent hardware damage; this editor cannot detect which hardware
   board is connected, confirm it visually before proceeding" (both S3 boards read as the same
   chip, decision 5 cannot tell them apart). The reflash button is disabled, with a note, while the
   selected board has no bundled image (the 1.28 BOX until TODO 20).

### The redesign (TODO 105, approved 2026-12-13)

Found at the bench on the test site: the version step was "pretty small and somewhat confusing", the up-to-date case
"terrible, cramped, unclear if there's a problem", and a flash ended on a second table and a silent fall-back to the
editor. The mock-up the user approved ("All looks good, I agree to these changes"):
https://claude.ai/artifact/PVu3zgzf5S9eACuAcr4rnn (nine states). Decisions 4 and 6 above are replaced by these.

9. **A bigger dialog.** 560 px wide (was 480); a board step grows with its content: no fixed 165 px box, no inner
   scroll bar, no page dots.
10. **The verdict comes first.** Every board step opens with a coloured round icon, a heading in that colour and one
    plain sentence: green (connected, installed), amber (update recommended, other software, not back yet), red
    (must update), blue (board newer than the editor).
11. **Versions at a glance**: one line, "Board 1.7.0 → This editor 1.9.0" with each image and build date small
    under it; the full table (Board / This editor headings above the rows) folds under **Details**.
12. **One recommended button per step**, filled purple; the others outlined; *Stay offline* as a quiet text button
    at the left when there are three.
13. **"Stay offline"** replaces "Back to editor" wherever the button leaves without connecting.
14. **Up to date (same image): no dialog.** The editor connects straight away and shows a green toast under the
    menu bar ("Connected: <board>, firmware up to date (<image>, API <api>)") that closes itself after 5 s; the
    details stay in the connection button's popover.
15. **Update recommended** (API minor behind, or another image of the same API that is not newer): *Update board*
    (primary), *Use as it is*, *Stay offline*.
16. **This board needs an update** (API major behind): uploads are blocked until it is updated; *Update board* and
    *Stay offline* only.
17. **Your board is newer than this editor** (blue, information): *Use as it is* (primary), *Install <version>*,
    *Stay offline*.
18. **Other software**: "Install SpotPear Blocks firmware" (never "the Scratch MicroPython software"); the heading
    names the 2025 firmware when the board's banner shows it ("This MiniTV runs the 2025 SpotPear firmware", with
    the note that programs saved by the 2025 editor are not kept), else "This board has other software".
19. **Installing**: one progress bar under four named stages (Download, Connect, Write, Restart), the log folded
    under *Show the log*; no buttons (a flash cannot stop half way).
20. **After installing**: "Firmware <version> installed ✓", the stages all done but Restart, "Reconnecting to the
    board…", *Stay offline*; the dialog closes by itself once the board is connected (the toast of decision 14).
21. **Not back within 20 s**: amber "The board has not come back yet", that the firmware was installed and verified,
    three steps (cable, unplug and replug, *Try again*); *Try again* finds the board among the ports Chrome already
    granted and asks for one only when there is none.
22. **The other steps take the same frame** (switch board, BOOT0, unknown board, the flash fallback, no browser):
    verdict first, one primary button, *Stay offline*.

## As implemented

* Decision 1 (this commit): `launchPeripheralConnectionFlow: false` for our boards
  (`lib/boards/catalogue.js`); the status button `data-testid="connection-status"`
  (`device-menu.jsx`); the Upload button's `data-offline` and tooltip
  (`hardware-header/spotpear-buttons.jsx`); the console's `data-testid="console-status"`;
  `offlineReport()` in `lib/spotpear-badges.js` (badges "?" while `runtime.capabilities.compatibility`
  is null, i.e. no board has answered). Playwright specs connect through the status button.
* Decisions 2–6 (session 12, same day): the connection dialog's board flow in
  `containers/connection-modal.jsx` (identification through `vm.scanForPeripheral` and the
  `BOARD_COMPATIBILITY` verdict, the outcome from `lib/connect-flow.js` `outcomeFor()`), the steps in
  `components/connection-modal/board-steps.jsx` (`data-testid="connect-outcome"` with
  `data-outcome` = `unknownSoftware` | `unknownBoard` | `switchBoard` | `version` | `flashing`; buttons
  `connect-back`, `connect-flash`, `connect-ok`, `connect-switch`, `connect-keep`, `connect-reflash`, `connect-save`,
  `connect-skip-save`, `connect-replace`), the version table (`version-board-*`, `version-editor-*`),
  the flash progress (`flash-percent`, `flash-log`; the flash is the VM's `uploadFirmwareToPeripheral`,
  the dialog follows `PERIPHERAL_UPLOAD_*` and the re-identification's verdict), the connected step's
  board table and features (`connected-board-info`). The board switch keeps the dialog mounted: it
  disconnects, requests a blank project (`requestNewProject`), waits for the editor to show a project
  again (a project load clears the device), selects the detected profile (`lib/boards/select-device.js`,
  shared with the device library) and identifies again once the profile is in. The VM verdict now carries
  `boardId`, `boardName` and `built` (`devices/board-compatibility.js`). Decision 5: `chipMatches()` and
  `ChipMismatchError` in `device-link/src/flasher.ts` — after the ROM sync and before any write the
  esptool chip name is compared with the manifest's `chip`; a mismatch resets the board back and
  throws "This is an ESP32-C3; the selected board needs an ESP32-S3. Select the right board and try
  again.", which the dialog shows on its error step. Decision 6, second half: the hardware header's
  `board-info-button` and `board-info-popover` (`components/hardware-header/board-info-popover.jsx`),
  the same version table and the feature list, only while a board is connected. Tests: `test/unit/lib/connect-flow.test.js`, Playwright `board-compatibility.spec.js`
  (offline mode, every outcome, the flash progress with a stubbed flasher, the switch with and without
  a replace warning).
* Decision 8 (session 14, same day): `SwitchBoardStep`'s `ask` stage is the numbered list
  `switch-options` (descriptions only) with the three buttons `connect-keep`, `connect-switch`,
  `connect-reflash` in the bottom row
  (`onFlash`, the same flash as the unknown-software step and the version dialog: the selected
  profile's image, then re-identification), the warning under option 3 and the "no image" note when
  `canFlash` is false. Playwright: the switch test checks the options, the new "reflash from the
  switch step" test stubs the flasher and expects the version dialog for the selected board.
* Session 16 (the user's clean-up): every step's buttons carry a glyph again (`ButtonGlyph` in
  `board-steps.jsx`): the back arrow on "Back to editor" and "1. Return to editor", the flash glyph
  (`icons/flash-chip.svg`: a chip package, no pins on top, with an arrow pointing down into its centre — the
  user's design, drawn as a 64-unit SVG so it stays sharp at the dialog's 20 px) on "Flash / Update board", "Flash to
  latest", "Reflash" and "3. Reflash", the refresh arrows on "Try again". The menu bar's "Upload Firmware"
  button is gone: the dialog is the one place a board is flashed from. "Files on device…" moved from the
  menu bar to the hardware header, next to Upload (`FilesButton` in `spotpear-buttons.jsx`,
  `data-testid="files-button"`, an icon button titled "Files on device…").

## A refused port (TODO 46; proposed 2026-12-13, waiting for the user's approval)

Today a port the operating system refuses shows Chrome's own words in the error step: "Oops, the connection
failed: Failed to open serial port." On Linux that is almost always a permission problem (the user is not in
`dialout`); on Windows and macOS it is almost always another program holding the port. The mock-up (rendered
2026-12-13) shows today's step next to the two proposed texts.

23. **The error step names the likely cause**, chosen by the browser's platform. On Linux: "This computer didn't let
    the browser open the port", the one-time udev command (`303a` is Espressif's vendor id, shared by all three
    boards), and "then unplug the board and plug it back in". Elsewhere: "The port is busy or was refused", and
    a list of what to close (another editor tab, Arduino, a serial terminal).
24. **Linux gets a "Copy command" button** next to "Try again". The command goes to the clipboard, because typing
    it is error-prone. "Help" opens the guide's "Linux: the port is refused" section, which also gives the
    `dialout` alternative.
25. **Chrome's message stays reachable** under Details (the fold-out of decision 11), for issue reports.
26. **Only "Failed to open serial port" (a `NetworkError` from `port.open`) gets this treatment.** Other errors keep
    today's text.

## The program upload dialog (TODO 125; approved at the bench 2026-12-14)

At the bench (2026-12-14) the user asked for the Upload dialog to get the same treatment as the firmware install:
today it is Scratch's terminal box of log lines with three dots under it, while the install shows named stages
and one bar (decision 19). The mock-up (`docs/private/mockups/mock-upload.png`, rendered 2026-12-14) shows the
three states: uploading, uploaded and failed.

27. **The upload dialog takes the board-step frame** (decisions 9 and 10): the verdict first ("Uploading your
    program", plain tone, an up arrow; "Keep the board plugged in. The program on the board now stays until the
    new one is written in full." — true because device-link writes `main.py.tmp` and renames it), the header
    (Help, board name, close) as today.
28. **Four named stages: Stop, Send, Check, Restart.** Each is driven by an event the upload already passes
    through: *Stop* is done when the first `enterRaw({softReset: true})` returns (the board's program stopped);
    *Send* covers the drivers, sprites and sounds the board lacks and then `main.py`; *Check* is decision 30;
    *Restart* is the rename, `exitRaw()` and the soft reset, done on `uploadSuccess`. The link socket sends a new
    `uploadStage` notification next to `uploadStdout`; the log lines stay as they are.
29. **One bar for Send**, in bytes of the file being written (drivers, costumes and sounds the board lacks, then
    `main.py`), with "Send: main.py, 3.1 of 5.2 KB" and the percentage under it. (Built per file: which assets the
    board lacks is only known as they are compared, so a total for the whole upload isn't known up front.) `files.write` already reports bytes;
    `uploadSprites` and `uploadSounds` report text only today and get a byte callback.
30. **A real check** (new): before the rename, the size of `main.py.tmp` on the board is compared with what was
    sent (one `stat`, one round trip). A mismatch fails the upload at *Check*, and the old program stays.
31. **Uploaded**: green "Program uploaded", "It is running on the board now.", all four stages done, the bar green
    with the size and time ("701 bytes in 0.4 s"), *Close (3s)* as the one primary button. A click anywhere still
    stops the countdown, as today.
32. **Failed**: red "The upload stopped", the stage under way marked with a red cross, one sentence from a short
    table of known causes (no answer, port gone, board full, timeout) that says what to do, *Close* and
    *Upload again* (primary). Anything else says "Something went wrong" and opens the log by itself.
33. **Stop upload** replaces *Abort* (outlined, during Send only); a stopped upload says "Upload stopped; the board
    restarted with its previous program" in amber.
34. **The log folds away** under "Show the log" (the fold-out of decision 19), every line as today.

## By USB cable or Bluetooth (TODO 145; mock-up approved 2026-12-16, branch `feat/ble-connect`)

The mock-up is the design canvas "Connect: USB or Bluetooth" (three artboards: the question, the Bluetooth list,
connected over Bluetooth). device-link already reaches a board three ways (Web Serial, the WebUSB polyfill, the Web
Bluetooth polyfill) and picked one by the browser's capabilities; the person could not choose.

35. **A step before identifying asks "How is the board connected?"**, with two tiles: *USB cable* ("Fastest. Also
    installs and updates the board software.") and *Bluetooth* ("No cable. Sending a program takes a few
    seconds."), the one used last marked *Last used*, and *Connect with USB cable* / *Connect with Bluetooth* as
    the primary button. The click is the user gesture the browser's port list needs.
36. **The step appears only when the answer matters**: the browser has a cable route (Web Serial or WebUSB) and
    Web Bluetooth, and the board can be reached over Bluetooth: its manifest has `ble-direct` (the AMOLED, the
    BOX), or the person turned on *Settings > Bluetooth bridge > I use a Bluetooth bridge*, which offers Bluetooth
    for every board. Elsewhere the dialog goes straight to identifying, as before, and device-link decides.
37. **The answer is remembered per board** in the browser (`spotpear.connect.<board id>.last` and `.remember`):
    with *Remember this for the <board>* ticked, the next connect skips the question. The way back is always on
    screen: over Bluetooth the identify step and the error step offer *Use the USB cable instead*; by cable they
    offer *Connect another way*, which asks again.
38. **Over Bluetooth the identify step says what to pick**: "Pick the board in the browser's list", the name starts
    with SpotPear, a bridge shows as SpotPear-Bridge, and two tips when it is not listed. *Show the list again*
    opens the list once more.
39. **A board reached straight over Bluetooth cannot be updated**: it runs only the serial service, with no reset
    lines and no bootloader to write to. The verdict carries how the board is reached (`connection`: the transport,
    and over Bluetooth `direct` or `bridge` with the device's name, from device-link `describeConnection`); with
    `direct`, *Update board* and *Reflash* are disabled, *Use as it is* leads, and an amber note says installing
    needs the USB cable. Through a bridge the update stays offered (the bridge drives the reset lines, device-link
    `chooseFlashStrategy`). The connected step names the route: "USB cable", "Bluetooth, straight to the board ·
    SpotPear-AMOLED-1C07" or "Bluetooth, through a bridge · …".
