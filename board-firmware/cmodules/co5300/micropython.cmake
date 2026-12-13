# co5300: QSPI AMOLED panel IO for the SpotPear S3 AMOLED 1.43 board, built as a MicroPython
# user C module on top of ESP-IDF's esp_lcd_panel_io_spi (quad mode). Pulled in by
# boards/SPOTPEARS3AMOLED143/mpconfigboard.cmake via USER_C_MODULES.
add_library(usermod_co5300 INTERFACE)

target_sources(usermod_co5300 INTERFACE
    ${CMAKE_CURRENT_LIST_DIR}/co5300.c
)

target_include_directories(usermod_co5300 INTERFACE
    ${CMAKE_CURRENT_LIST_DIR}
)

# esp_lcd is part of every ESP-IDF 5.2 build (ports/esp32 does not restrict COMPONENTS), and
# esp32_common.cmake gathers the include directories of all resolved components onto the
# MicroPython target. The explicit path below keeps the qstr preprocessing step working even
# when that gathering runs after the usermod sources are scanned.
if(DEFINED IDF_PATH)
    target_include_directories(usermod_co5300 INTERFACE ${IDF_PATH}/components/esp_lcd/include)
elseif(DEFINED ENV{IDF_PATH})
    target_include_directories(usermod_co5300 INTERFACE $ENV{IDF_PATH}/components/esp_lcd/include)
endif()

target_link_libraries(usermod INTERFACE usermod_co5300)
