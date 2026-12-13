#include "status_led.h"

#include "sdkconfig.h"

#if CONFIG_SPOTPEAR_BRIDGE_LED_ENABLE

#include <math.h>
#include <stdint.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "led_strip.h"

static const char *TAG = "status_led";

#define LED_FRAME_MS        25
#define TRAFFIC_FLASH_US    60000
#define BREATHE_PERIOD_US   2000000
#define BRIGHTNESS          CONFIG_SPOTPEAR_BRIDGE_LED_BRIGHTNESS

static led_strip_handle_t s_strip;
static volatile bool s_connected;
static volatile bool s_error;
static volatile int64_t s_traffic_until;

static void set_rgb(uint32_t r, uint32_t g, uint32_t b)
{
    led_strip_set_pixel(s_strip, 0, r, g, b);
    led_strip_refresh(s_strip);
}

static void led_task(void *arg)
{
    (void)arg;
    for (;;) {
        const int64_t now = esp_timer_get_time();
        if (s_error) {
            set_rgb(BRIGHTNESS, 0, 0);
        } else if (now < s_traffic_until) {
            set_rgb(BRIGHTNESS, BRIGHTNESS, BRIGHTNESS);
        } else if (s_connected) {
            set_rgb(0, BRIGHTNESS, 0);
        } else {
            /* Raised-cosine breathing, never fully off so the board looks alive. */
            const double phase = (double)(now % BREATHE_PERIOD_US) / BREATHE_PERIOD_US;
            const double level = 0.1 + 0.9 * (0.5 - 0.5 * cos(2.0 * M_PI * phase));
            set_rgb(0, 0, (uint32_t)(BRIGHTNESS * level));
        }
        vTaskDelay(pdMS_TO_TICKS(LED_FRAME_MS));
    }
}

void status_led_init(void)
{
    const led_strip_config_t strip_cfg = {
        .strip_gpio_num = CONFIG_SPOTPEAR_BRIDGE_LED_GPIO,
        .max_leds = 1,
        .led_model = LED_MODEL_WS2812,
        .color_component_format = LED_STRIP_COLOR_COMPONENT_FMT_GRB,
        .flags = { .invert_out = 0 },
    };
    const led_strip_rmt_config_t rmt_cfg = {
        .clk_src = RMT_CLK_SRC_DEFAULT,
        .resolution_hz = 10 * 1000 * 1000,
        .mem_block_symbols = 0,
        .flags = { .with_dma = 0 },
    };
    esp_err_t err = led_strip_new_rmt_device(&strip_cfg, &rmt_cfg, &s_strip);
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "LED init failed: %s", esp_err_to_name(err));
        s_strip = NULL;
        return;
    }
    led_strip_clear(s_strip);
    if (xTaskCreate(led_task, "status_led", 2560, NULL, 2, NULL) != pdPASS) {
        ESP_LOGW(TAG, "LED task not created");
    }
    ESP_LOGI(TAG, "WS2812 on GPIO%d", CONFIG_SPOTPEAR_BRIDGE_LED_GPIO);
}

void status_led_set_connected(bool connected)
{
    s_connected = connected;
}

void status_led_traffic(void)
{
    s_traffic_until = esp_timer_get_time() + TRAFFIC_FLASH_US;
}

void status_led_set_error(bool latched)
{
    s_error = latched;
}

#else /* !CONFIG_SPOTPEAR_BRIDGE_LED_ENABLE */

void status_led_init(void) {}
void status_led_set_connected(bool connected) { (void)connected; }
void status_led_traffic(void) {}
void status_led_set_error(bool latched) { (void)latched; }

#endif
