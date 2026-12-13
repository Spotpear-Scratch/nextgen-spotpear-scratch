# gc9a01: 4-wire SPI panel IO for the GC9A01A 240x240 LCD of the SpotPear ESP32-S3-LCD-1.28-BOX,
# built as a MicroPython user C module on top of ESP-IDF's esp_lcd_panel_io_spi (the same shape as
# cmodules/co5300 for the AMOLED: DMA flushes, the ISR yield, the deinit finaliser). Pulled in by
# boards/SPOTPEARS3LCD128BOX/mpconfigboard.cmake via USER_C_MODULES.
add_library(usermod_gc9a01 INTERFACE)

target_sources(usermod_gc9a01 INTERFACE
    ${CMAKE_CURRENT_LIST_DIR}/gc9a01.c
)

target_include_directories(usermod_gc9a01 INTERFACE
    ${CMAKE_CURRENT_LIST_DIR}
)

if(DEFINED IDF_PATH)
    target_include_directories(usermod_gc9a01 INTERFACE ${IDF_PATH}/components/esp_lcd/include)
elseif(DEFINED ENV{IDF_PATH})
    target_include_directories(usermod_gc9a01 INTERFACE $ENV{IDF_PATH}/components/esp_lcd/include)
endif()

target_link_libraries(usermod INTERFACE usermod_gc9a01)
