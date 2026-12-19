#!/usr/bin/env bash
# Run the board-firmware MicroPython test set with the host `micropython` built from the pinned
# MicroPython tree (make unix), in the upstream style: tests/<name>.py must print exactly
# tests/<name>.py.exp.
#
#   tests/run-tests.sh            run everything (+ upstream tests/basics unless SKIP_BASICS=1)
#   UPDATE=1 tests/run-tests.sh   (re)write the .exp files from the current output
#   tests/run-tests.sh name...    run only the named tests
#
# A test picks its board with a "# board: <BOARD>" line in its first three lines (default
# SPOTPEARS3AMOLED143); MICROPYPATH = tests/fakes : boards/<BOARD>/modules : boards/<BOARD> : the driver
# importer's compatibility layer (openblocks/packages/spotpear-boards/compat), last so the board's modules win.
# Tests run with cwd = tests/.work so file-system tests cannot touch the repo.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(dirname "$HERE")
LVMP=${LVMP:-$ROOT/../.tools/micropython}
MP=${MICROPYTHON:-$LVMP/ports/unix/build-standard/micropython}
export SPOTPEAR_PROFILE_JSON=${SPOTPEAR_PROFILE_JSON:-$ROOT/../ble-bridge/docs/profile.json}
export SPOTPEAR_BOARDS_DIR=$ROOT/boards
COMPAT=$ROOT/../openblocks/packages/spotpear-boards/compat

if [ ! -x "$MP" ]; then
    echo "no micropython binary at $MP (run: make unix)"; exit 2
fi

WORK=$HERE/.work
rm -rf "$WORK"; mkdir -p "$WORK"

if [ $# -gt 0 ]; then
    tests=()
    for n in "$@"; do tests+=("$HERE/${n%.py}.py"); done
else
    tests=("$HERE"/*.py)
fi

pass=0; fail=0; failed=()
for t in "${tests[@]}"; do
    name=$(basename "$t" .py)
    board=$(sed -n '1,3s/^# board: *//p' "$t" | head -1)
    [ -z "$board" ] && board=SPOTPEARS3AMOLED143
    mods=$ROOT/boards/$board/modules
    exp=$t.exp
    out=$HERE/$name.out
    (cd "$WORK" && rm -rf ./* && SPOTPEAR_BOARD=$board SPOTPEAR_BOARD_DIR=$ROOT/boards/$board \
        MICROPYPATH="$HERE/fakes:$mods:$ROOT/boards/$board:$COMPAT" "$MP" -X heapsize=8M "$t" > "$out" 2>&1)
    if [ "${UPDATE:-0}" = 1 ]; then
        cp "$out" "$exp"; echo "updated $name.py.exp"; continue
    fi
    if [ -f "$exp" ] && diff -q "$out" "$exp" >/dev/null; then
        pass=$((pass+1)); echo "pass  $name"; rm -f "$out"
    else
        fail=$((fail+1)); failed+=("$name"); echo "FAIL  $name"
        if [ -f "$exp" ]; then diff -u "$exp" "$out" | head -40; else echo "  (no $name.py.exp)"; head -40 "$out"; fi
    fi
done
[ "${UPDATE:-0}" = 1 ] && exit 0
echo "$pass tests passed, $fail failed"
if [ $fail -gt 0 ]; then echo "failed: ${failed[*]}"; exit 1; fi

# Upstream sanity check of the same binary.
if [ "${SKIP_BASICS:-0}" != 1 ] && [ -d "$LVMP/tests/basics" ]; then
    echo "--- upstream tests/basics"
    # PYTHONWARNINGS: CPython 3.14 prints SyntaxWarnings for the try_finally tests into the reference output
    (cd "$LVMP/tests" && MICROPY_MICROPYTHON="$MP" PYTHONWARNINGS=ignore python3 ./run-tests.py -d basics) || exit 1
fi
exit 0
