/*
 * SpotPear BLE Serial profile v1 + Nordic UART Service on NimBLE.
 *
 * Threads:
 *   NimBLE host task   GATT access callbacks, GAP events (writes into the tx ring,
 *                      flag updates). Never touches the UART driver.
 *   ble_pump task      the only task that sends notifications: RXD/NUS TX data
 *                      (coalesced 5 ms / max_payload, credit-limited), CREDITS grants,
 *                      STATUS (rate limited 50 ms) and LINE_STATUS changes.
 *   UART tasks         call the short callbacks at the bottom, which only set flags
 *                      and wake the pump.
 */
#include "ble_serial.h"

#include <stdio.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/event_groups.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "sdkconfig.h"

#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "host/ble_hs.h"
#include "host/ble_gap.h"
#include "host/ble_gatt.h"
#include "host/util/util.h"
#include "os/os_mbuf.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"

#include "ble_serial_profile.h"
#include "ctrl_lines.h"
#include "status_led.h"
#include "uart_bridge.h"
#include "version.h"

static const char *TAG = "ble_serial";

#define PUMP_TASK_STACK     4096
#define PUMP_TASK_PRIO      10
#define INITIAL_MAX_PAYLOAD 20                    /* ATT_MTU 23 - 3 before the exchange */
#define RX_COALESCE_US      (BLE_SERIAL_RX_COALESCE_MS * 1000)
#define STATUS_MIN_US       (BLE_SERIAL_STATUS_NOTIFY_MIN_MS * 1000)
#define ENOMEM_BACKOFF_US   3000

/* pump wake-up reasons */
#define EV_RX_DATA      (1u << 0)   /* bytes appended to the rx ring */
#define EV_CREDITS      (1u << 1)   /* host granted credits, or a grant is pending */
#define EV_STATUS       (1u << 2)   /* STATUS / LINE_STATUS input changed */
#define EV_LINK         (1u << 3)   /* connect / disconnect / subscription change */
#define EV_ALL          (EV_RX_DATA | EV_CREDITS | EV_STATUS | EV_LINK)

/* ---- UUIDs (byte order from the generated header) ---------------------- */

static const ble_uuid128_t s_svc_uuid = BLE_SERIAL_SVC_UUID_INIT;
static const ble_uuid128_t s_line_status_uuid = BLE_SERIAL_LINE_STATUS_UUID_INIT;
static const ble_uuid128_t s_ctrl_lines_uuid = BLE_SERIAL_CTRL_LINES_UUID_INIT;
static const ble_uuid128_t s_status_uuid = BLE_SERIAL_STATUS_UUID_INIT;
static const ble_uuid128_t s_line_coding_uuid = BLE_SERIAL_LINE_CODING_UUID_INIT;
static const ble_uuid128_t s_txd_uuid = BLE_SERIAL_TXD_UUID_INIT;
static const ble_uuid128_t s_rxd_uuid = BLE_SERIAL_RXD_UUID_INIT;
static const ble_uuid128_t s_info_uuid = BLE_SERIAL_INFO_UUID_INIT;
static const ble_uuid128_t s_credits_uuid = BLE_SERIAL_CREDITS_UUID_INIT;
static const ble_uuid128_t s_nus_svc_uuid = BLE_NUS_SVC_UUID_INIT;
static const ble_uuid128_t s_nus_rx_uuid = BLE_NUS_RX_UUID_INIT;
static const ble_uuid128_t s_nus_tx_uuid = BLE_NUS_TX_UUID_INIT;

/* ---- state ------------------------------------------------------------- */

static uint16_t s_h_line_status, s_h_ctrl_lines, s_h_status, s_h_line_coding;
static uint16_t s_h_txd, s_h_rxd, s_h_info, s_h_credits;
static uint16_t s_h_nus_rx, s_h_nus_tx;

static struct {
    portMUX_TYPE lock;
    uint16_t conn_handle;
    bool connected;
    uint16_t max_payload;

    /* CCCD state per characteristic */
    bool sub_line_status;
    bool sub_status;
    bool sub_rxd;
    bool sub_credits;
    bool sub_nus_tx;

    /* credits (spec s5); credit_mode is set while CREDITS is subscribed */
    bool credit_mode;
    uint32_t rx_credits;      /* bytes the bridge may still notify on RXD */
    uint32_t tx_drained;      /* bytes drained from the tx ring since the last grant */
    uint32_t pending_grant;   /* bytes to notify on CREDITS */

    /* STATUS */
    uint8_t status_sticky;    /* ERROR / RX_OVERFLOW / TX_OVERFLOW / UART_ERROR */
    uint8_t status_last_sent;
    int64_t status_last_us;
    bool status_read_once;    /* first notification after subscribe is always sent */

    /* LINE_STATUS */
    uint8_t line_status_last_sent;

    /* pump bookkeeping */
    int64_t rx_deadline_us;   /* -1 when nothing is queued */
    bool rx_wait_credits;
} s = {
    .lock = portMUX_INITIALIZER_UNLOCKED,
    .conn_handle = BLE_HS_CONN_HANDLE_NONE,
    .max_payload = INITIAL_MAX_PAYLOAD,
    .rx_deadline_us = -1,
};

static uint8_t s_own_addr_type;
static char s_name[32] = "SpotPear-Bridge-0000";
static EventGroupHandle_t s_events;
static uint8_t s_chunk[BLE_SERIAL_MAX_PAYLOAD];

static int gap_event(struct ble_gap_event *event, void *arg);
static void advertise(void);

static inline void lock(void)   { portENTER_CRITICAL(&s.lock); }
static inline void unlock(void) { portEXIT_CRITICAL(&s.lock); }

static void wake(EventBits_t bits)
{
    if (s_events) {
        xEventGroupSetBits(s_events, bits);
    }
}

/* ---- STATUS / LINE_STATUS values ------------------------------------- */

static void status_raise(uint8_t bits)
{
    lock();
    s.status_sticky |= bits | BLE_SERIAL_STATUS_ERROR;
    unlock();
    status_led_set_error(true);
    wake(EV_STATUS);
}

static uint8_t status_value(void)
{
    uint8_t v = s.status_sticky;
    if (uart_bridge_rx_available() > 0) {
        v |= BLE_SERIAL_STATUS_DATA_READY;
    }
    if (uart_bridge_tx_idle()) {
        v |= BLE_SERIAL_STATUS_TX_DONE;
    }
    return v;
}

/* STATUS read: returns the value and clears the sticky bits (spec s6). */
static uint8_t status_read_and_clear(void)
{
    lock();
    uint8_t v = status_value();
    s.status_sticky = 0;
    s.status_read_once = true;
    unlock();
    status_led_set_error(false);
    wake(EV_STATUS);
    return v;
}

static uint8_t line_status_value(void)
{
    uint8_t v = 0;   /* RI/CTS/DSR/DCD are not wired on the bridge */
    if (ctrl_lines_target_powered()) {
        v |= BLE_SERIAL_LINE_STATUS_TARGET_POWERED;
    }
    if (uart_bridge_link_up()) {
        v |= BLE_SERIAL_LINE_STATUS_TARGET_LINK_UP;
    }
    return v;
}

/* ---- INFO / LINE_CODING encoding ------------------------------------- */

static uint16_t info_features(void)
{
    uint16_t f = ctrl_lines_features();
    f |= BLE_SERIAL_FEATURE_CREDITS | BLE_SERIAL_FEATURE_LINE_CODING | BLE_SERIAL_FEATURE_NUS_COMPAT;
#if CONFIG_SPOTPEAR_BRIDGE_HW_FLOW
    f |= BLE_SERIAL_FEATURE_HW_FLOW;
#endif
    /* BOOTLOADER_CMD and USB_CDC stay 0 on the bridge. */
    return f;
}

static void put_u16(uint8_t *p, uint16_t v)
{
    p[0] = (uint8_t)(v & 0xff);
    p[1] = (uint8_t)(v >> 8);
}

static void encode_info(uint8_t out[BLE_SERIAL_INFO_LEN])
{
    memset(out, 0, BLE_SERIAL_INFO_LEN);
    out[BLE_SERIAL_INFO_OFF_PROTOCOL_VERSION] = BLE_SERIAL_PROTOCOL_VERSION;
    out[BLE_SERIAL_INFO_OFF_MODE] = BLE_SERIAL_MODE_BRIDGE;
    put_u16(out + BLE_SERIAL_INFO_OFF_MAX_PAYLOAD, s.max_payload);
    put_u16(out + BLE_SERIAL_INFO_OFF_FEATURES, info_features());
    put_u16(out + BLE_SERIAL_INFO_OFF_RX_BUFFER, (uint16_t)uart_bridge_rx_ring_size());
    put_u16(out + BLE_SERIAL_INFO_OFF_TX_BUFFER, (uint16_t)uart_bridge_tx_ring_size());
    out[BLE_SERIAL_INFO_OFF_FW_MAJOR] = SPOTPEAR_BRIDGE_FW_MAJOR;
    out[BLE_SERIAL_INFO_OFF_FW_MINOR] = SPOTPEAR_BRIDGE_FW_MINOR;
    out[BLE_SERIAL_INFO_OFF_FW_PATCH] = SPOTPEAR_BRIDGE_FW_PATCH;
    out[BLE_SERIAL_INFO_OFF_BOARD_ID] = (uint8_t)CONFIG_SPOTPEAR_BRIDGE_BOARD_ID;
    put_u16(out + BLE_SERIAL_INFO_OFF_RESERVED, 0);
}

static void encode_line_coding(uint8_t out[BLE_SERIAL_LINE_CODING_MAX_LEN])
{
    uart_line_coding_t lc;
    uart_bridge_get_line_coding(&lc);
    out[BLE_SERIAL_LINE_CODING_OFF_BAUD + 0] = (uint8_t)(lc.baud & 0xff);
    out[BLE_SERIAL_LINE_CODING_OFF_BAUD + 1] = (uint8_t)((lc.baud >> 8) & 0xff);
    out[BLE_SERIAL_LINE_CODING_OFF_BAUD + 2] = (uint8_t)((lc.baud >> 16) & 0xff);
    out[BLE_SERIAL_LINE_CODING_OFF_BAUD + 3] = (uint8_t)((lc.baud >> 24) & 0xff);
    out[BLE_SERIAL_LINE_CODING_OFF_STOP_BITS] = lc.stop_bits;
    out[BLE_SERIAL_LINE_CODING_OFF_PARITY] = lc.parity;
    out[BLE_SERIAL_LINE_CODING_OFF_DATA_BITS] = lc.data_bits;
    out[BLE_SERIAL_LINE_CODING_OFF_FLOW_CONTROL] = lc.flow;
}

/* ---- GATT access ------------------------------------------------------- */

/* Copies a write's mbuf chain (NimBLE joins prepared writes into one chain)
 * into a flat buffer. Returns an ATT error code or 0. */
static int flatten_write(struct os_mbuf *om, uint8_t *dst, uint16_t cap, uint16_t *out_len)
{
    uint16_t len = OS_MBUF_PKTLEN(om);
    if (len > cap) {
        return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
    }
    if (len == 0) {
        *out_len = 0;
        return 0;
    }
    int rc = ble_hs_mbuf_to_flat(om, dst, cap, out_len);
    return rc == 0 ? 0 : BLE_ATT_ERR_UNLIKELY;
}

/* Host -> target bytes from TXD or NUS RX. */
static int handle_data_write(struct os_mbuf *om)
{
    static uint8_t buf[BLE_SERIAL_MAX_PAYLOAD];
    uint16_t len = 0;
    int rc = flatten_write(om, buf, s.max_payload, &len);
    if (rc != 0) {
        return rc;
    }
    if (len == 0) {
        return 0;   /* zero-length writes are ignored */
    }
    size_t accepted = uart_bridge_tx_push(buf, len);
    if (accepted < len) {
        ESP_LOGW(TAG, "tx ring full, dropped %u bytes", (unsigned)(len - accepted));
        status_raise(BLE_SERIAL_STATUS_TX_OVERFLOW);
    }
    status_led_traffic();
    wake(EV_STATUS);
    return 0;
}

static int handle_ctrl_lines_write(struct os_mbuf *om)
{
    uint8_t v;
    uint16_t len = 0;
    if (OS_MBUF_PKTLEN(om) != 1) {
        return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
    }
    int rc = flatten_write(om, &v, 1, &len);
    if (rc != 0) {
        return rc;
    }
    ctrl_lines_set(v);
    wake(EV_STATUS);   /* TARGET_POWERED may have changed */
    return 0;
}

static int handle_line_coding_write(struct os_mbuf *om)
{
    uint8_t buf[BLE_SERIAL_LINE_CODING_MAX_LEN];
    uint16_t len = 0;
    uint16_t pktlen = OS_MBUF_PKTLEN(om);
    if (pktlen != BLE_SERIAL_LINE_CODING_LEN && pktlen != BLE_SERIAL_LINE_CODING_MAX_LEN) {
        return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
    }
    int rc = flatten_write(om, buf, sizeof(buf), &len);
    if (rc != 0) {
        return rc;
    }
    uart_line_coding_t lc = {
        .baud = (uint32_t)buf[0] | ((uint32_t)buf[1] << 8) | ((uint32_t)buf[2] << 16) |
                ((uint32_t)buf[3] << 24),
        .stop_bits = buf[BLE_SERIAL_LINE_CODING_OFF_STOP_BITS],
        .parity = buf[BLE_SERIAL_LINE_CODING_OFF_PARITY],
        .data_bits = buf[BLE_SERIAL_LINE_CODING_OFF_DATA_BITS],
        .flow = len == BLE_SERIAL_LINE_CODING_MAX_LEN ? buf[BLE_SERIAL_LINE_CODING_OFF_FLOW_CONTROL] : 0,
    };
    if (uart_bridge_set_line_coding(&lc) != ESP_OK) {
        return BLE_SERIAL_ATT_ERR_UNSUPPORTED;
    }
    return 0;
}

static int handle_credits_write(struct os_mbuf *om)
{
    uint8_t buf[2];
    uint16_t len = 0;
    if (OS_MBUF_PKTLEN(om) != 2) {
        return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
    }
    int rc = flatten_write(om, buf, sizeof(buf), &len);
    if (rc != 0) {
        return rc;
    }
    uint16_t grant = (uint16_t)(buf[0] | (buf[1] << 8));
    lock();
    if (grant == 0) {
        s.rx_credits = 0;          /* host reset its window */
    } else {
        s.rx_credits += grant;
        s.rx_wait_credits = false;
    }
    unlock();
    wake(EV_CREDITS);
    return 0;
}

static int gatt_access(uint16_t conn_handle, uint16_t attr_handle,
                       struct ble_gatt_access_ctxt *ctxt, void *arg)
{
    (void)conn_handle;
    (void)arg;
    const uint16_t h = attr_handle;

    if (ctxt->op == BLE_GATT_ACCESS_OP_READ_CHR) {
        if (h == s_h_line_status) {
            uint8_t v = line_status_value();
            return os_mbuf_append(ctxt->om, &v, 1) == 0 ? 0 : BLE_ATT_ERR_INSUFFICIENT_RES;
        }
        if (h == s_h_ctrl_lines) {
            uint8_t v = ctrl_lines_get();
            return os_mbuf_append(ctxt->om, &v, 1) == 0 ? 0 : BLE_ATT_ERR_INSUFFICIENT_RES;
        }
        if (h == s_h_status) {
            uint8_t v = status_read_and_clear();
            return os_mbuf_append(ctxt->om, &v, 1) == 0 ? 0 : BLE_ATT_ERR_INSUFFICIENT_RES;
        }
        if (h == s_h_line_coding) {
            uint8_t v[BLE_SERIAL_LINE_CODING_MAX_LEN];
            encode_line_coding(v);
            return os_mbuf_append(ctxt->om, v, sizeof(v)) == 0 ? 0 : BLE_ATT_ERR_INSUFFICIENT_RES;
        }
        if (h == s_h_info) {
            uint8_t v[BLE_SERIAL_INFO_LEN];
            encode_info(v);
            return os_mbuf_append(ctxt->om, v, sizeof(v)) == 0 ? 0 : BLE_ATT_ERR_INSUFFICIENT_RES;
        }
        return BLE_ATT_ERR_READ_NOT_PERMITTED;
    }

    if (ctxt->op == BLE_GATT_ACCESS_OP_WRITE_CHR) {
        if (h == s_h_txd || h == s_h_nus_rx) {
            return handle_data_write(ctxt->om);
        }
        if (h == s_h_ctrl_lines) {
            return handle_ctrl_lines_write(ctxt->om);
        }
        if (h == s_h_line_coding) {
            return handle_line_coding_write(ctxt->om);
        }
        if (h == s_h_credits) {
            return handle_credits_write(ctxt->om);
        }
        return BLE_ATT_ERR_WRITE_NOT_PERMITTED;
    }

    return BLE_ATT_ERR_UNLIKELY;
}

static const struct ble_gatt_svc_def s_gatt_svcs[] = {
    {
        .type = BLE_GATT_SVC_TYPE_PRIMARY,
        .uuid = &s_svc_uuid.u,
        .characteristics = (struct ble_gatt_chr_def[]) {
            {
                .uuid = &s_line_status_uuid.u,
                .access_cb = gatt_access,
                .flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_NOTIFY,
                .val_handle = &s_h_line_status,
            },
            {
                .uuid = &s_ctrl_lines_uuid.u,
                .access_cb = gatt_access,
                .flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_WRITE,
                .val_handle = &s_h_ctrl_lines,
            },
            {
                .uuid = &s_status_uuid.u,
                .access_cb = gatt_access,
                .flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_NOTIFY,
                .val_handle = &s_h_status,
            },
            {
                .uuid = &s_line_coding_uuid.u,
                .access_cb = gatt_access,
                .flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_WRITE,
                .val_handle = &s_h_line_coding,
            },
            {
                .uuid = &s_txd_uuid.u,
                .access_cb = gatt_access,
                .flags = BLE_GATT_CHR_F_WRITE | BLE_GATT_CHR_F_WRITE_NO_RSP,
                .val_handle = &s_h_txd,
            },
            {
                .uuid = &s_rxd_uuid.u,
                .access_cb = gatt_access,
                .flags = BLE_GATT_CHR_F_NOTIFY,
                .val_handle = &s_h_rxd,
            },
            {
                .uuid = &s_info_uuid.u,
                .access_cb = gatt_access,
                .flags = BLE_GATT_CHR_F_READ,
                .val_handle = &s_h_info,
            },
            {
                .uuid = &s_credits_uuid.u,
                .access_cb = gatt_access,
                .flags = BLE_GATT_CHR_F_WRITE | BLE_GATT_CHR_F_WRITE_NO_RSP | BLE_GATT_CHR_F_NOTIFY,
                .val_handle = &s_h_credits,
            },
            { 0 },
        },
    },
    {
        .type = BLE_GATT_SVC_TYPE_PRIMARY,
        .uuid = &s_nus_svc_uuid.u,
        .characteristics = (struct ble_gatt_chr_def[]) {
            {
                .uuid = &s_nus_rx_uuid.u,
                .access_cb = gatt_access,
                .flags = BLE_GATT_CHR_F_WRITE | BLE_GATT_CHR_F_WRITE_NO_RSP,
                .val_handle = &s_h_nus_rx,
            },
            {
                .uuid = &s_nus_tx_uuid.u,
                .access_cb = gatt_access,
                .flags = BLE_GATT_CHR_F_NOTIFY,
                .val_handle = &s_h_nus_tx,
            },
            { 0 },
        },
    },
    { 0 },
};

/* ---- notifications (pump task only) ----------------------------------- */

typedef enum { NOTIFY_OK, NOTIFY_RETRY, NOTIFY_FAILED } notify_result_t;

static notify_result_t notify(uint16_t handle, const uint8_t *data, size_t len)
{
    if (!s.connected) {
        return NOTIFY_FAILED;
    }
    struct os_mbuf *om = ble_hs_mbuf_from_flat(data, (uint16_t)len);
    if (om == NULL) {
        return NOTIFY_RETRY;
    }
    int rc = ble_gatts_notify_custom(s.conn_handle, handle, om);   /* consumes om */
    if (rc == 0) {
        return NOTIFY_OK;
    }
    if (rc == BLE_HS_ENOMEM) {
        return NOTIFY_RETRY;
    }
    ESP_LOGW(TAG, "notify handle %u failed: %d", handle, rc);
    return NOTIFY_FAILED;
}

/* Sends up to n rx-ring bytes on every subscribed sink. Returns false when the
 * send should be retried later (nothing consumed). */
static bool send_rx_chunk(size_t n)
{
    n = uart_bridge_rx_peek(s_chunk, n);
    if (n == 0) {
        return true;
    }
    bool sent = false;
    if (s.sub_rxd) {
        notify_result_t r = notify(s_h_rxd, s_chunk, n);
        if (r == NOTIFY_RETRY) {
            return false;
        }
        sent = sent || r == NOTIFY_OK;
    }
    if (s.sub_nus_tx) {
        notify_result_t r = notify(s_h_nus_tx, s_chunk, n);
        if (r == NOTIFY_RETRY && !sent) {
            return false;
        }
        sent = sent || r == NOTIFY_OK;
    }
    uart_bridge_rx_skip(n);
    if (s.credit_mode) {
        lock();
        s.rx_credits = s.rx_credits > n ? s.rx_credits - (uint32_t)n : 0;
        unlock();
    }
    status_led_traffic();
    return true;
}

static void pump_rx(int64_t now)
{
    if (!s.connected) {
        /* Nobody to deliver to: a closed port discards. */
        uart_bridge_rx_skip(uart_bridge_rx_available());
        s.rx_deadline_us = -1;
        return;
    }
    if (!s.sub_rxd && !s.sub_nus_tx) {
        s.rx_deadline_us = -1;   /* hold the bytes until someone subscribes */
        return;
    }
    size_t avail = uart_bridge_rx_available();
    if (avail == 0) {
        s.rx_deadline_us = -1;
        return;
    }
    if (s.rx_deadline_us < 0) {
        s.rx_deadline_us = now + RX_COALESCE_US;   /* first byte of this burst */
    }
    const bool expired = now >= s.rx_deadline_us;
    const size_t max_payload = s.max_payload;

    while (avail > 0 && (avail >= max_payload || expired)) {
        size_t n = avail < max_payload ? avail : max_payload;
        if (s.credit_mode) {
            lock();
            uint32_t credits = s.rx_credits;
            unlock();
            if (credits == 0) {
                s.rx_wait_credits = true;
                return;
            }
            if (n > credits) {
                n = credits;
            }
        }
        if (!send_rx_chunk(n)) {
            s.rx_deadline_us = now + ENOMEM_BACKOFF_US;   /* mbufs exhausted: back off */
            return;
        }
        avail -= n;
    }
    s.rx_deadline_us = avail == 0 ? -1 : s.rx_deadline_us;
}

/* Returns the deadline (us) at which a pending grant must be retried, or -1. */
static int64_t pump_credits(int64_t now)
{
    if (!s.connected || !s.sub_credits) {
        return -1;
    }
    lock();
    uint32_t grant = s.pending_grant;
    unlock();
    while (grant > 0) {
        uint16_t g = grant > 0xffff ? 0xffff : (uint16_t)grant;
        uint8_t v[2] = { (uint8_t)(g & 0xff), (uint8_t)(g >> 8) };
        notify_result_t r = notify(s_h_credits, v, sizeof(v));
        if (r == NOTIFY_RETRY) {
            return now + ENOMEM_BACKOFF_US;   /* mbufs exhausted: back off */
        }
        lock();
        s.pending_grant -= g;
        grant = s.pending_grant;
        unlock();
        if (r == NOTIFY_FAILED) {
            return -1;
        }
    }
    return -1;
}

/* Returns the next deadline (us) at which STATUS must be re-evaluated, or -1. */
static int64_t pump_status(int64_t now)
{
    if (!s.connected) {
        return -1;
    }
    if (s.sub_line_status) {
        uint8_t ls = line_status_value();
        if (ls != s.line_status_last_sent) {
            if (notify(s_h_line_status, &ls, 1) != NOTIFY_RETRY) {
                s.line_status_last_sent = ls;
            }
        }
    }
    if (!s.sub_status) {
        return -1;
    }
    lock();
    uint8_t st = status_value();
    unlock();
    if (st == s.status_last_sent && s.status_read_once) {
        return -1;
    }
    int64_t due = s.status_last_us + STATUS_MIN_US;
    if (now < due) {
        return due;   /* rate limit: one per 50 ms */
    }
    if (notify(s_h_status, &st, 1) != NOTIFY_RETRY) {
        s.status_last_sent = st;
        s.status_last_us = now;
        s.status_read_once = true;
        return -1;
    }
    return now + ENOMEM_BACKOFF_US;
}

static int64_t earliest(int64_t a, int64_t b)
{
    if (a < 0) {
        return b;
    }
    if (b < 0) {
        return a;
    }
    return a < b ? a : b;
}

static void pump_task(void *arg)
{
    (void)arg;
    int64_t status_deadline = -1;
    int64_t credit_deadline = -1;

    for (;;) {
        int64_t now = esp_timer_get_time();
        int64_t next = -1;
        if (s.rx_deadline_us >= 0 && !s.rx_wait_credits) {
            next = s.rx_deadline_us;
        }
        next = earliest(next, status_deadline);
        next = earliest(next, credit_deadline);
        TickType_t wait = portMAX_DELAY;
        if (next >= 0) {
            int64_t delta = next - now;
            wait = delta <= 0 ? 0 : pdMS_TO_TICKS((delta + 999) / 1000);
            if (wait == 0 && delta > 0) {
                wait = 1;
            }
        }
        xEventGroupWaitBits(s_events, EV_ALL, pdTRUE, pdFALSE, wait);

        now = esp_timer_get_time();
        credit_deadline = pump_credits(now);
        pump_rx(now);
        status_deadline = pump_status(now);
    }
}

/* ---- UART callbacks (UART tasks / esp_timer task) --------------------- */

static void on_rx_available(void *ctx)
{
    (void)ctx;
    wake(EV_RX_DATA | EV_STATUS);
}

static void on_tx_drained(void *ctx, size_t n)
{
    (void)ctx;
    bool grant = false;
    lock();
    if (s.credit_mode && n > 0) {
        s.tx_drained += (uint32_t)n;
        if (s.tx_drained >= uart_bridge_tx_ring_size() / BLE_SERIAL_CREDIT_REPLENISH_DIV) {
            s.pending_grant += s.tx_drained;
            s.tx_drained = 0;
            grant = true;
        }
    }
    unlock();
    wake(EV_STATUS | (grant ? EV_CREDITS : 0));
}

static void on_uart_error(void *ctx, uint8_t bits)
{
    (void)ctx;
    status_raise(bits);
}

static void on_link_up_changed(void *ctx, bool up)
{
    (void)ctx;
    (void)up;
    wake(EV_STATUS);
}

/* ---- GAP -------------------------------------------------------------- */

static void reset_link_state(void)
{
    lock();
    s.connected = false;
    s.conn_handle = BLE_HS_CONN_HANDLE_NONE;
    s.max_payload = INITIAL_MAX_PAYLOAD;
    s.sub_line_status = s.sub_status = s.sub_rxd = s.sub_credits = s.sub_nus_tx = false;
    s.credit_mode = false;
    s.rx_credits = 0;
    s.tx_drained = 0;
    s.pending_grant = 0;
    s.status_last_sent = 0;
    s.status_last_us = 0;
    s.status_read_once = false;
    s.line_status_last_sent = 0;
    s.rx_deadline_us = -1;
    s.rx_wait_credits = false;
    unlock();
}

static void credits_resubscribed(void)
{
    /* Spec s5: both counters restart, then the bridge grants its free tx ring. */
    lock();
    s.credit_mode = true;
    s.rx_credits = 0;
    s.tx_drained = 0;
    s.pending_grant = (uint32_t)uart_bridge_tx_free();
    s.rx_wait_credits = false;
    unlock();
    wake(EV_CREDITS);
}

static void on_connected(uint16_t conn_handle)
{
    reset_link_state();
    uart_bridge_flush();
    lock();
    s.connected = true;
    s.conn_handle = conn_handle;
    s.max_payload = INITIAL_MAX_PAYLOAD;
    unlock();
    status_led_set_connected(true);

    const struct ble_gap_upd_params params = {
        .itvl_min = BLE_SERIAL_CONN_ITVL_MIN_1_25MS,
        .itvl_max = BLE_SERIAL_CONN_ITVL_MAX_1_25MS,
        .latency = BLE_SERIAL_CONN_LATENCY,
        .supervision_timeout = BLE_SERIAL_SUPERVISION_TIMEOUT_10MS,
        .min_ce_len = 0,
        .max_ce_len = 0,
    };
    int rc = ble_gap_update_params(conn_handle, &params);
    if (rc != 0) {
        ESP_LOGW(TAG, "conn param update request failed: %d", rc);
    }
    /* 251 octets, (251 + 14) * 8 us on 1M PHY */
    rc = ble_gap_set_data_len(conn_handle, BLE_SERIAL_DATA_LENGTH, 2120);
    if (rc != 0) {
        ESP_LOGW(TAG, "data length request failed: %d", rc);
    }
#if CONFIG_BT_NIMBLE_50_FEATURE_SUPPORT
    rc = ble_gap_set_prefered_le_phy(conn_handle, BLE_GAP_LE_PHY_2M_MASK | BLE_GAP_LE_PHY_1M_MASK,
                                     BLE_GAP_LE_PHY_2M_MASK | BLE_GAP_LE_PHY_1M_MASK,
                                     BLE_GAP_LE_PHY_CODED_ANY);
    if (rc != 0) {
        ESP_LOGW(TAG, "PHY preference request failed: %d", rc);
    }
#endif
    wake(EV_LINK | EV_STATUS);
}

static void on_disconnected(int reason)
{
    ESP_LOGI(TAG, "disconnected (reason 0x%x)", reason);
    reset_link_state();
    ctrl_lines_release();
    status_led_set_connected(false);
    wake(EV_LINK | EV_STATUS);
    advertise();
}

static void on_subscribe(const struct ble_gap_event *event)
{
    const uint16_t h = event->subscribe.attr_handle;
    const bool on = event->subscribe.cur_notify;

    if (h == s_h_line_status) {
        s.sub_line_status = on;
        s.line_status_last_sent = on ? 0xff : 0;   /* force a first notification */
    } else if (h == s_h_status) {
        s.sub_status = on;
        s.status_read_once = false;
    } else if (h == s_h_rxd) {
        s.sub_rxd = on;
    } else if (h == s_h_credits) {
        if (on) {
            credits_resubscribed();
        } else {
            lock();
            s.credit_mode = false;   /* back to unthrottled, drop-on-overflow */
            s.rx_wait_credits = false;
            unlock();
        }
        s.sub_credits = on;
    } else if (h == s_h_nus_tx) {
        s.sub_nus_tx = on;
    } else {
        return;
    }
    ESP_LOGI(TAG, "subscribe handle %u notify=%d", h, on);
    wake(EV_LINK | EV_STATUS | EV_RX_DATA | EV_CREDITS);
}

static int gap_event(struct ble_gap_event *event, void *arg)
{
    (void)arg;
    switch (event->type) {
    case BLE_GAP_EVENT_CONNECT:
        if (event->connect.status == 0) {
            ESP_LOGI(TAG, "connected, handle %u", event->connect.conn_handle);
            on_connected(event->connect.conn_handle);
        } else {
            ESP_LOGW(TAG, "connect failed: %d", event->connect.status);
            advertise();
        }
        return 0;

    case BLE_GAP_EVENT_DISCONNECT:
        on_disconnected(event->disconnect.reason);
        return 0;

    case BLE_GAP_EVENT_ADV_COMPLETE:
        advertise();
        return 0;

    case BLE_GAP_EVENT_MTU: {
        uint16_t payload = event->mtu.value > 3 ? event->mtu.value - 3 : INITIAL_MAX_PAYLOAD;
        if (payload > BLE_SERIAL_MAX_PAYLOAD) {
            payload = BLE_SERIAL_MAX_PAYLOAD;
        }
        lock();
        s.max_payload = payload;
        unlock();
        ESP_LOGI(TAG, "MTU %u -> max_payload %u", event->mtu.value, payload);
        wake(EV_RX_DATA);
        return 0;
    }

    case BLE_GAP_EVENT_SUBSCRIBE:
        on_subscribe(event);
        return 0;

    case BLE_GAP_EVENT_CONN_UPDATE:
        ESP_LOGI(TAG, "conn update status %d", event->conn_update.status);
        return 0;

    case BLE_GAP_EVENT_CONN_UPDATE_REQ:
        return 0;   /* accept the peer's parameters */

    case BLE_GAP_EVENT_DATA_LEN_CHG:
        ESP_LOGI(TAG, "data length tx %u rx %u", event->data_len_chg.max_tx_octets,
                 event->data_len_chg.max_rx_octets);
        return 0;

#if CONFIG_BT_NIMBLE_50_FEATURE_SUPPORT
    case BLE_GAP_EVENT_PHY_UPDATE_COMPLETE:
        ESP_LOGI(TAG, "PHY tx %u rx %u (status %d)", event->phy_updated.tx_phy,
                 event->phy_updated.rx_phy, event->phy_updated.status);
        return 0;
#endif

    default:
        return 0;
    }
}

/* ---- advertising ------------------------------------------------------ */

static void advertise(void)
{
    if (ble_gap_adv_active()) {
        return;
    }
    /* ADV packet: flags + the complete 128-bit service UUID (3 + 18 bytes). */
    struct ble_hs_adv_fields adv = {
        .flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP,
        .uuids128 = &s_svc_uuid,
        .num_uuids128 = 1,
        .uuids128_is_complete = 1,
    };
    int rc = ble_gap_adv_set_fields(&adv);
    if (rc != 0) {
        ESP_LOGE(TAG, "adv fields: %d", rc);
        return;
    }
    /* Scan response: the complete local name. */
    struct ble_hs_adv_fields rsp = {
        .name = (uint8_t *)s_name,
        .name_len = (uint8_t)strlen(s_name),
        .name_is_complete = 1,
    };
    rc = ble_gap_adv_rsp_set_fields(&rsp);
    if (rc != 0) {
        ESP_LOGE(TAG, "scan rsp fields: %d", rc);
        return;
    }
    const struct ble_gap_adv_params params = {
        .conn_mode = BLE_GAP_CONN_MODE_UND,
        .disc_mode = BLE_GAP_DISC_MODE_GEN,
        .itvl_min = 0x20,   /* 20 ms */
        .itvl_max = 0x40,   /* 40 ms */
    };
    rc = ble_gap_adv_start(s_own_addr_type, NULL, BLE_HS_FOREVER, &params, gap_event, NULL);
    if (rc != 0) {
        ESP_LOGE(TAG, "adv start: %d", rc);
        return;
    }
    ESP_LOGI(TAG, "advertising as %s", s_name);
}

/* ---- host lifecycle --------------------------------------------------- */

static void on_reset(int reason)
{
    ESP_LOGW(TAG, "host reset, reason %d", reason);
}

static void on_sync(void)
{
    int rc = ble_hs_util_ensure_addr(0);
    if (rc != 0) {
        ESP_LOGE(TAG, "no usable address: %d", rc);
        return;
    }
    rc = ble_hs_id_infer_auto(0, &s_own_addr_type);
    if (rc != 0) {
        ESP_LOGE(TAG, "infer addr type: %d", rc);
        return;
    }
    uint8_t addr[6] = { 0 };
    ble_hs_id_copy_addr(s_own_addr_type, addr, NULL);
    /* NimBLE stores the address little-endian; the printed form ends in addr[1]:addr[0]. */
    snprintf(s_name, sizeof(s_name), "%s-Bridge-%02X%02X", BLE_SERIAL_NAME_PREFIX, addr[1], addr[0]);
    ble_svc_gap_device_name_set(s_name);
    ESP_LOGI(TAG, "address %02X:%02X:%02X:%02X:%02X:%02X", addr[5], addr[4], addr[3], addr[2],
             addr[1], addr[0]);
    advertise();
}

static void host_task(void *param)
{
    (void)param;
    nimble_port_run();
    nimble_port_freertos_deinit();
}

static void gatt_register_cb(struct ble_gatt_register_ctxt *ctxt, void *arg)
{
    (void)arg;
    char uuid[BLE_UUID_STR_LEN];
    switch (ctxt->op) {
    case BLE_GATT_REGISTER_OP_SVC:
        ESP_LOGD(TAG, "service %s handle %u", ble_uuid_to_str(ctxt->svc.svc_def->uuid, uuid),
                 ctxt->svc.handle);
        break;
    case BLE_GATT_REGISTER_OP_CHR:
        ESP_LOGD(TAG, "chr %s def %u val %u", ble_uuid_to_str(ctxt->chr.chr_def->uuid, uuid),
                 ctxt->chr.def_handle, ctxt->chr.val_handle);
        break;
    default:
        break;
    }
}

esp_err_t ble_serial_init(void)
{
    s_events = xEventGroupCreate();
    if (s_events == NULL) {
        return ESP_ERR_NO_MEM;
    }

    const uart_bridge_callbacks_t cbs = {
        .rx_available = on_rx_available,
        .tx_drained = on_tx_drained,
        .uart_error = on_uart_error,
        .link_up_changed = on_link_up_changed,
    };
    uart_bridge_register(&cbs, NULL);

    esp_err_t err = nimble_port_init();
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "nimble_port_init: %s", esp_err_to_name(err));
        return err;
    }

    ble_hs_cfg.sync_cb = on_sync;
    ble_hs_cfg.reset_cb = on_reset;
    ble_hs_cfg.gatts_register_cb = gatt_register_cb;
    ble_hs_cfg.sm_io_cap = BLE_SM_IO_CAP_NO_IO;
    ble_hs_cfg.sm_bonding = 0;
    ble_hs_cfg.sm_mitm = 0;

    ble_svc_gap_init();
    ble_svc_gatt_init();

    int rc = ble_gatts_count_cfg(s_gatt_svcs);
    if (rc != 0) {
        ESP_LOGE(TAG, "gatts count cfg: %d", rc);
        return ESP_FAIL;
    }
    rc = ble_gatts_add_svcs(s_gatt_svcs);
    if (rc != 0) {
        ESP_LOGE(TAG, "gatts add svcs: %d", rc);
        return ESP_FAIL;
    }
    ble_svc_gap_device_name_set(s_name);
    ble_att_set_preferred_mtu(BLE_SERIAL_PREFERRED_MTU);

    if (xTaskCreate(pump_task, "ble_pump", PUMP_TASK_STACK, NULL, PUMP_TASK_PRIO, NULL) != pdPASS) {
        return ESP_ERR_NO_MEM;
    }
    nimble_port_freertos_init(host_task);
    ESP_LOGI(TAG, "NimBLE started, preferred MTU %d, features 0x%04x", BLE_SERIAL_PREFERRED_MTU,
             info_features());
    return ESP_OK;
}
