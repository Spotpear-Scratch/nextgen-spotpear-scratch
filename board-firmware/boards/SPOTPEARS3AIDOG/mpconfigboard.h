// SpotPear ESP32-S3 AI Dog -- WORK IN PROGRESS, written from the pin list before the dog arrived
// (README.ESP32-S3-AI-Dog.md): ESP32-S3 (16 MB flash and 8 MB octal PSRAM assumed, TO VERIFY), a 128x64
// monochrome OLED on I2C (IO41 / IO42), four leg servos (IO17, IO13, IO18, IO14), an NS4168 I2S amplifier
// (IO7 / IO15 / IO16), the battery on IO2.
#if defined(__has_include)
#if __has_include("spotpear_version.h")
#include "spotpear_version.h"
#endif
#endif
#ifndef SPOTPEAR_FW_VERSION
#define SPOTPEAR_FW_VERSION "unversioned"
#endif

#define SPOTPEAR_BOARD_ID "spotpear-s3-ai-dog"
#define MICROPY_HW_BOARD_NAME "Spotpear S3 AI Dog (version " SPOTPEAR_FW_VERSION ")"
// The SpotPear ESP ABI of the native-module runtime (board-firmware/cmodules/spotpear_codal, its function-table.txt).
#define SPOTPEAR_ESP_ABI 1
#define MICROPY_HW_MCU_NAME "ESP32S3 (SpotPear ESP ABI 1)"
#define MICROPY_PORT_NATIVE_RELOC spotpear_native_reloc
#define MICROPY_PORT_NATIVE_RELOC_FIRST_OP (125)
#define MICROPY_PORT_SOFT_RESET_HOOK spotpear_codal_soft_reset

// Console on the USB-Serial-JTAG peripheral (USB VID 303A PID 1001), not TinyUSB CDC; the ROM download mode after
// machine.bootloader() answers on the same USB port. TO VERIFY: that the dog's USB-C goes to the S3's native USB
// (GPIO19/20) and not to a USB-UART bridge.
#define MICROPY_HW_ENABLE_USBDEV            (0)
#define MICROPY_HW_USB_CDC                  (0)
#define MICROPY_HW_ESP_USB_SERIAL_JTAG      (1)
#define MICROPY_HW_ENABLE_UART_REPL         (1)

// The NS4168 amplifier is fed through machine.I2S (TX only: no codec, no MCLK, no microphone known yet).
#define MICROPY_PY_MACHINE_I2S              (1)

// Default I2C bus: the OLED's (SDA IO41, SCL IO42 assumed; TO VERIFY on the real dog, the order may be the other way).
#define MICROPY_HW_I2C0_SCL                 (42)
#define MICROPY_HW_I2C0_SDA                 (41)

// machine.bootloader(): RTC force-download-boot flag + restart (see the C3 board for the rationale).
#define MICROPY_ESP32_USE_BOOTLOADER_RTC    (1)
#define MICROPY_BOARD_ENTER_BOOTLOADER(nargs, args) machine_bootloader_rtc()

// The LVGL binding needs the scheduler and module __init__ and no sys.settrace.
#define MICROPY_ENABLE_SCHEDULER            (1)
#define MICROPY_MODULE_BUILTIN_INIT         (1)
#define MICROPY_PY_SYS_SETTRACE             (0)
