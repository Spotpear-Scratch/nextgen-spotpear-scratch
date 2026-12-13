<!-- The source of this page is docs/guide/Home.md in Spotpear-Scratch/nextgen-spotpear-scratch; each release copies
     it into the wiki. Edit it there (a pull request), not in the wiki. -->
_[Edit this page](https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/edit/main/docs/guide/Home.md)_

# SpotPear Blocks

SpotPear Blocks is a block editor, based on Scratch, for SpotPear's small ESP32 boards. You snap blocks together
in your web browser, press **Upload**, and the program runs on the board: it draws on the board's screen, reacts
to its buttons and touch, plays sounds, blinks its LED and talks to other boards by radio.

It works with three boards (see [Boards](Boards)): the **C3 MiniTV** keychain, the round **1.28 BOX** and the
round **1.43 AMOLED**.

## What you need

- One of the boards and a USB cable that carries data (some charging cables do not). The C3 MiniTV has a
  USB Micro-B socket; the BOX and the AMOLED have USB-C.
- A computer with **Chrome, Edge or Opera** (Windows, macOS, Linux or ChromeOS), or **Chrome on Android**. These
  browsers can talk to USB serial devices (Web Serial). Firefox and Safari cannot: you can build projects there,
  but not upload them.
- On Linux, your user needs access to serial ports (see **Linux: the port is refused** below).

## Getting started

1. Open **https://spotpear-scratch.github.io/**.
2. Click **No device selected** in the menu bar and pick your board's picture.
3. The connect dialog opens. Plug the board in, click **Connect** and choose its port in the browser's list (an
   ESP32 board shows up as *USB JTAG/serial debug unit*).
4. The dialog checks the software on the board. A new board, or one with older software, is offered an
   **update**: accept it and wait for the progress bar. The board restarts by itself afterwards.
5. Drag blocks from the palette into the middle: start with **when program starts** (Events), then, for example,
   a drawing block from **Display**.
6. Press **Upload**. The program is sent to the board and starts at once; it also starts every time the board
   is switched on.

The code panel on the right shows the Python your blocks make, as you build.

## Your project

Save with **File › Save to your computer** (a `.sb3` file) and open it again with **File › Load from your
computer**. Projects made with the 2025 editor of this site (`.ob` files) open too: they are converted to the
current blocks as they load.

Costumes, backdrops and sounds of the project travel to the board with the program. **Files on device** (next to
Upload) lists what is stored on the board and lets you upload or delete files.

## When something goes wrong

- **The board does not appear in the browser's list.** Try another cable or USB port. Unplug the board, wait a
  few seconds, plug it in again and click **Refresh** in the dialog. Only one program can use the port at a time:
  close other editors or serial terminals.
- **The board stops answering after an upload.** Press the board's reset button; the editor reconnects. If a
  program keeps the board too busy, the connect dialog offers a **reflash**, which restores the board's software
  (your program is removed).
- **The board will not start at all.** The connect dialog can flash a board in its ROM download mode: hold the
  board's BOOT button while you plug it in, then choose **Flash** in the dialog.
- **Linux: the port is refused** ("Failed to open serial port", the board shows in the list but never
  connects). Your user has no access to the port. Either let everyone use SpotPear boards' ports, which needs no
  new login and survives unplugging:

  ```
  echo 'SUBSYSTEM=="tty", ATTRS{idVendor}=="303a", MODE="0666"' | sudo tee /etc/udev/rules.d/99-spotpear.rules
  sudo udevadm control --reload-rules && sudo udevadm trigger
  ```

  or add yourself to the serial group with `sudo usermod -aG dialout $USER` and log out and in again. `303a` is
  Espressif's USB vendor id, which all three boards use.
- **Upload is greyed out.** The tooltip says why: no board connected, a browser without Web Serial, or a block
  that names something the board does not have (a red ✗ on the block explains it, for instance a pin the board
  lacks).

Still stuck? [Open an issue](https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/issues/new/choose) with
your board, your browser and what you see.

## Also

- [Programming in Python](Programming-in-Python): the board runs MicroPython; you can program it directly.
- [For teachers and makers](https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch): the source of the
  editor, the board software and the BLE bridge.

SpotPear Blocks is based on Scratch and is not affiliated with the Scratch Foundation or with Spotpear.
