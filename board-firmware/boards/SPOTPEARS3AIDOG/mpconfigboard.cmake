set(IDF_TARGET esp32s3)

# WORK IN PROGRESS (README.ESP32-S3-AI-Dog.md): 16 MB flash and 8 MB octal PSRAM are assumed like the S3 BOX
# (an N16R8 module). TO VERIFY on the real dog: esptool flash_id and the PSRAM line of the vendor firmware's boot log.
set(SDKCONFIG_DEFAULTS
    boards/sdkconfig.base
    boards/sdkconfig.ble
    boards/sdkconfig.240mhz
    boards/sdkconfig.spiram_quad
    boards/sdkconfig.spiram_oct
    boards/SPOTPEARS3AIDOG/sdkconfig.board
)

set(MICROPY_FROZEN_MANIFEST ${MICROPY_BOARD_DIR}/manifest.py)

# LVGL renders RGB565 into a full-frame buffer; oled.py thresholds each flushed area to 1 bit (framebuf, in C) and
# writes the OLED's pages over I2C. No panel C module: the OLED is small enough for machine.I2C.
set(LV_CFLAGS -DLV_COLOR_DEPTH=16)

# MICROPY_BOARD_DIR is the symlink under ports/esp32/boards: resolve it first.
get_filename_component(SPOTPEAR_BOARD_REAL_DIR ${MICROPY_BOARD_DIR} REALPATH)
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_fonts/micropython.cmake)
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_stdin/micropython.cmake)
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_pdm/micropython.cmake)
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_adpcm/micropython.cmake)
# MakeCode extensions' C++ as native modules: the CODAL-shaped runtime and its function table (SpotPear ESP ABI).
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_codal/micropython.cmake)

# The LVGL binding is a user C module, cloned into the MicroPython tree's user_modules/ by `make pin`.
list(APPEND USER_C_MODULES ${CMAKE_SOURCE_DIR}/../../user_modules/lv_binding_micropython/micropython.cmake)
# LVGL's software renderer hot path from IRAM (cmodules/spotpear_lvgl_iram): after the binding, whose targets it edits.
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_lvgl_iram/micropython.cmake)
