# spotpear_adpcm: IMA ADPCM block decoder for the boards' sound files (decisions 10 and 16 in
# docs/design-engines-and-packs.md). Pulled in by each board's mpconfigboard.cmake via
# USER_C_MODULES; the host tests use tests/fakes/spotpear_adpcm.py (the same algorithm in Python).
add_library(usermod_spotpear_adpcm INTERFACE)
target_sources(usermod_spotpear_adpcm INTERFACE ${CMAKE_CURRENT_LIST_DIR}/spotpear_adpcm.c)
target_include_directories(usermod_spotpear_adpcm INTERFACE ${CMAKE_CURRENT_LIST_DIR})
target_link_libraries(usermod INTERFACE usermod_spotpear_adpcm)
