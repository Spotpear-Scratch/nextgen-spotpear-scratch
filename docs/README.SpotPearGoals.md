
We have a project at https://spotpear-scratch.github.io/ which is implemented by git@github.com:Spotpear-Scratch/development-top.git but contains all the repositories at https://github.com/orgs/Spotpear-Scratch/repositories however development-top has the top.
Its also the dream to create a BLE-2-USB bridge for Apple iPhone and iPad devices using the ESP32-S3 devices and embedding the same concept of webusb but port in ble to allow direct control of the boards since the original USB protocol often isnt visible in some android, and nearly all iphone so the plan is to offer BLE to a middle board and then have the middle board perform the USB tasks.

There was also an earlier BLE bridge project with nothing checked in yet (a separate private repository at the time).

Also there is a polyfill https://github.com/google/web-serial-polyfill which is being used to do the BLE-2-USB (UART) bridge
Many different versions I made to test the thoery;
 1. Web-Polyfill-Serial/openblock-vm/node_modules/web-serial-polyfill/serial.ts
 2. Web-Polyfill-Serial/YYY/development-top/openblock-vm/node_modules/web-serial-polyfill/serial.ts
 3. development-top/openblock-vm/node_modules/web-serial-polyfill/serial.ts
 4. esptest/OLD/node_modules/web-serial-polyfill/serial.ts
 5. esptest/esptool-js/examples/typescript/node_modules/web-serial-polyfill/serial.ts




Taks 1;
1. BLE-2-USB bridge ESP32 firmware (ESP32 ESP32-S3 Development Board), and web technology to allow it to work in place of the existing Web-Serial used to flash the current SpotPear Board
2. Refresh all the libraries to be more modern
3. Refresh the scratch blocks to use something more modern; https://github.com/scratchfoundation/scratch-blocks exists v2.0 but is there something better we can use
3.1 Dont forget we need to generate other languages (Python for the board)
4. Create a simpler, clean, API abstracted way to add new board support
4.1 Allow pointing to external support sites to add support for additional boards (Point to a board manifest link)
4.2 Allow creating a git clone of the repo, add a new board asset link and it will show up
5. Expand the current potential for Sprites, and Audio to be written into the flash as indexible blobs
6. Expand by adding file system explorer / flash manager

NOTE 1.: Board details in folder Freenove_ESP32_S3_WROOM_Board_Lite-main
NOTE 2.: Currently supported device https://spotpear.com/wiki/ESP32-C3-desktop-trinket-Mini-TV-Portable-Pendant-LVGL-1.44inch-LCD-ST7735.html
NOTE 3.: Want to support next https://spotpear.com/wiki/ESP32-S3-N16R8-AI-DeepSeek-XiaoZhi-XiaGe-Qwen-DouBao-1.28-inch-Round-LCD-BOX-TouchScreen.html