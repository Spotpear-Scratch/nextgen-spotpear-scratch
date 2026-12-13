# source this to use ESP-IDF 5.5.1 for ble-bridge/firmware (default location ~/TOOLS/esp/v5.5.1; set ESP_IDF_551 to move it)
export IDF_PYTHON_ENV_PATH="${IDF_PYTHON_ENV_PATH:-$HOME/.espressif/python_env/idf5.5_py3.13_env}"
. "${ESP_IDF_551:-$HOME/TOOLS/esp/v5.5.1/esp-idf}/export.sh" >/dev/null
