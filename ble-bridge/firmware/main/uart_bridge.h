/*
 * Target-side UART with two 16 KB rings in between it and the BLE side.
 *
 *   target TX  -> UART RX task -> rx ring -> (ble_serial pump)  -> RXD notifications
 *   TXD writes -> tx ring      -> UART TX task -> uart_write_bytes -> target RX
 *
 * The UART tasks never call into NimBLE; they only touch the rings and fire the
 * callbacks below (short, non-blocking, may run from the esp_timer task too).
 */
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"

typedef struct {
    uint32_t baud;       /* 300..3000000 */
    uint8_t stop_bits;   /* USB CDC bCharFormat: 0 = 1, 1 = 1.5, 2 = 2 */
    uint8_t parity;      /* USB CDC bParityType: 0 none, 1 odd, 2 even, 3 mark, 4 space */
    uint8_t data_bits;   /* 5..8 */
    uint8_t flow;        /* 0 none, 1 hardware RTS/CTS */
} uart_line_coding_t;

typedef struct {
    /* Bytes were appended to the rx ring (UART RX task). */
    void (*rx_available)(void *ctx);
    /* n bytes left the tx ring for the UART (UART TX task). */
    void (*tx_drained)(void *ctx, size_t n);
    /* Sticky STATUS bits to raise: RX_OVERFLOW / UART_ERROR (UART RX task). */
    void (*uart_error)(void *ctx, uint8_t status_bits);
    /* TARGET_LINK_UP changed (UART RX task or esp_timer task). */
    void (*link_up_changed)(void *ctx, bool up);
} uart_bridge_callbacks_t;

esp_err_t uart_bridge_init(void);
void uart_bridge_register(const uart_bridge_callbacks_t *cb, void *ctx);

/* rx ring (target -> host) */
size_t uart_bridge_rx_available(void);
size_t uart_bridge_rx_peek(uint8_t *dst, size_t n);
size_t uart_bridge_rx_skip(size_t n);
size_t uart_bridge_rx_ring_size(void);

/* tx ring (host -> target) */
size_t uart_bridge_tx_free(void);
size_t uart_bridge_tx_push(const uint8_t *src, size_t n); /* returns bytes accepted */
bool uart_bridge_tx_idle(void);                            /* ring empty and UART done */
size_t uart_bridge_tx_ring_size(void);

/* Drops everything queued in both directions. */
void uart_bridge_flush(void);

/* Returns ESP_ERR_NOT_SUPPORTED / ESP_ERR_INVALID_ARG when a value cannot be applied. */
esp_err_t uart_bridge_set_line_coding(const uart_line_coding_t *lc);
void uart_bridge_get_line_coding(uart_line_coding_t *lc);

/* Holds TX low while on; the TX task pauses meanwhile. */
esp_err_t uart_bridge_set_break(bool on);

bool uart_bridge_link_up(void);
