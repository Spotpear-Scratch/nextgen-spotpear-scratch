# Frozen content for the SpotPear S3 LCD 1.28 BOX board (docs/reference/manifest.rst).

# Boot script: power hold, mounts vfs + assets + /sd, BOOT held at power-up removes main.py.
module("_boot.py", opt=3)

# LVGL binding helpers (lv_utils.event_loop, fs_driver)
include("$(MPY_DIR)/user_modules/lv_binding_micropython/ports/esp32")

# Board API and drivers: spotpear.py (block API), lcd128.py (GC9A01 + LVGL display + backlight),
# cst820.py, es8311.py, battery.py, button.py, led.py (WS2812), power.py, spotpear_board.py,
# ble_serial.py (direct mode), ota.py, flashbdev.py, inisetup.py, plus the modules shared with the
# other boards through modules-common (spotpear_draw, spotpear_engines, spotpear_sound, spotpear_sprites).
freeze("./modules")

# espnow.py wrapper around the _espnow C module; spotpear.radio_* needs it.
module("espnow.py", base_path="$(PORT_DIR)/modules")

include("$(MPY_DIR)/extmod/asyncio")

# Networking and the usual micropython-lib helpers (same set as the other images; neopixel drives the LED).
require("bundle-networking")
require("aioespnow")
require("dht")
require("ds18x20")
require("neopixel")
require("onewire")
require("umqtt.robust")
require("umqtt.simple")
require("upysh")
