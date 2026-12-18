# spotpear_codal: the CODAL-shaped runtime for MakeCode extension modules on the ESP32 boards (README.md,
# "MakeCode C++ on the ESP32 boards"): the function table and its relocation ops (patch 0007), the `spotpear_abi`
# module, CODAL's API over ESP-IDF and machine (spotpear_codal.c) and MakeCode's runtime helpers (pxt_esp.cpp,
# compiled against MakeCode's own pxt.h, and spotpear_pxtmp.c). Pulled in by each board's mpconfigboard.cmake via
# USER_C_MODULES; the board's mpconfigboard.h sets SPOTPEAR_ESP_ABI and the relocation and soft-reset hooks.
set(SPOTPEAR_CODAL_DIR ${CMAKE_CURRENT_LIST_DIR})
# The compatibility layer shared with the micro:bit (board-firmware/compat): headers both families compile, and the
# ESP32 back end's headers and firmware sources (CODAL's radio API).
get_filename_component(SPOTPEAR_COMPAT_DIR ${CMAKE_CURRENT_LIST_DIR}/../../compat ABSOLUTE)
# MakeCode's pxt.h and the headers it includes, downloaded at pinned commits by `make pxt-headers`.
get_filename_component(SPOTPEAR_PXT_HEADERS ${CMAKE_CURRENT_LIST_DIR}/../../../.tools/pxt-headers ABSOLUTE)
if(NOT EXISTS ${SPOTPEAR_PXT_HEADERS}/pxt.h)
    message(FATAL_ERROR "spotpear_codal: ${SPOTPEAR_PXT_HEADERS}/pxt.h is missing: run `make pxt-headers` in board-firmware")
endif()

# The function table: function-table.txt -> spotpear_table.{h,c}. Written at configure time, so the files exist when
# the sources are scanned for qstrs, and again by the build when the list changes. (Not a configure dependency: a
# reconfigure empties the LVGL binding's generated lv_mp.c, which then links without the lvgl module.)
set(SPOTPEAR_TABLE_DIR ${CMAKE_BINARY_DIR}/spotpear_codal)
set(SPOTPEAR_TABLE_TOOL ${CMAKE_CURRENT_LIST_DIR}/../../../tools/makecode-import/firmware/function-table.py)
file(MAKE_DIRECTORY ${SPOTPEAR_TABLE_DIR})
find_program(SPOTPEAR_PYTHON NAMES python3 python REQUIRED)
set(SPOTPEAR_TABLE_GEN ${SPOTPEAR_PYTHON} -I ${SPOTPEAR_TABLE_TOOL} gen ${SPOTPEAR_CODAL_DIR}/function-table.txt
    ${SPOTPEAR_TABLE_DIR})
execute_process(COMMAND ${SPOTPEAR_TABLE_GEN} RESULT_VARIABLE SPOTPEAR_TABLE_RESULT)
if(NOT SPOTPEAR_TABLE_RESULT EQUAL 0)
    message(FATAL_ERROR "spotpear_codal: function-table.py gen failed")
endif()
add_custom_command(
    OUTPUT ${SPOTPEAR_TABLE_DIR}/spotpear_table.c ${SPOTPEAR_TABLE_DIR}/spotpear_table.h
    COMMAND ${SPOTPEAR_TABLE_GEN}
    DEPENDS ${SPOTPEAR_CODAL_DIR}/function-table.txt ${SPOTPEAR_TABLE_TOOL}
    VERBATIM)

add_library(usermod_spotpear_codal INTERFACE)
target_sources(usermod_spotpear_codal INTERFACE
    ${SPOTPEAR_CODAL_DIR}/spotpear_abi.c
    ${SPOTPEAR_CODAL_DIR}/spotpear_codal.c
    ${SPOTPEAR_CODAL_DIR}/spotpear_display.cpp
    ${SPOTPEAR_CODAL_DIR}/spotpear_buttons.c
    ${SPOTPEAR_CODAL_DIR}/spotpear_pxtmp.c
    ${SPOTPEAR_CODAL_DIR}/pxt_esp.cpp
    ${SPOTPEAR_TABLE_DIR}/spotpear_table.c
    ${SPOTPEAR_COMPAT_DIR}/backends/esp32/spotpear_radio.c
    ${SPOTPEAR_COMPAT_DIR}/backends/esp32/spotpear_radio_objects.cpp
    ${SPOTPEAR_COMPAT_DIR}/backends/esp32/spotpear_ble.c
)
target_include_directories(usermod_spotpear_codal INTERFACE
    ${SPOTPEAR_CODAL_DIR}
    ${SPOTPEAR_TABLE_DIR}
    ${SPOTPEAR_CODAL_DIR}/include
    ${SPOTPEAR_COMPAT_DIR}/backends/esp32/include
    ${SPOTPEAR_COMPAT_DIR}/include
    ${SPOTPEAR_PXT_HEADERS}
)
target_link_libraries(usermod INTERFACE usermod_spotpear_codal)
