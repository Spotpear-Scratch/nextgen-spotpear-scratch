#!/usr/bin/env bash
# The driver importer's board check on a micro:bit V2 with the SpotPear firmware, without sensors
# (docs/design-driver-import-microbit.md, "Tests"). Files only: nothing is flashed.
#   1. every file on the board is copied into <backup dir> with SHA256SUMS.before (kept if already there), then
#      removed: the packs take more than half of the ~19.6 KB file system;
#   2. for each pack prepared by prepare-microbit.mjs: its files are copied to the board (one per call, the size
#      read back), the board is soft-reset, fake.py runs the program against fake devices and real.py on the real
#      I2C bus (it only scans, and must stop with "no <part> at 0x.. on this I2C bus"); the files are removed;
#   3. the board's files are copied back, read back into <backup dir>/verify and compared by sha256.
#
#   run-microbit.sh <port, e.g. /dev/ttyACM1> <prepared dir> <backup dir> [id ...]
# Run it under the board lock: ~/.cache/spotpear/locks/with-lock.sh ttyACM1 "<who>" -- run-microbit.sh ...
set -u
PORT=$1 PREPARED=$2 BACKUP=$3
shift 3
MPREMOTE=${MPREMOTE:-$HOME/.cache/spotpear/venv/bin/mpremote}
mp() { timeout 60 "$MPREMOTE" connect "$PORT" resume "$@"; }
names() { mp exec "import os
for n in sorted(os.listdir()): print(n, os.size(n))" | tr -d '\r'; }  # the REPL ends lines with CR LF
put() { # put <local file> <name>: copy, read the size back, three tries
  local want got
  want=$(stat -c %s "$1")
  for _ in 1 2 3; do
    mp cp "$1" ":$2" >/dev/null 2>&1
    got=$(mp exec "import os; print(os.size('$2'))" 2>/dev/null | tr -d '\r')
    [ "$got" = "$want" ] && return 0
    echo "  $2: $got bytes on the board, $want sent; again"
  done
  return 1
}
ids=("$@")
[ ${#ids[@]} -eq 0 ] && ids=(drv-sht3x drv-bme280)

echo "=== board"
mp exec "import os; print(os.uname())"
mkdir -p "$BACKUP"
names > "$BACKUP/listing.txt" || { echo "cannot list the board's files"; exit 1; }
cat "$BACKUP/listing.txt"
if [ ! -f "$BACKUP/SHA256SUMS.before" ]; then
  while read -r name size; do
    for _ in 1 2 3; do  # a USB transfer is sometimes cut short: copy again
      mp cp ":$name" "$BACKUP/$name" >/dev/null 2>&1
      [ "$(stat -c %s "$BACKUP/$name" 2>/dev/null)" = "$size" ] && break
    done
    [ "$(stat -c %s "$BACKUP/$name")" = "$size" ] || { echo "backup of $name is short: stopping"; exit 1; }
  done < "$BACKUP/listing.txt"
  (cd "$BACKUP" && sha256sum $(awk '{print $1}' listing.txt) > SHA256SUMS.before)
fi
echo "backed up: $(wc -l < "$BACKUP/SHA256SUMS.before") files"
while read -r name size; do mp exec "import os; os.remove('$name')" >/dev/null; done < "$BACKUP/listing.txt"

for id in "${ids[@]}"; do
  echo "=== $id"
  files=$PREPARED/$id/files
  ok=1
  for f in $(ls "$files"); do put "$files/$f" "$f" || { echo "  $f did not arrive whole"; ok=0; }; done
  echo "uploaded: $(ls "$files" | tr '\n' ' ')"
  if [ $ok = 1 ]; then
    for script in fake real; do
      timeout 20 "$MPREMOTE" connect "$PORT" soft-reset >/dev/null 2>&1
      echo "--- $script.py"
      mp run "$PREPARED/$id/$script.py" 2>&1 || echo "(mpremote exit $?)"
    done
  fi
  for f in $(ls "$files"); do mp exec "import os
try: os.remove('$f')
except OSError: pass" >/dev/null; done
done

echo "=== restoring"
while read -r name size; do put "$BACKUP/$name" "$name" || echo "  $name: NOT RESTORED"; done < "$BACKUP/listing.txt"
mkdir -p "$BACKUP/verify"
while read -r name size; do
  for _ in 1 2 3; do
    mp cp ":$name" "$BACKUP/verify/$name" >/dev/null 2>&1
    [ "$(stat -c %s "$BACKUP/verify/$name" 2>/dev/null)" = "$size" ] && break
  done
done < "$BACKUP/listing.txt"
names > "$BACKUP/listing.after.txt"
(cd "$BACKUP/verify" && sha256sum $(awk '{print $1}' ../listing.txt) > ../SHA256SUMS.after)
if diff <(awk '{print $1}' "$BACKUP/SHA256SUMS.before") <(awk '{print $1}' "$BACKUP/SHA256SUMS.after") >/dev/null &&
  diff "$BACKUP/listing.txt" "$BACKUP/listing.after.txt"; then
  echo "files identical to the backup (sha256), and nothing else on the board"
else
  echo "FILES DIFFER from the backup"; exit 1
fi
