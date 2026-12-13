#include "uart_bridge.h"

#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "driver/uart.h"
#include "esp_check.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "sdkconfig.h"

#include "ble_serial_profile.h"
#include "byte_ring.h"

static const char *TAG = "uart_bridge";

#define UART_PORT           ((uart_port_t)CONFIG_SPOTPEAR_BRIDGE_UART_PORT)
#define UART_DRIVER_RX_BUF  4096
#define UART_EVENT_QUEUE    32
#define CHUNK_BYTES         512
#define RX_TASK_STACK       3072
#define TX_TASK_STACK       3072
#define RX_TASK_PRIO        12
#define TX_TASK_PRIO        11

static byte_ring_t s_rx_ring;
static byte_ring_t s_tx_ring;
static QueueHandle_t s_uart_queue;
static SemaphoreHandle_t s_rx_space;   /* given when the rx ring gains room */
static SemaphoreHandle_t s_tx_wake;    /* given when the tx ring gains data / BREAK ends */
static esp_timer_handle_t s_link_timer;

static uart_bridge_callbacks_t s_cb;
static void *s_cb_ctx;

static uart_line_coding_t s_lc = {
    .baud = BLE_SERIAL_DEFAULT_BAUD,
    .stop_bits = 0,
    .parity = 0,
    .data_bits = 8,
    .flow = 0,
};

static volatile bool s_break;
static volatile bool s_tx_idle = true;
static volatile bool s_link_up;

/* ---- callbacks -------------------------------------------------------- */

static void cb_rx_available(void)
{
    if (s_cb.rx_available) {
        s_cb.rx_available(s_cb_ctx);
    }
}

static void cb_tx_drained(size_t n)
{
    if (s_cb.tx_drained) {
        s_cb.tx_drained(s_cb_ctx, n);
    }
}

static void cb_uart_error(uint8_t bits)
{
    if (s_cb.uart_error) {
        s_cb.uart_error(s_cb_ctx, bits);
    }
}

static void cb_link_up(bool up)
{
    if (s_cb.link_up_changed) {
        s_cb.link_up_changed(s_cb_ctx, up);
    }
}

/* ---- TARGET_LINK_UP hold timer ---------------------------------------- */

static void link_timer_cb(void *arg)
{
    (void)arg;
    if (s_link_up) {
        s_link_up = false;
        cb_link_up(false);
    }
}

static void link_kick(void)
{
    esp_timer_stop(s_link_timer);
    esp_timer_start_once(s_link_timer, (uint64_t)BLE_SERIAL_TARGET_LINK_UP_HOLD_MS * 1000);
    if (!s_link_up) {
        s_link_up = true;
        cb_link_up(true);
    }
}

/* ---- UART RX task ----------------------------------------------------- */

/* Moves driver-buffered bytes into the rx ring. When the ring is full the
 * bytes stay in the driver buffer (and, with HW flow control, in the target)
 * until the BLE side makes room; a hardware overflow is then reported by the
 * driver as UART_FIFO_OVF / UART_BUFFER_FULL. */
static void drain_uart_rx(uint8_t *buf)
{
    for (;;) {
        size_t buffered = 0;
        if (uart_get_buffered_data_len(UART_PORT, &buffered) != ESP_OK || buffered == 0) {
            return;
        }
        size_t room = byte_ring_free(&s_rx_ring);
        if (room == 0) {
            xSemaphoreTake(s_rx_space, pdMS_TO_TICKS(50));
            continue;
        }
        size_t want = buffered < room ? buffered : room;
        if (want > CHUNK_BYTES) {
            want = CHUNK_BYTES;
        }
        int got = uart_read_bytes(UART_PORT, buf, want, 0);
        if (got <= 0) {
            return;
        }
        size_t accepted = byte_ring_write(&s_rx_ring, buf, (size_t)got);
        if (accepted < (size_t)got) {
            /* Only reachable if something else flushed the ring meanwhile. */
            cb_uart_error(BLE_SERIAL_STATUS_RX_OVERFLOW);
        }
        link_kick();
        cb_rx_available();
    }
}

static void uart_rx_task(void *arg)
{
    (void)arg;
    static uint8_t buf[CHUNK_BYTES];
    uart_event_t ev;

    for (;;) {
        if (xQueueReceive(s_uart_queue, &ev, portMAX_DELAY) != pdTRUE) {
            continue;
        }
        switch (ev.type) {
        case UART_DATA:
            drain_uart_rx(buf);
            break;
        case UART_FIFO_OVF:
        case UART_BUFFER_FULL:
            ESP_LOGW(TAG, "UART RX overflow (%d)", ev.type);
            cb_uart_error(BLE_SERIAL_STATUS_RX_OVERFLOW);
            drain_uart_rx(buf);
            break;
        case UART_FRAME_ERR:
        case UART_PARITY_ERR:
            ESP_LOGW(TAG, "UART line error (%d)", ev.type);
            cb_uart_error(BLE_SERIAL_STATUS_UART_ERROR);
            break;
        case UART_BREAK:
        default:
            break;
        }
    }
}

/* ---- UART TX task ----------------------------------------------------- */

static void uart_tx_task(void *arg)
{
    (void)arg;
    static uint8_t buf[CHUNK_BYTES];

    for (;;) {
        xSemaphoreTake(s_tx_wake, portMAX_DELAY);
        for (;;) {
            while (s_break) {
                /* BREAK holds the line; keep the bytes queued until it ends. */
                xSemaphoreTake(s_tx_wake, pdMS_TO_TICKS(20));
            }
            size_t n = byte_ring_read(&s_tx_ring, buf, sizeof(buf));
            if (n == 0) {
                break;
            }
            int written = uart_write_bytes(UART_PORT, buf, n);
            if (written < 0) {
                ESP_LOGE(TAG, "uart_write_bytes failed");
                written = 0;
            }
            cb_tx_drained(n);
        }
        if (byte_ring_used(&s_tx_ring) == 0) {
            uart_wait_tx_done(UART_PORT, pdMS_TO_TICKS(200));
            if (byte_ring_used(&s_tx_ring) == 0) {
                s_tx_idle = true;
                cb_tx_drained(0);   /* lets the BLE side refresh TX_DONE */
            }
        }
    }
}

/* ---- line coding ------------------------------------------------------ */

static esp_err_t translate_line_coding(const uart_line_coding_t *lc, uart_config_t *cfg)
{
    if (lc->baud < BLE_SERIAL_BAUD_MIN || lc->baud > BLE_SERIAL_BAUD_MAX) {
        return ESP_ERR_INVALID_ARG;
    }
    cfg->baud_rate = (int)lc->baud;

    switch (lc->data_bits) {
    case 5: cfg->data_bits = UART_DATA_5_BITS; break;
    case 6: cfg->data_bits = UART_DATA_6_BITS; break;
    case 7: cfg->data_bits = UART_DATA_7_BITS; break;
    case 8: cfg->data_bits = UART_DATA_8_BITS; break;
    default: return ESP_ERR_INVALID_ARG;
    }

    switch (lc->parity) {
    case 0: cfg->parity = UART_PARITY_DISABLE; break;
    case 1: cfg->parity = UART_PARITY_ODD; break;
    case 2: cfg->parity = UART_PARITY_EVEN; break;
    case 3: /* mark */
    case 4: /* space */
        return ESP_ERR_NOT_SUPPORTED;
    default: return ESP_ERR_INVALID_ARG;
    }

    switch (lc->stop_bits) {
    case 0: cfg->stop_bits = UART_STOP_BITS_1; break;
    case 1: cfg->stop_bits = UART_STOP_BITS_1_5; break;
    case 2: cfg->stop_bits = UART_STOP_BITS_2; break;
    default: return ESP_ERR_INVALID_ARG;
    }

    switch (lc->flow) {
    case 0: cfg->flow_ctrl = UART_HW_FLOWCTRL_DISABLE; break;
    case 1:
#if CONFIG_SPOTPEAR_BRIDGE_HW_FLOW
        cfg->flow_ctrl = UART_HW_FLOWCTRL_CTS_RTS;
        break;
#else
        return ESP_ERR_NOT_SUPPORTED;
#endif
    default: return ESP_ERR_INVALID_ARG;
    }
    cfg->rx_flow_ctrl_thresh = 100;
    cfg->source_clk = UART_SCLK_DEFAULT;
    return ESP_OK;
}

esp_err_t uart_bridge_set_line_coding(const uart_line_coding_t *lc)
{
    uart_config_t cfg = { 0 };
    esp_err_t err = translate_line_coding(lc, &cfg);
    if (err != ESP_OK) {
        return err;
    }
    err = uart_set_baudrate(UART_PORT, (uint32_t)cfg.baud_rate);
    if (err == ESP_OK) {
        err = uart_set_word_length(UART_PORT, cfg.data_bits);
    }
    if (err == ESP_OK) {
        err = uart_set_parity(UART_PORT, cfg.parity);
    }
    if (err == ESP_OK) {
        err = uart_set_stop_bits(UART_PORT, cfg.stop_bits);
    }
    if (err == ESP_OK) {
        err = uart_set_hw_flow_ctrl(UART_PORT, cfg.flow_ctrl, cfg.rx_flow_ctrl_thresh);
    }
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "line coding rejected by driver: %s", esp_err_to_name(err));
        /* Put the previous, known-good coding back. */
        uart_config_t old = { 0 };
        if (translate_line_coding(&s_lc, &old) == ESP_OK) {
            uart_param_config(UART_PORT, &old);
        }
        return ESP_ERR_NOT_SUPPORTED;
    }
    s_lc = *lc;
    ESP_LOGI(TAG, "line coding %lu baud, %u data, parity %u, stop %u, flow %u",
             (unsigned long)lc->baud, lc->data_bits, lc->parity, lc->stop_bits, lc->flow);
    return ESP_OK;
}

void uart_bridge_get_line_coding(uart_line_coding_t *lc)
{
    *lc = s_lc;
}

/* ---- BREAK ------------------------------------------------------------ */

esp_err_t uart_bridge_set_break(bool on)
{
#if CONFIG_SPOTPEAR_BRIDGE_HAS_BREAK
    if (on == s_break) {
        return ESP_OK;
    }
    esp_err_t err;
    if (on) {
        s_break = true;
        /* Idle TX is high; inverting it holds the line low = BREAK. */
        err = uart_set_line_inverse(UART_PORT, UART_SIGNAL_TXD_INV);
    } else {
        err = uart_set_line_inverse(UART_PORT, 0);
        s_break = false;
        xSemaphoreGive(s_tx_wake);
    }
    return err;
#else
    (void)on;
    return ESP_ERR_NOT_SUPPORTED;
#endif
}

/* ---- ring access ------------------------------------------------------ */

size_t uart_bridge_rx_available(void)
{
    return byte_ring_used(&s_rx_ring);
}

size_t uart_bridge_rx_peek(uint8_t *dst, size_t n)
{
    return byte_ring_peek(&s_rx_ring, dst, n);
}

size_t uart_bridge_rx_skip(size_t n)
{
    size_t dropped = byte_ring_skip(&s_rx_ring, n);
    if (dropped) {
        xSemaphoreGive(s_rx_space);
    }
    return dropped;
}

size_t uart_bridge_rx_ring_size(void)
{
    return byte_ring_size(&s_rx_ring);
}

size_t uart_bridge_tx_free(void)
{
    return byte_ring_free(&s_tx_ring);
}

size_t uart_bridge_tx_push(const uint8_t *src, size_t n)
{
    size_t accepted = byte_ring_write(&s_tx_ring, src, n);
    if (accepted) {
        s_tx_idle = false;
        xSemaphoreGive(s_tx_wake);
    }
    return accepted;
}

bool uart_bridge_tx_idle(void)
{
    return s_tx_idle && byte_ring_used(&s_tx_ring) == 0;
}

size_t uart_bridge_tx_ring_size(void)
{
    return byte_ring_size(&s_tx_ring);
}

void uart_bridge_flush(void)
{
    byte_ring_flush(&s_rx_ring);
    byte_ring_flush(&s_tx_ring);
    uart_flush_input(UART_PORT);
    xSemaphoreGive(s_rx_space);
}

bool uart_bridge_link_up(void)
{
    return s_link_up;
}

/* ---- init ------------------------------------------------------------- */

void uart_bridge_register(const uart_bridge_callbacks_t *cb, void *ctx)
{
    s_cb = *cb;
    s_cb_ctx = ctx;
}

esp_err_t uart_bridge_init(void)
{
    if (!byte_ring_init(&s_rx_ring, BLE_SERIAL_RX_RING_BYTES) ||
        !byte_ring_init(&s_tx_ring, BLE_SERIAL_TX_RING_BYTES)) {
        return ESP_ERR_NO_MEM;
    }
    s_rx_space = xSemaphoreCreateBinary();
    s_tx_wake = xSemaphoreCreateBinary();
    if (s_rx_space == NULL || s_tx_wake == NULL) {
        return ESP_ERR_NO_MEM;
    }

    const esp_timer_create_args_t targs = {
        .callback = link_timer_cb,
        .name = "link_up",
    };
    ESP_RETURN_ON_ERROR(esp_timer_create(&targs, &s_link_timer), TAG, "init");

    uart_config_t cfg = { 0 };
    ESP_ERROR_CHECK(translate_line_coding(&s_lc, &cfg));

    ESP_RETURN_ON_ERROR(uart_driver_install(UART_PORT, UART_DRIVER_RX_BUF, 0,
                                                UART_EVENT_QUEUE, &s_uart_queue, 0), TAG, "init");
    ESP_RETURN_ON_ERROR(uart_param_config(UART_PORT, &cfg), TAG, "init");

    int rts = UART_PIN_NO_CHANGE;
    int cts = UART_PIN_NO_CHANGE;
#if CONFIG_SPOTPEAR_BRIDGE_HW_FLOW
    rts = CONFIG_SPOTPEAR_BRIDGE_UART_RTS_GPIO;
    cts = CONFIG_SPOTPEAR_BRIDGE_UART_CTS_GPIO;
#endif
    ESP_RETURN_ON_ERROR(uart_set_pin(UART_PORT, CONFIG_SPOTPEAR_BRIDGE_UART_TX_GPIO,
                                         CONFIG_SPOTPEAR_BRIDGE_UART_RX_GPIO, rts, cts), TAG, "init");
    /* Deliver received bytes promptly: 2 symbol times idle or 64 bytes. */
    uart_set_rx_timeout(UART_PORT, 2);
    uart_set_rx_full_threshold(UART_PORT, 64);

    if (xTaskCreate(uart_rx_task, "uart_rx", RX_TASK_STACK, NULL, RX_TASK_PRIO, NULL) != pdPASS ||
        xTaskCreate(uart_tx_task, "uart_tx", TX_TASK_STACK, NULL, TX_TASK_PRIO, NULL) != pdPASS) {
        return ESP_ERR_NO_MEM;
    }

    ESP_LOGI(TAG, "UART%d ready: TX GPIO%d, RX GPIO%d, rings %u/%u bytes",
             (int)UART_PORT, CONFIG_SPOTPEAR_BRIDGE_UART_TX_GPIO,
             CONFIG_SPOTPEAR_BRIDGE_UART_RX_GPIO,
             (unsigned)BLE_SERIAL_RX_RING_BYTES, (unsigned)BLE_SERIAL_TX_RING_BYTES);
    return ESP_OK;
}
