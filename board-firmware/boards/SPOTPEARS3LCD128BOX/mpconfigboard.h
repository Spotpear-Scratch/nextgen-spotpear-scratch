// SpotPear ESP32-S3-LCD-1.28-BOX: ESP32-S3 N16R8 (16 MB flash, 8 MB octal PSRAM), GC9A01A 240x240
// round LCD over SPI, CST816 touch, ES8311 codec (speaker + microphones), micro-SD, battery, a WS2812
// LED. Pin map: README.ESP32-S3-LCD-1.28-BOX.md; decisions: docs/design-lcd-128-box.md.
#if defined(__has_include)
#if __has_include("spotpear_version.h")
#include "spotpear_version.h"
#endif
#endif
#ifndef SPOTPEAR_FW_VERSION
#define SPOTPEAR_FW_VERSION "unversioned"
#endif

#define SPOTPEAR_BOARD_ID "spotpear-s3-lcd-128-box"
#define MICROPY_HW_BOARD_NAME "Spotpear S3-1.28 LCD BOX (version " SPOTPEAR_FW_VERSION ")"
// The SpotPear ESP ABI of the native-module runtime (board-firmware/cmodules/spotpear_codal, its function-table.txt):
// os.uname().machine ends in "(SpotPear ESP ABI 1)", which tells the editor it may build MakeCode C++ for the board.
#define SPOTPEAR_ESP_ABI 1
#define MICROPY_HW_MCU_NAME "ESP32S3 (SpotPear ESP ABI 1)"
#define MICROPY_PORT_NATIVE_RELOC spotpear_native_reloc
#define MICROPY_PORT_NATIVE_RELOC_FIRST_OP (125)
#define MICROPY_PORT_SOFT_RESET_HOOK spotpear_codal_soft_reset

// Console on the USB-Serial-JTAG peripheral (USB VID 303A PID 1001), not TinyUSB CDC; the ROM
// download mode after machine.bootloader() answers on the same USB port. UART0 stays on for the
// P10 / P11 pads and the bridge.
#define MICROPY_HW_ENABLE_USBDEV            (0)
#define MICROPY_HW_USB_CDC                  (0)
#define MICROPY_HW_ESP_USB_SERIAL_JTAG      (1)
#define MICROPY_HW_ENABLE_UART_REPL         (1)

// micro-SD on SDMMC slot 1 (1-bit: CLK 17, CMD 18, D0 21), mounted at /sd by _boot.py.
#define MICROPY_HW_ENABLE_SDCARD            (1)
#define MICROPY_PY_MACHINE_I2S              (1)

// Default I2C bus: the codec bus (ES8311 0x18). The touch controller sits on I2C1 (SDA 11, SCL 7).
#define MICROPY_HW_I2C0_SCL                 (14)
#define MICROPY_HW_I2C0_SDA                 (15)

// machine.bootloader(): RTC force-download-boot flag + restart (see the C3 board for the rationale).
#define MICROPY_ESP32_USE_BOOTLOADER_RTC    (1)
#define MICROPY_BOARD_ENTER_BOOTLOADER(nargs, args) machine_bootloader_rtc()

// The LVGL binding needs the scheduler and module __init__ (lv_micropython set these in its mpconfigport.h;
// the first two are already on at the ESP32 port's feature level) and no sys.settrace.
#define MICROPY_ENABLE_SCHEDULER            (1)
#define MICROPY_MODULE_BUILTIN_INIT         (1)
#define MICROPY_PY_SYS_SETTRACE             (0)
