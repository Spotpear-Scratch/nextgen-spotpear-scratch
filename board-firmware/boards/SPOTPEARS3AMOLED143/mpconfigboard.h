// SpotPear ESP32-S3 1.43" AMOLED AI development board (Waveshare ESP32-S3-Touch-AMOLED-1.43C):
// ESP32-S3-PICO-1-N8R8, CO5300 466x466 AMOLED over QSPI, CST820 touch, ES8311 + ES7210 audio,
// ETA6098 charger. Pin map: board-firmware/docs/amoled-143c-hardware.md.
#if defined(__has_include)
#if __has_include("spotpear_version.h")
#include "spotpear_version.h"
#endif
#endif
#ifndef SPOTPEAR_FW_VERSION
#define SPOTPEAR_FW_VERSION "unversioned"
#endif

#define SPOTPEAR_BOARD_ID "spotpear-s3-amoled-143"
#define MICROPY_HW_BOARD_NAME "Spotpear S3-1.43 AMOLED (version " SPOTPEAR_FW_VERSION ")"
// The SpotPear ESP ABI of the native-module runtime (board-firmware/cmodules/spotpear_codal, its function-table.txt):
// os.uname().machine ends in "(SpotPear ESP ABI 1)", which tells the editor it may build MakeCode C++ for the board.
#define SPOTPEAR_ESP_ABI 1
#define MICROPY_HW_MCU_NAME "ESP32S3 (SpotPear ESP ABI 1)"
#define MICROPY_PORT_NATIVE_RELOC spotpear_native_reloc
#define MICROPY_PORT_NATIVE_RELOC_FIRST_OP (125)
#define MICROPY_PORT_SOFT_RESET_HOOK spotpear_codal_soft_reset

// Console on the USB-Serial-JTAG peripheral (USB VID 303A PID 1001, the same PNP id the editor
// filters on for the C3), not TinyUSB CDC. The ROM download mode after machine.bootloader() then
// answers on the same USB port. The UART0 REPL stays on for the exposed UART pads / the bridge.
#define MICROPY_HW_ENABLE_USBDEV            (0)
#define MICROPY_HW_USB_CDC                  (0)
#define MICROPY_HW_ESP_USB_SERIAL_JTAG      (1)
#define MICROPY_HW_ENABLE_UART_REPL         (1)

#define MICROPY_HW_ENABLE_SDCARD            (0)
#define MICROPY_PY_MACHINE_I2S              (1)

// Default I2C bus shared by CST820 (0x15), ES8311 (0x18) and ES7210 (0x40).
#define MICROPY_HW_I2C0_SCL                 (48)
#define MICROPY_HW_I2C0_SDA                 (47)

// machine.bootloader(): RTC force-download-boot flag + restart (see the C3 board for the rationale).
#define MICROPY_ESP32_USE_BOOTLOADER_RTC    (1)
#define MICROPY_BOARD_ENTER_BOOTLOADER(nargs, args) machine_bootloader_rtc()

// The LVGL binding needs the scheduler and module __init__ (lv_micropython set these in its mpconfigport.h;
// the first two are already on at the ESP32 port's feature level) and no sys.settrace.
#define MICROPY_ENABLE_SCHEDULER            (1)
#define MICROPY_MODULE_BUILTIN_INIT         (1)
#define MICROPY_PY_SYS_SETTRACE             (0)
