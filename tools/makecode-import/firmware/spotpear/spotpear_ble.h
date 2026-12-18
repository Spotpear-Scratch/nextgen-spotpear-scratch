// SpotPear micro:bit firmware, spotpear-ble build: CODAL's Bluetooth started on demand
// (spotpear_ble.cpp), the `spotpear_ble` test module (spotpear_modble.c), and the flash writes
// of MicroPython's filesystem, which go through the SoftDevice while Bluetooth runs.
//
// The radio and Bluetooth share the RADIO peripheral: the first one used keeps it until reset.
//
// SPDX-License-Identifier: MIT
#ifndef SPOTPEAR_BLE_H
#define SPOTPEAR_BLE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// Results of spotpear_ble_start.
#define SPOTPEAR_BLE_OK         (0)
#define SPOTPEAR_BLE_RADIO_USED (1) // MicroPython's radio was turned on since reset
#define SPOTPEAR_BLE_FAILED     (2) // the SoftDevice did not start

// Set by drv_radio.c when MicroPython's radio is turned on.
extern bool spotpear_radio_used;

// main.cpp: keeps CODAL's RADIO vector before MicroPython's radio handler replaces it.
void spotpear_ble_boot(void);

// Starts the SoftDevice, CODAL's Bluetooth services and advertising, then the UART service.
int spotpear_ble_start(void);
bool spotpear_ble_running(void);
bool spotpear_ble_connected(void);
// Queues bytes for the UART service's TX characteristic: the number queued (0 when its buffer is
// full), or -1 when no peer is connected and subscribed.
int spotpear_ble_uart_write(const uint8_t *buf, size_t len);
// Reads the bytes received so far, up to len, without waiting: the number read.
int spotpear_ble_uart_read(uint8_t *buf, size_t len);
// Security modes (CODAL's MICROBIT_BLE_SECURITY_MODE values, MakeCode's three choices).
#define SPOTPEAR_BLE_OPEN       (1) // no pairing required: anyone can connect, no encryption
#define SPOTPEAR_BLE_JUST_WORKS (2) // pairing without a key; only bonded devices connect
#define SPOTPEAR_BLE_PASSKEY    (3) // pairing with the 6-digit key the LEDs show; bonded only

// The mode stored for the next start and pairing mode (0: none stored, the build's default).
int spotpear_ble_stored_security(void);
// Stores the mode (0 removes it).
void spotpear_ble_store_security(int mode);
// The mode Bluetooth runs with (or would start with, before it is started).
int spotpear_ble_security(void);
// The digits of the last passkey pairing ("" before one), also printed on the serial port.
const char *spotpear_ble_passkey(void);

// Restarts into CODAL's pairing mode, as holding A+B at reset does.
void spotpear_ble_pairing_mode(void);
// The number of bonded devices, or -1 when Bluetooth is not running.
int spotpear_ble_bonds(void);
// Starts deleting every bond (finishes in the background); false when Bluetooth is not running.
bool spotpear_ble_erase_bonds(void);
// CODAL's heap: total, used and free bytes and the largest free block.
void spotpear_ble_heap(uint32_t stats[4]);

// MicroPython's filesystem (microbitfs.c) writes flash with these: through the SoftDevice when it
// is enabled, otherwise through the NVMC.
void spotpear_flash_page_erase(uint32_t page_addr);
void spotpear_flash_write_byte(uint32_t addr, uint8_t value);
void spotpear_flash_write_bytes(uint32_t addr, const uint8_t *src, uint32_t len);

#ifdef __cplusplus
}
#endif

#endif // SPOTPEAR_BLE_H
