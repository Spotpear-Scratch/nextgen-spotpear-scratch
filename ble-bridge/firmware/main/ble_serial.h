/*
 * SpotPear BLE Serial profile v1 (docs/ble-serial-profile-v1.md) plus the
 * Nordic UART Service, both on the target UART. NimBLE GATT server.
 */
#pragma once

#include "esp_err.h"

/* Brings up NimBLE, registers the services and starts advertising once the
 * host has synced. uart_bridge_init() and ctrl_lines_init() must have run. */
esp_err_t ble_serial_init(void);
