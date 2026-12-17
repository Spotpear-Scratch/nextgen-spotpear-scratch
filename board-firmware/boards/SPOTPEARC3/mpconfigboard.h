// Spotpear C3-1.44 MiniTV (ESP32-C3, ST7735 128x128, two buttons, LED on GPIO11).
//
// The version string is generated into spotpear_version.h by `make version-SPOTPEARC3` (from
// `git rev-parse --short=10 HEAD` of this repository). The editor compares the "(version X)"
// part of os.uname().machine with firmware.json to decide whether to offer a firmware update.
#if defined(__has_include)
#if __has_include("spotpear_version.h")
#include "spotpear_version.h"
#endif
#endif
#ifndef SPOTPEAR_FW_VERSION
#define SPOTPEAR_FW_VERSION "unversioned"
#endif

#define SPOTPEAR_BOARD_ID "spotpear-c3-minitv-144"
#define MICROPY_HW_BOARD_NAME "Spotpear C3-1.44 MiniTV (version " SPOTPEAR_FW_VERSION ")"
// The SpotPear ESP ABI of the native-module runtime (board-firmware/cmodules/spotpear_codal, its function-table.txt):
// os.uname().machine ends in "(SpotPear ESP ABI 1)", which tells the editor it may build MakeCode C++ for the board.
#define SPOTPEAR_ESP_ABI 1
#define MICROPY_HW_MCU_NAME "ESP32C3 (SpotPear ESP ABI 1)"
#define MICROPY_PORT_NATIVE_RELOC spotpear_native_reloc
#define MICROPY_PORT_NATIVE_RELOC_FIRST_OP (125)
#define MICROPY_PORT_SOFT_RESET_HOOK spotpear_codal_soft_reset

#define MICROPY_HW_ENABLE_SDCARD            (0)
#define MICROPY_PY_MACHINE_I2S              (0)

// Bootloader entry without EN/BOOT wires: machine.bootloader() sets the RTC force-download-boot
// flag and restarts, so the ROM waits for esptool on UART0 / USB-Serial-JTAG. MicroPython 1.24.1
// already defaults these two macros for the C3/S3 in ports/esp32/mpconfigport.h; they are
// repeated here so the board keeps the hook even if the port default changes. Both are required:
// MICROPY_ESP32_USE_BOOTLOADER_RTC compiles machine_bootloader_rtc() in modmachine.c.
#define MICROPY_ESP32_USE_BOOTLOADER_RTC    (1)
#define MICROPY_BOARD_ENTER_BOOTLOADER(nargs, args) machine_bootloader_rtc()

// LCD : ST7735 : https://github.com/Spotpear/ESP32C3_1.44inch/blob/main/miniapp/TFT_eSPI/User_Setup.h
// TFT_MOSI 4, TFT_SCLK 3, TFT_CS 2, TFT_DC 0, TFT_RST 5 (driven from modules/spotpear.py)

// The LVGL binding needs the scheduler and module __init__ (lv_micropython set these in its mpconfigport.h;
// the first two are already on at the ESP32 port's feature level) and no sys.settrace.
#define MICROPY_ENABLE_SCHEDULER            (1)
#define MICROPY_MODULE_BUILTIN_INIT         (1)
#define MICROPY_PY_SYS_SETTRACE             (0)
