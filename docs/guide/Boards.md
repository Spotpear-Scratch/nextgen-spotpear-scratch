<!-- The source of this page is docs/guide/Boards.md in Spotpear-Scratch/nextgen-spotpear-scratch. -->
_[Edit this page](https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/edit/main/docs/guide/Boards.md)_

# Boards

The SpotPear boards run SpotPear's MicroPython software; the editor installs and updates it from the connect
dialog.
The block palette changes with the board: each one shows the categories of what it has.

## C3 MiniTV (SpotPear C3-1.44)

The keychain with a square 1.44" screen.

- ESP32-C3, a 128 × 128 colour screen, two buttons (K1, K2), an LED.
- Five pins on its header: IO1, IO6, IO7, IO20, IO21 (digital, PWM; IO1 reads analog).
- Wi-Fi, Bluetooth, and ESP-NOW radio between boards.
- Blocks: Pins, Engines (I2C, UART, SPI, PWM, buzzer), Timers, Display, Sprites, Sound (a buzzer on a pin),
  Sensor (the buttons), Wireless, Console.

## 1.28 BOX (SpotPear S3-1.28 LCD BOX)

A round box with a 1.28" touch screen.

- ESP32-S3 (16 MB flash, 8 MB PSRAM), a 240 × 240 round touch screen, a speaker and microphones, a micro-SD slot,
  a battery, one button, an LED.
- Seven pins: P14, P9, TX, RX, P13, P11, P10.
- Wi-Fi, Bluetooth, ESP-NOW.
- Blocks: Pins, Engines, Display, Sprites, Animation, Touch (taps and gestures), Sensors, Sound, Sound files,
  Microphone, Power (battery), Board, Timers, Console.

## 1.43 AMOLED (SpotPear S3-1.43 AMOLED)

A round 1.43" AMOLED touch screen.

- ESP32-S3, a 466 × 466 round AMOLED touch screen, a speaker and microphones, a battery, one button, an LED.
- No user pins.
- Wi-Fi, Bluetooth, ESP-NOW.
- Blocks: Display, Sprites, Animation, Touch, Sensors, Sound, Sound files, Microphone, Power, Board, Timers,
  Console.

## AI Dog (SpotPear ESP32-S3 AI Dog), work in progress

A small robot dog with four legs and an OLED face. Its support was written before the dog could be tried: the
device library labels it "Work in progress", and there is no firmware for it in the editor yet.

- ESP32-S3, a 128 × 64 one-colour OLED screen, four leg servos, a speaker, a battery, the BOOT button.
- No user pins.
- Wi-Fi, Bluetooth, ESP-NOW.
- The screen has one colour: drawings in a colour light its pixels, black and very dark colours leave them off,
  and costumes and backdrops are turned into black and white dots.
- Blocks: Display, Sprites, Animation, Legs (poses, walking, waving, each leg's angle), Sound, Sound files,
  Power, Board, Timers, Console.

## BBC micro:bit (V1 and V2)

The pocket-sized board with 25 LEDs. It runs the micro:bit's own MicroPython. The editor connects to the board,
sees whether it is a V1 or a V2, and uploads your program.

- **A board without MicroPython**: the connect window says "This board does not run MicroPython" and offers
  **Install MicroPython**. The browser then shows a second list, of USB devices: choose the micro:bit (it may
  be listed as "BBC micro:bit CMSIS-DAP" or "DAPLink"). The install takes about half a minute, the board
  restarts, and the editor connects. This needs Chrome or Edge.
- **If that does not work**, the window gives you one file to download. Copy it onto the drive the board shows
  on your computer (`MICROBIT`), wait until the board restarts, and connect again. The same file suits V1 and
  V2.
- The MicroPython is the official one, unchanged: v1.1.1 for V1, v2.1.2 for V2. A board that already has
  another release of it is used as it is. Installing empties the board: the program on it is removed.

- The program is all the board can hold: about 20 KB, and no packs with drivers, sprites or sounds.
- The compass block asks you to tilt the board until the display is full the first time it runs.

- nRF52833 (V2) or nRF51822 (V1), a 5 × 5 LED display, two buttons (A, B), an accelerometer and a compass, radio
  between boards; V2 adds a microphone, a speaker and a touch logo.
- Pins P0 to P16, P19 and P20 on the edge connector. Some are used by the board itself (the LED display, the
  buttons, SPI, I2C), and not the same ones on V1 and V2: choose **V1** or **V2** in the bar above the code,
  and every pin menu says what each pin is used for on your board, for example "P3 (LED Col 3)".
- With V1 chosen, the blocks that need the microphone, the touch logo or the volume control are marked ✗.
- Blocks: Pins, Display, Sensor, Sound, Wireless, Console.

## Demo projects

Each board has demo projects, one per category, in the editor's source:
`openblocks/packages/spotpear-boards/boards/<board>/demos/` (a `README.md` there says what each one shows).
