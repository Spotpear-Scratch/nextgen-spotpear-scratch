#!/usr/bin/env bash
# The driver importer's board check on an ESP32 board without sensors (docs/design-driver-import.md, "Tests").
# For each pack prepared by prepare.mjs: copy its /lib (the fetched driver, compiled, our compatibility layer and
# the fake devices) to the board, reset it, run the generated program against fake devices (fake.py), then on
# the real I2C bus (real.py), where it must stop with "no <part> at 0x.. on this I2C bus". Afterwards /lib is
# removed and the board's files are compared with the listing taken before (sums.py).
#
#   run.sh <port, e.g. /dev/ttyACM0> <prepared dir> <listing before> [id ...]
# Run it under the board lock: ~/.cache/spotpear/locks/with-lock.sh ttyACM0 "<who>" -- run.sh ...
# The board must have no /lib of its own: the script removes /lib when it is done.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
PORT=$1 PREPARED=$2 BEFORE=$3
shift 3
MPREMOTE=${MPREMOTE:-$HOME/.cache/spotpear/venv/bin/mpremote}
mp() { timeout 120 "$MPREMOTE" connect "$PORT" resume "$@"; }
RMLIB='import os
def rm(p):
    for n in os.listdir(p):
        q = p + "/" + n
        if os.stat(q)[0] & 0x4000: rm(q)
        else: os.remove(q)
    os.rmdir(p)
try: rm("/lib")
except OSError: pass'
reset() {
  # mpremote never gets an answer from a board that resets: give up on it after a few seconds
  timeout 8 "$MPREMOTE" connect "$PORT" resume exec "import machine; machine.reset()" >/dev/null 2>&1 || true
  sleep 6
}

if mp exec "import os; print(os.stat('/lib'))" >/dev/null 2>&1; then
  echo "the board has a /lib of its own: stopping"; exit 1
fi
ids=("$@")
[ ${#ids[@]} -eq 0 ] && ids=(drv-dht drv-sht3x drv-bme280 drv-vl53l0x drv-ssd1306)
for id in "${ids[@]}"; do
  echo "=== $id"
  lib=$PREPARED/$id/lib
  mp exec "$RMLIB" >/dev/null
  dirs=$(cd "$lib" && find . -mindepth 1 -type d | sed 's|^\./||' | sort)
  mp exec "import os
os.mkdir('/lib')
for d in '''$dirs'''.split():
    os.mkdir('/lib/' + d)" >/dev/null
  (cd "$lib" && find . -type f | sed 's|^\./||' | sort) | while read -r f; do
    mp cp "$lib/$f" ":/lib/$f" >/dev/null
  done
  echo "uploaded: $(cd "$lib" && find . -type f | sed 's|^\./||' | sort | tr '\n' ' ')"
  for script in fake fake-timeout real; do
    [ -f "$PREPARED/$id/$script.py" ] || continue
    reset
    echo "--- $script.py"
    mp run "$PREPARED/$id/$script.py" 2>&1 || echo "(mpremote exit $?)"
  done
done
echo "=== cleaning up"
mp exec "$RMLIB" >/dev/null
reset
mp run "$HERE/sums.py" > "$PREPARED/after.txt"
if diff -u "$BEFORE" "$PREPARED/after.txt"; then
  echo "files identical to the listing before (sha256)"
else
  echo "FILES DIFFER from the listing before"; exit 1
fi
