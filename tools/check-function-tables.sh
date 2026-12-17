#!/usr/bin/env bash
# The append-only rule of the SpotPear firmwares' function tables. A native module (a MakeCode extension's C++) refers
# to a firmware symbol by its index in the table, so for one ABI a table may only grow at the end. Each table is
# checked (tools/makecode-import/firmware/function-table.py check) against
#   - its committed baseline, function-table.baseline.txt next to it: the table as of the last firmware release, or,
#     before the first release, as first committed. Copy the table over it when that firmware is released.
#   - the table in the newest firmware release tag of that firmware, when the tags are there (CI fetches them) and
#     that release has the table, so a baseline left behind after a release is caught too.
# Removing, reordering or changing an entry fails; appending passes, and so does a new ABI (a new list).
#
#   tools/check-function-tables.sh
set -euo pipefail
REPO=$(cd "$(dirname "$0")/.." && pwd)
TOOL=$REPO/tools/makecode-import/firmware/function-table.py

# <table> <the release tags of the firmware built with it>
TABLES=(
    "tools/makecode-import/firmware/function-table.txt fw-bbc-microbit-*_spotpear*"
    "board-firmware/cmodules/spotpear_codal/function-table.txt fw-spotpear-*"
)

fail=0
for t in "${TABLES[@]}"; do
    read -r table pattern <<< "$t"
    baseline=${table%.txt}.baseline.txt
    echo "--- $table"
    if [ -f "$REPO/$baseline" ]; then
        echo "against $baseline:"
        python3 -I "$TOOL" check "$REPO/$baseline" "$REPO/$table" || fail=1
    else
        echo "no $baseline: commit the table as released (or as first committed) there"; fail=1
    fi
    release=""
    for tag in $(git -C "$REPO" tag -l "$pattern" --sort=-creatordate); do
        if git -C "$REPO" cat-file -e "$tag:$table" 2>/dev/null; then release=$tag; break; fi
    done
    if [ -n "$release" ]; then
        echo "against release $release:"
        python3 -I "$TOOL" check <(git -C "$REPO" show "$release:$table") "$REPO/$table" || fail=1
    else
        echo "(no release tag $pattern with this table)"
    fi
done
exit $fail
