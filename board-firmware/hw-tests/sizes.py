#!/usr/bin/env python3
"""Size report for built images, before a release (off-board: no board is touched).

    sizes.py SPOTPEARC3 path/to/build-SPOTPEARC3/micropython.bin [SPOTPEARS3LCD128BOX other.bin ...]
    sizes.py --min-free 131072 SPOTPEARC3 micropython.bin

For each image: its size, the board's app slot (the first app partition of
boards/<BOARD>/partitions.csv: factory on the C3, ota_0 on the S3 boards) and what is left.
FAIL when less than --min-free bytes are left (default 64 KiB), or the image does not fit.
Static RAM is not in here: run the ESP-IDF's `idf.py size` (esp_idf_size) on the build for that.
"""

import argparse
import os
import sys

BOARDS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "boards")


def parse_size(text):
    """'0x300000', '3M', '4096K' or '65536' in bytes."""
    t = text.strip()
    mult = 1
    if t[-1:] in ("K", "k"):
        mult, t = 1024, t[:-1]
    elif t[-1:] in ("M", "m"):
        mult, t = 1024 * 1024, t[:-1]
    return int(t, 0) * mult


def parse_partitions(text):
    """Rows of an ESP-IDF partitions.csv: [(name, type, subtype, offset, size)] (offset None if empty)."""
    rows = []
    for line in text.splitlines():
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        cols = [c.strip() for c in line.split(",")]
        if len(cols) < 5:
            continue
        name, ptype, sub, off, size = cols[:5]
        rows.append((name, ptype, sub, parse_size(off) if off else None, parse_size(size)))
    return rows


def app_slot(rows):
    """(name, size) of the first app partition."""
    for name, ptype, sub, off, size in rows:
        if ptype == "app":
            return name, size
    raise ValueError("no app partition")


def report(board, image, min_free, boards_dir=BOARDS_DIR):
    """(ok, line) for one image."""
    with open(os.path.join(boards_dir, board, "partitions.csv")) as f:
        slot, slot_size = app_slot(parse_partitions(f.read()))
    size = os.path.getsize(image)
    free = slot_size - size
    ok = free >= min_free
    line = "%s %s: image %s bytes, %s slot %s bytes, %s bytes free (%.1f%%)" % (
        "PASS" if ok else "FAIL", board, format(size, ","), slot, format(slot_size, ","), format(free, ","),
        free * 100.0 / slot_size)
    return ok, line


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--min-free", type=int, default=64 * 1024, help="bytes that must stay free in the app slot")
    ap.add_argument("pairs", nargs="+", metavar="BOARD IMAGE")
    o = ap.parse_args(argv)
    if len(o.pairs) % 2:
        ap.error("give BOARD IMAGE pairs")
    ok = True
    for board, image in zip(o.pairs[::2], o.pairs[1::2]):
        good, line = report(board, image, o.min_free)
        print(line)
        ok = ok and good
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
