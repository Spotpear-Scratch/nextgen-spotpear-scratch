#include "ctrl_lines.h"

#include "driver/gpio.h"
#include "esp_log.h"
#include "sdkconfig.h"

#include "ble_serial_profile.h"
#include "uart_bridge.h"

static const char *TAG = "ctrl_lines";

static uint8_t s_bits;

#if CONFIG_SPOTPEAR_BRIDGE_HAS_POWER
static void power_drive(bool on)
{
#if CONFIG_SPOTPEAR_BRIDGE_POWER_ACTIVE_LOW
    gpio_set_level(CONFIG_SPOTPEAR_BRIDGE_POWER_GPIO, on ? 0 : 1);
#else
    gpio_set_level(CONFIG_SPOTPEAR_BRIDGE_POWER_GPIO, on ? 1 : 0);
#endif
}
#endif

static void apply(uint8_t bits)
{
    const bool dtr = bits & BLE_SERIAL_CTRL_LINES_DTR;
    const bool rts = bits & BLE_SERIAL_CTRL_LINES_RTS;
    const bool en_low = rts && !dtr;
    const bool boot_low = dtr && !rts;

    /* Drive lines low first, release second: when the classic sequence goes
     * from "EN low" to "BOOT low", BOOT is already low as EN is released, so
     * the target samples it correctly. */
#if CONFIG_SPOTPEAR_BRIDGE_HAS_BOOT
    if (boot_low) {
        gpio_set_level(CONFIG_SPOTPEAR_BRIDGE_BOOT_GPIO, 0);
    }
#endif
#if CONFIG_SPOTPEAR_BRIDGE_HAS_EN
    if (en_low) {
        gpio_set_level(CONFIG_SPOTPEAR_BRIDGE_EN_GPIO, 0);
    }
#endif
#if CONFIG_SPOTPEAR_BRIDGE_HAS_BOOT
    if (!boot_low) {
        gpio_set_level(CONFIG_SPOTPEAR_BRIDGE_BOOT_GPIO, 1);
    }
#endif
#if CONFIG_SPOTPEAR_BRIDGE_HAS_EN
    if (!en_low) {
        gpio_set_level(CONFIG_SPOTPEAR_BRIDGE_EN_GPIO, 1);
    }
#endif
#if !CONFIG_SPOTPEAR_BRIDGE_HAS_EN && !CONFIG_SPOTPEAR_BRIDGE_HAS_BOOT
    (void)en_low;
    (void)boot_low;
#endif

#if CONFIG_SPOTPEAR_BRIDGE_HAS_BREAK
    uart_bridge_set_break(bits & BLE_SERIAL_CTRL_LINES_BREAK);
#endif

#if CONFIG_SPOTPEAR_BRIDGE_HAS_POWER
    power_drive(bits & BLE_SERIAL_CTRL_LINES_POWER);
#endif

    ESP_LOGD(TAG, "DTR=%d RTS=%d BREAK=%d POWER=%d -> EN %s, BOOT %s", dtr, rts,
             !!(bits & BLE_SERIAL_CTRL_LINES_BREAK), !!(bits & BLE_SERIAL_CTRL_LINES_POWER),
             en_low ? "low" : "released", boot_low ? "low" : "released");
}

void ctrl_lines_set(uint8_t bits)
{
    s_bits = bits & (BLE_SERIAL_CTRL_LINES_DTR | BLE_SERIAL_CTRL_LINES_RTS |
                     BLE_SERIAL_CTRL_LINES_BREAK | BLE_SERIAL_CTRL_LINES_POWER);
    apply(s_bits);
}

uint8_t ctrl_lines_get(void)
{
    return s_bits;
}

void ctrl_lines_release(void)
{
    ctrl_lines_set(s_bits & BLE_SERIAL_CTRL_LINES_POWER);
}

uint16_t ctrl_lines_features(void)
{
    uint16_t f = 0;
#if CONFIG_SPOTPEAR_BRIDGE_HAS_EN
    f |= BLE_SERIAL_FEATURE_HAS_EN;
#endif
#if CONFIG_SPOTPEAR_BRIDGE_HAS_BOOT
    f |= BLE_SERIAL_FEATURE_HAS_BOOT;
#endif
#if CONFIG_SPOTPEAR_BRIDGE_HAS_POWER
    f |= BLE_SERIAL_FEATURE_HAS_POWER;
#endif
#if CONFIG_SPOTPEAR_BRIDGE_HAS_BREAK
    f |= BLE_SERIAL_FEATURE_HAS_BREAK;
#endif
    return f;
}

bool ctrl_lines_target_powered(void)
{
#if CONFIG_SPOTPEAR_BRIDGE_HAS_POWER
    return s_bits & BLE_SERIAL_CTRL_LINES_POWER;
#else
    return false;
#endif
}

#if CONFIG_SPOTPEAR_BRIDGE_HAS_EN || CONFIG_SPOTPEAR_BRIDGE_HAS_BOOT
static void open_drain_init(int gpio)
{
    const gpio_config_t io = {
        .pin_bit_mask = 1ULL << gpio,
        .mode = GPIO_MODE_OUTPUT_OD,
        .pull_up_en = GPIO_PULLUP_DISABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };
    /* Released (high-Z) before the direction is switched, so the target is never yanked. */
    gpio_set_level(gpio, 1);
    ESP_ERROR_CHECK(gpio_config(&io));
    gpio_set_level(gpio, 1);
}
#endif

void ctrl_lines_init(void)
{
#if CONFIG_SPOTPEAR_BRIDGE_HAS_EN
    open_drain_init(CONFIG_SPOTPEAR_BRIDGE_EN_GPIO);
#endif
#if CONFIG_SPOTPEAR_BRIDGE_HAS_BOOT
    open_drain_init(CONFIG_SPOTPEAR_BRIDGE_BOOT_GPIO);
#endif
#if CONFIG_SPOTPEAR_BRIDGE_HAS_POWER
    const gpio_config_t io = {
        .pin_bit_mask = 1ULL << CONFIG_SPOTPEAR_BRIDGE_POWER_GPIO,
        .mode = GPIO_MODE_OUTPUT,
        .pull_up_en = GPIO_PULLUP_DISABLE,
        .pull_down_en = GPIO_PULLDOWN_DISABLE,
        .intr_type = GPIO_INTR_DISABLE,
    };
    ESP_ERROR_CHECK(gpio_config(&io));
#if CONFIG_SPOTPEAR_BRIDGE_POWER_ON_AT_BOOT
    s_bits = BLE_SERIAL_CTRL_LINES_POWER;
#endif
#endif
    apply(s_bits);
    ESP_LOGI(TAG, "features 0x%04x (EN %d, BOOT %d, POWER %d, BREAK %d)", ctrl_lines_features(),
#if CONFIG_SPOTPEAR_BRIDGE_HAS_EN
             CONFIG_SPOTPEAR_BRIDGE_EN_GPIO,
#else
             -1,
#endif
#if CONFIG_SPOTPEAR_BRIDGE_HAS_BOOT
             CONFIG_SPOTPEAR_BRIDGE_BOOT_GPIO,
#else
             -1,
#endif
#if CONFIG_SPOTPEAR_BRIDGE_HAS_POWER
             CONFIG_SPOTPEAR_BRIDGE_POWER_GPIO,
#else
             -1,
#endif
             (int)!!(ctrl_lines_features() & BLE_SERIAL_FEATURE_HAS_BREAK));
}
