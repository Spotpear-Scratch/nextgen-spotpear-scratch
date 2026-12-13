idf_component_register(SRCS "main.c"
                            "ble_serial.c"
                            "uart_bridge.c"
                            "ctrl_lines.c"
                            "status_led.c"
                            "byte_ring.c"
                       INCLUDE_DIRS "."
                       REQUIRES bt nvs_flash esp_driver_uart esp_driver_gpio esp_timer)

target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra)
