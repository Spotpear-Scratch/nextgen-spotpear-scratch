set(IDF_TARGET esp32s3)

set(SDKCONFIG_DEFAULTS
    boards/sdkconfig.base
    ${SDKCONFIG_IDF_VERSION_SPECIFIC}
    boards/sdkconfig.ble
    boards/sdkconfig.240mhz
    boards/sdkconfig.spiram_sx
    boards/sdkconfig.spiram_oct
    boards/SPOTPEARS3LCD128BOX/sdkconfig.board
)

set(MICROPY_FROZEN_MANIFEST ${MICROPY_BOARD_DIR}/manifest.py)

# LVGL renders native-endian RGB565; the GC9A01 wants big-endian words, gc9a01.Display.flush()
# swaps in C (LV_COLOR_16_SWAP no longer exists in LVGL 9).
set(LV_CFLAGS -DLV_COLOR_DEPTH=16)

# The SPI panel driver (esp_lcd_panel_io_spi) is a user C module next to the boards, like the
# AMOLED's co5300. MICROPY_BOARD_DIR is the symlink under ports/esp32/boards: resolve it first.
get_filename_component(SPOTPEAR_BOARD_REAL_DIR ${MICROPY_BOARD_DIR} REALPATH)
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/gc9a01/micropython.cmake)
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_fonts/micropython.cmake)
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_stdin/micropython.cmake)
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_pdm/micropython.cmake)
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_adpcm/micropython.cmake)
