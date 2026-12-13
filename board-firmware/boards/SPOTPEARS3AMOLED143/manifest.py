# Frozen content for the SpotPear S3 AMOLED 1.43 board (docs/reference/manifest.rst).

# Boot script: mounts vfs + assets, BOOT held at power-up removes main.py.
module("_boot.py", opt=3)

# LVGL binding helpers (lv_utils.event_loop, fs_driver)
include("$(MPY_DIR)/user_modules/lv_binding_micropython/ports/esp32")

# Board API and drivers: spotpear.py (block API), amoled.py (CO5300 + LVGL display), cst820.py,
# es8311.py, es7210.py, battery.py, button.py, led.py, power.py, spotpear_board.py,
# ble_serial.py (direct mode), ota.py, flashbdev.py, inisetup.py.
freeze("./modules")

# espnow.py wrapper around the _espnow C module (the C3 overlay carries its own copy in modules/);
# spotpear.radio_* needs it and aioespnow does not provide it.
module("espnow.py", base_path="$(PORT_DIR)/modules")

include("$(MPY_DIR)/extmod/asyncio")

# Networking and the usual micropython-lib helpers (same set as the C3 image).
require("bundle-networking")
require("aioespnow")
require("dht")
require("ds18x20")
require("neopixel")
require("onewire")
require("umqtt.robust")
require("umqtt.simple")
require("upysh")
