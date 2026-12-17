# spotpear_lvgl_iram: runs LVGL's software renderer hot path from IRAM on the ESP32-S3 boards.
#
# The S3 executes flash code through a 32 KB instruction cache, which is shared with MicroPython,
# the IDF and the rest of LVGL. How well the renderer fits in it depends on where the linker happens
# to put things: the same source rendered the 24-widget test 3.4 ms slower with ESP-IDF 5.5.7 than
# with 5.5.1, and 1 KB of padding elsewhere moved it by 1.7 ms. Running the files below from IRAM
# takes them out of that lottery and makes rendering faster than either.
#
# ESP-IDF places code in IRAM through linker fragments, which name objects inside archives. The
# binding gives LVGL to the build as interface sources, which end up both as loose objects of
# micropython.elf (the copies that are linked) and inside libmain.a. Here the listed files are
# taken out of the interface sources and given to the main component only, so they are linked
# from libmain.a, where linker.lf can place them.
#
# Include it after the LVGL binding in USER_C_MODULES (it edits the binding's lvgl_interface target).
# Cost: about 20 KB of internal RAM (IRAM comes out of the same SRAM as the IDF heap).

set(SPOTPEAR_LVGL_IRAM_FILES
    draw/sw/blend/lv_draw_sw_blend.c
    draw/sw/blend/lv_draw_sw_blend_to_rgb565.c
    draw/sw/lv_draw_sw.c
    draw/sw/lv_draw_sw_arc.c
    draw/sw/lv_draw_sw_border.c
    draw/sw/lv_draw_sw_fill.c
    draw/sw/lv_draw_sw_letter.c
    draw/sw/lv_draw_sw_mask.c
    draw/sw/lv_draw_sw_mask_rect.c
    font/lv_font.c
    font/lv_font_fmt_txt.c
    misc/lv_area.c
    stdlib/builtin/lv_string_builtin.c
)

if(NOT TARGET lvgl_interface)
    message(FATAL_ERROR "spotpear_lvgl_iram: include it after the LVGL binding in USER_C_MODULES")
endif()

get_target_property(_spotpear_lv_srcs lvgl_interface INTERFACE_SOURCES)
set(_spotpear_lv_hot)
foreach(_f ${SPOTPEAR_LVGL_IRAM_FILES})
    set(_hit)
    foreach(_s ${_spotpear_lv_srcs})
        if(_s MATCHES "/lvgl/src/${_f}$")
            set(_hit ${_s})
        endif()
    endforeach()
    if(NOT _hit)
        message(FATAL_ERROR "spotpear_lvgl_iram: ${_f} is not among LVGL's sources")
    endif()
    list(REMOVE_ITEM _spotpear_lv_srcs ${_hit})
    list(APPEND _spotpear_lv_hot ${_hit})
endforeach()
set_property(TARGET lvgl_interface PROPERTY INTERFACE_SOURCES ${_spotpear_lv_srcs})
set(SPOTPEAR_LVGL_IRAM_SOURCES ${_spotpear_lv_hot})

# The main component target (MICROPY_TARGET) only exists once esp32_common.cmake has registered it,
# after the user modules are read: add the sources to it at the end of the directory.
function(spotpear_lvgl_iram_add_sources)
    target_sources(${MICROPY_TARGET} PRIVATE ${SPOTPEAR_LVGL_IRAM_SOURCES})
endfunction()
cmake_language(DEFER CALL spotpear_lvgl_iram_add_sources)

list(APPEND MICROPY_USER_LDFRAGMENTS ${CMAKE_CURRENT_LIST_DIR}/linker.lf)
