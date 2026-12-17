#!/bin/sh
# Put the pinned C++ compiler (clang.wasm.gz) onto the site, the way site_firmware.py puts the
# firmware images there: a page reads it from its own site, because a release download has no
# CORS header. The release is the one the pin file names (toolchain/clang-wasm.json for the ARM back end,
# toolchain/clang-wasm-xtensa.json for the Xtensa one, toolchain/clang-wasm-riscv.json for RISC-V); the file
# must match both
# the release's SHA256SUMS and the pin, or nothing is placed and the step fails. If the release
# does not exist yet, the step warns and places nothing.
#
# Usage: site-toolchain.sh PIN_FILE SITE_STATIC_DIR REPO
#   e.g. site-toolchain.sh toolchain/clang-wasm.json site/static owner/name
# Places SITE_STATIC_DIR/toolchain/clang/<tag>/clang.wasm.gz and SHA256SUMS. Needs gh, python3.
set -eu
PIN=${1:?usage: site-toolchain.sh PIN_FILE SITE_STATIC_DIR REPO}
STATIC=${2:?usage: site-toolchain.sh PIN_FILE SITE_STATIC_DIR REPO}
REPO=${3:?usage: site-toolchain.sh PIN_FILE SITE_STATIC_DIR REPO}

field() { python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$PIN" "$1"; }
TAG=$(field tag)
FILE=$(field file)
SHA=$(field sha256)
case "$TAG" in toolchain-clang-wasm-*) ;; *) echo "$PIN: tag $TAG is not a toolchain release" >&2; exit 1;; esac
[ "$FILE" = clang.wasm.gz ] || { echo "$PIN: file must be clang.wasm.gz" >&2; exit 1; }

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
if ! gh release view "$TAG" --repo "$REPO" > /dev/null 2>&1; then
  # Not built yet (the toolchain-clang-wasm workflow is run by hand): the site goes out without the
  # compiler and the editor says so when an import has C++. A release that exists but does not match
  # still fails below.
  echo "::warning::$REPO has no release $TAG yet: the site has no C++ compiler for MakeCode extensions"
  exit 0
fi
gh release download "$TAG" --repo "$REPO" --dir "$WORK" --pattern clang.wasm.gz --pattern SHA256SUMS
(cd "$WORK" && sha256sum -c SHA256SUMS)
ACTUAL=$(sha256sum "$WORK/clang.wasm.gz" | cut -d' ' -f1)
if [ "$ACTUAL" != "$SHA" ]; then
  echo "clang.wasm.gz of $TAG is $ACTUAL, but $PIN pins $SHA" >&2
  exit 1
fi
OUT="$STATIC/toolchain/clang/$TAG"
mkdir -p "$OUT"
cp "$WORK/clang.wasm.gz" "$WORK/SHA256SUMS" "$OUT/"
echo "  toolchain: $TAG -> $OUT"
