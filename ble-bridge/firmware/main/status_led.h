/*
 * WS2812 status LED:
 *   blue breathing  advertising
 *   green           connected
 *   white flash     traffic in either direction
 *   red (latched)   overflow / UART error, cleared by the next STATUS read
 *
 * All functions are cheap flag updates; a low-priority task renders at 40 Hz.
 * With SPOTPEAR_BRIDGE_LED_ENABLE off everything compiles to no-ops.
 */
#pragma once

#include <stdbool.h>

void status_led_init(void);
void status_led_set_connected(bool connected);
void status_led_traffic(void);
void status_led_set_error(bool latched);
