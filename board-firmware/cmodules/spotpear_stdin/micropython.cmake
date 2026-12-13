# spotpear_stdin: strips masked Ctrl-C bytes out of the port's stdin ring buffer for the LVGL guard
# (modules-common/spotpear_draw.py). Pulled in by each board's mpconfigboard.cmake via USER_C_MODULES;
# the host tests use tests/fakes/spotpear_stdin.py instead.
add_library(usermod_spotpear_stdin INTERFACE)
target_sources(usermod_spotpear_stdin INTERFACE ${CMAKE_CURRENT_LIST_DIR}/spotpear_stdin.c)
target_include_directories(usermod_spotpear_stdin INTERFACE ${CMAKE_CURRENT_LIST_DIR})
target_link_libraries(usermod INTERFACE usermod_spotpear_stdin)
