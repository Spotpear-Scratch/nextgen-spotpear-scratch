set(IDF_TARGET esp32s3)

set(SDKCONFIG_DEFAULTS
    boards/sdkconfig.base
    boards/sdkconfig.ble
    boards/sdkconfig.240mhz
    boards/sdkconfig.spiram_quad
    boards/sdkconfig.spiram_oct
    boards/SPOTPEARS3AMOLED143/sdkconfig.board
)

set(MICROPY_FROZEN_MANIFEST ${MICROPY_BOARD_DIR}/manifest.py)

# LVGL renders native-endian RGB565; the CO5300 wants big-endian words, co5300.Display.flush()
# swaps in C (LV_COLOR_16_SWAP no longer exists in LVGL 9).
set(LV_CFLAGS -DLV_COLOR_DEPTH=16)

# The QSPI panel driver (esp_lcd_panel_io_spi in quad mode) is a user C module next to the boards.
# MICROPY_BOARD_DIR is the symlink under ports/esp32/boards, so resolve it before walking up.
get_filename_component(SPOTPEAR_BOARD_REAL_DIR ${MICROPY_BOARD_DIR} REALPATH)
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/co5300/micropython.cmake)
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_fonts/micropython.cmake)
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_stdin/micropython.cmake)
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_pdm/micropython.cmake)
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_adpcm/micropython.cmake)
# MakeCode extensions' C++ as native modules: the CODAL-shaped runtime and its function table (SpotPear ESP ABI).
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_codal/micropython.cmake)

# The LVGL binding is a user C module (lv_micropython added it in its esp32_common.cmake). It is cloned into the
# MicroPython tree's user_modules/ by `make pin`; CMAKE_SOURCE_DIR is ports/esp32 there.
list(APPEND USER_C_MODULES ${CMAKE_SOURCE_DIR}/../../user_modules/lv_binding_micropython/micropython.cmake)
# LVGL's software renderer hot path from IRAM (cmodules/spotpear_lvgl_iram): after the binding, whose targets it edits.
list(APPEND USER_C_MODULES ${SPOTPEAR_BOARD_REAL_DIR}/../../cmodules/spotpear_lvgl_iram/micropython.cmake)
