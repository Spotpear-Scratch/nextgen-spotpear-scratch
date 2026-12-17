#!/bin/bash
# Pre-release hardware tests for the SpotPear boards: one entry point, always through the board lock.
#
#   run.sh [options] <board> <suite>...     board: c3 | box | amoled | microbit
#                                           suite: info | abi | natmod | bench | all | clean
#   run.sh ports                            list the serial ports (touches no board)
#
# Options (before the board):
#   --port DEV        the board's port (default: $HWT_PORT_<BOARD>, e.g. HWT_PORT_C3=/dev/ttyACM0;
#                     the micro:bit is found by its USB name when there is exactly one)
#   --wait SECONDS    if the board's lock is held, retry every 15 s for this long (default 0: give up)
#   --who TEXT        who is testing, for the lock's owner file (default: $USER hw-tests)
#   anything else (--tolerance PCT, --sound, --no-reset, --settle S, --log-dir DIR, -v) goes to hwtest.py
#
# Environment: HWT_PYTHON (a Python with mpremote, see requirements.txt; default python3),
# SPOTPEAR_LOCK_DIR (the lock folder, default ~/.cache/spotpear/locks).
# Exit codes: 0 passed, 1 a check failed, 2 could not run, 64 usage, 75 the board's lock is held.
# Nothing here flashes a board: see README.md for that manual step.
set -u
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
PY=${HWT_PYTHON:-python3}

usage() { sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'; exit 64; }

if [ "${1:-}" = "ports" ]; then
  for l in /dev/serial/by-id/*; do
    [ -e "$l" ] || { echo "no serial ports"; exit 0; }
    t=$(readlink -f "$l")
    case "$l" in
      *micro:bit*) kind="micro:bit (DAPLink)";;
      *Espressif*) kind="ESP32 USB-Serial-JTAG (C3 or S3: run 'run.sh <board> info' to see which)";;
      *) kind="other";;
    esac
    held=""; [ -d "${SPOTPEAR_LOCK_DIR:-$HOME/.cache/spotpear/locks}/$(basename "$t")" ] && held="  [locked]"
    echo "$t  $kind$held"
    echo "    $l"
  done
  exit 0
fi

port=""; wait=0; who="${USER:-someone} hw-tests"; pass=()
while [ $# -gt 0 ]; do
  case "$1" in
    --port) port=${2:?}; shift 2;;
    --wait) wait=${2:?}; shift 2;;
    --who) who=${2:?}; shift 2;;
    --tolerance|--settle|--log-dir) pass+=("$1" "${2:?}"); shift 2;;
    --sound|--no-reset|-v|--verbose) pass+=("$1"); shift;;
    -h|--help) usage;;
    -*) echo "run.sh: unknown option $1" >&2; usage;;
    *) break;;
  esac
done
[ $# -ge 2 ] || usage
board=$1; shift

if [ -z "$port" ]; then
  var="HWT_PORT_$(echo "$board" | tr '[:lower:]' '[:upper:]')"
  port=${!var:-}
fi
if [ -z "$port" ] && [ "$board" = microbit ]; then
  found=(/dev/serial/by-id/*micro:bit*)
  [ ${#found[@]} -eq 1 ] && [ -e "${found[0]}" ] && port=$(readlink -f "${found[0]}")
fi
[ -n "$port" ] || { echo "run.sh: give --port (or set HWT_PORT_$(echo "$board" | tr '[:lower:]' '[:upper:]')); run.sh ports lists them" >&2; exit 64; }
port=$(readlink -f "$port")
[ -e "$port" ] || { echo "run.sh: $port does not exist" >&2; exit 2; }
lock=$(basename "$port")

deadline=$(( $(date +%s) + wait ))
while :; do
  "$HERE/with-lock.sh" "$lock" "$who $board $*" -- "$PY" -I "$HERE/hwtest.py" --port "$port" --python "$PY" \
    ${pass[@]+"${pass[@]}"} "$board" "$@"
  rc=$?
  [ $rc -eq 75 ] && [ "$(date +%s)" -lt "$deadline" ] || exit $rc
  echo "run.sh: $lock is busy; trying again in 15 s" >&2
  sleep 15
done
