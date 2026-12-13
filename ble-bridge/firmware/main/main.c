/*
 * SpotPear BLE-to-UART bridge for the Freenove ESP32-S3 WROOM Lite.
 *
 * Bring-up order: NVS (NimBLE needs it) -> status LED -> UART + rings ->
 * control lines -> BLE serial profile (which registers itself with the UART).
 */
#include "esp_log.h"
#include "nvs_flash.h"
#include "sdkconfig.h"

#include "ble_serial.h"
#include "ctrl_lines.h"
#include "status_led.h"
#include "uart_bridge.h"
#include "version.h"

static const char *TAG = "main";

void app_main(void)
{
    ESP_LOGI(TAG, "SpotPear BLE bridge %s, board id %d", SPOTPEAR_BRIDGE_FW_STRING,
             CONFIG_SPOTPEAR_BRIDGE_BOARD_ID);

    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        err = nvs_flash_init();
    }
    ESP_ERROR_CHECK(err);

    status_led_init();
    ESP_ERROR_CHECK(uart_bridge_init());
    ctrl_lines_init();
    ESP_ERROR_CHECK(ble_serial_init());

#if CONFIG_SPOTPEAR_BRIDGE_USB_CDC
    /* TODO: esp_tinyusb CDC-ACM device sharing the same rings (INFO feature USB_CDC). */
    ESP_LOGW(TAG, "USB CDC selected but not implemented; BLE only");
#endif
}
