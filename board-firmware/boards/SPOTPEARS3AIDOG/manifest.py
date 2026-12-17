# Frozen content for the SpotPear ESP32-S3 AI Dog board (docs/reference/manifest.rst).
# WORK IN PROGRESS: written from the pin list before the dog arrived (README.ESP32-S3-AI-Dog.md).

# Boot script: mounts vfs + assets, BOOT held at power-up removes main.py, BLE direct mode.
module("_boot.py", opt=3)

# LVGL binding helpers (lv_utils.event_loop, fs_driver)
include("$(MPY_DIR)/user_modules/lv_binding_micropython/ports/esp32")

# Board API and drivers: spotpear.py (block API), oled.py (SSD1306 / SH1106 + LVGL display), dog.py (the four leg
# servos, poses and gaits), battery.py, button.py, power.py, spotpear_board.py, ble_serial.py (direct mode), ota.py,
# flashbdev.py, inisetup.py, plus the modules shared with the other boards through modules-common (spotpear_draw,
# spotpear_engines, spotpear_sound, spotpear_sprites).
freeze("./modules")

# espnow.py wrapper around the _espnow C module; spotpear.radio_* needs it.
module("espnow.py", base_path="$(PORT_DIR)/modules")

include("$(MPY_DIR)/extmod/asyncio")

# Networking and the usual micropython-lib helpers (same set as the other S3 images).
require("bundle-networking")
require("aioespnow")
require("dht")
require("ds18x20")
require("neopixel")
require("onewire")
require("umqtt.robust")
require("umqtt.simple")
require("upysh")
