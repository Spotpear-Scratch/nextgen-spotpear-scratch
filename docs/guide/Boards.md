<!-- The source of this page is docs/guide/Boards.md in Spotpear-Scratch/nextgen-spotpear-scratch. -->
_[Edit this page](https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch/edit/main/docs/guide/Boards.md)_

# Boards

Every board runs SpotPear's MicroPython software; the editor installs and updates it from the connect dialog.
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

## Demo projects

Each board has demo projects, one per category, in the editor's source:
`openblocks/packages/spotpear-boards/boards/<board>/demos/` (a `README.md` there says what each one shows).
