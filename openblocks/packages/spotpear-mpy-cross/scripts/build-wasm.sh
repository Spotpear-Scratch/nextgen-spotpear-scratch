#!/bin/bash
# Build MicroPython's mpy-cross as WebAssembly, once for each MicroPython version our boards run:
#
#   1.18  micro:bit V2 (MicroPython for micro:bit v2.1.2 is built on MicroPython v1.18; .mpy version 5)
#   1.24  our ESP32 boards on older firmware (lv_micropython acfeb7b, MicroPython 1.24.1; .mpy 6.3)
#   1.29  our ESP32 boards (MicroPython at the pin in board-firmware/Makefile, v1.29.0; .mpy 6.3)
#
# Usage: scripts/build-wasm.sh [work dir]      (default: ~/.cache/spotpear/mpy-cross-wasm)
#
# Everything is pinned: the Emscripten SDK version, the MicroPython commits, and the compiler and
# linker flags below. The results go to wasm/ in this package, with wasm/SHA256SUMS; building again
# from the same pins gives the same bytes (`npm run check:wasm` compares).
#
# The SpotPear patches to both firmwares (tools/makecode-import/firmware/*.patch and
# board-firmware/patches/*.patch) only change the ports (src/ of the micro:bit firmware,
# ports/esp32 and the LVGL binding); none touches py/ or mpy-cross/, so mpy-cross is built from
# the unpatched sources.
#
# Needs: git, make, python3, curl (the Emscripten SDK downloads its own clang, node and binaryen).
# JOBS sets make's parallel jobs (default: the number of CPUs); it does not change the output.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
PKG=$(dirname "$HERE")
REPO=$(cd "$PKG/../../.." && pwd)
WORK=${1:-$HOME/.cache/spotpear/mpy-cross-wasm}
OUT=$PKG/wasm

EMSDK_DIR=${EMSDK_DIR:-$HOME/.cache/spotpear/emsdk}
EMSDK_VERSION=7.0.5

MP118_REPO=https://github.com/micropython/micropython.git
MP118_TAG=v1.18
# The lib/micropython submodule of micropython-microbit-v2 v2.1.2.
MP118_SHA=da4b38e7562dfa451917f9d7f344a7f26de8c7bd

# The lv_micropython that our ESP32 firmware was built from before MicroPython 1.29 (MicroPython 1.24.1);
# boards still running that firmware need .mpy files from this mpy-cross.
MP124_REPO=https://github.com/lvgl/lv_micropython.git
MP124_SHA=acfeb7b7ead9eedc636d2d82c8a8d9908ea5ffac

MP129_REPO=https://github.com/micropython/micropython.git
MP129_TAG=$(sed -n 's/^MICROPYTHON_TAG *?= *\(v[0-9][^ ]*\) *$/\1/p' "$REPO/board-firmware/Makefile")
MP129_SHA=$(sed -n 's/^MICROPYTHON_SHA *?= *\([0-9a-f]\{40\}\) *$/\1/p' "$REPO/board-firmware/Makefile")
if [ -z "$MP129_TAG" ] || [ -z "$MP129_SHA" ]; then
  echo "build-wasm.sh: no MICROPYTHON_TAG or MICROPYTHON_SHA in board-firmware/Makefile" >&2
  exit 1
fi
case "$MP129_TAG" in
  v1.29.*) ;;
  *) echo "build-wasm.sh: board-firmware/Makefile pins MicroPython $MP129_TAG, not 1.29" >&2; exit 1 ;;
esac

mkdir -p "$WORK"

# ---- Emscripten SDK --------------------------------------------------------------------------
if [ ! -d "$EMSDK_DIR/.git" ]; then
  git clone -q https://github.com/emscripten-core/emsdk.git "$EMSDK_DIR"
fi
if [ "$(cat "$EMSDK_DIR/.spotpear-version" 2>/dev/null)" != "$EMSDK_VERSION" ]; then
  git -C "$EMSDK_DIR" fetch -q --tags origin
  git -C "$EMSDK_DIR" checkout -q "$EMSDK_VERSION"
  "$EMSDK_DIR/emsdk" install "$EMSDK_VERSION"
  "$EMSDK_DIR/emsdk" activate "$EMSDK_VERSION" >/dev/null
  echo "$EMSDK_VERSION" > "$EMSDK_DIR/.spotpear-version"
fi
# shellcheck disable=SC1091
source "$EMSDK_DIR/emsdk_env.sh" >/dev/null 2>&1
EMCC_VERSION=$(emcc --version | head -1)
case "$EMCC_VERSION" in
  *" $EMSDK_VERSION "*) ;;
  *) echo "build-wasm.sh: expected emcc $EMSDK_VERSION, got: $EMCC_VERSION" >&2; exit 1 ;;
esac

# ---- MicroPython sources (shallow, one commit each) --------------------------------------------
# fetch <dir> <repo> <sha> [tag]: check out <sha> in <dir>; with a tag, fetch the tag so that
# `git describe` (the version string mpy-cross prints) names it.
fetch() {
  local dir=$1 repo=$2 sha=$3 tag=${4:-}
  if [ ! -d "$dir/.git" ]; then
    git init -q "$dir"
    git -C "$dir" remote add origin "$repo"
  fi
  if [ "$(git -C "$dir" rev-parse -q --verify HEAD 2>/dev/null)" != "$sha" ]; then
    if [ -n "$tag" ]; then
      git -C "$dir" fetch -q --depth 1 origin tag "$tag"
    else
      git -C "$dir" fetch -q --depth 1 origin "$sha"
    fi
    git -C "$dir" checkout -q --detach "$sha"
  fi
  test "$(git -C "$dir" rev-parse HEAD)" = "$sha"
}

fetch "$WORK/micropython-1.18" "$MP118_REPO" "$MP118_SHA" "$MP118_TAG"
fetch "$WORK/micropython-1.24" "$MP124_REPO" "$MP124_SHA"
fetch "$WORK/micropython-1.29" "$MP129_REPO" "$MP129_SHA" "$MP129_TAG"

# ---- Build ------------------------------------------------------------------------------------
# Compiler: -Oz with LTO, no -Werror (clang warns where GCC does not; the sources are fixed by the pins).
# Linker: an ES module factory for browsers and workers (no Node-only code, so bundlers take it as it is;
# src/index.ts runs it in Node too, giving it the compiled .wasm itself), with an in-memory file system;
# src/index.ts writes the source, calls main() with mpy-cross's arguments and reads the .mpy file.
# setjmp/longjmp (MicroPython's nlr) use WebAssembly exception handling.
COMMON_CFLAGS="-sSUPPORT_LONGJMP=wasm"
LDFLAGS_EM="-sSUPPORT_LONGJMP=wasm -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createMpyCross \
  -sENVIRONMENT=web,worker -sINVOKE_RUN=0 -sEXIT_RUNTIME=0 \
  -sEXPORTED_RUNTIME_METHODS=callMain,FS -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=262144 \
  -sINITIAL_MEMORY=4194304 -sMAXIMUM_MEMORY=268435456 -Oz -flto"

# build <version>: build mpy-cross-<version>.{mjs,wasm} into $OUT.
build() {
  local ver=$1
  local tree=$WORK/micropython-$ver
  local port=$tree/mpy-cross-wasm
  local build=$WORK/build-$ver
  # A copy of mpy-cross/ beside it (the Makefile finds py/ at ../py) with our gc_collect.
  rm -rf "$port" "$build"
  mkdir -p "$port"
  cp "$tree"/mpy-cross/{Makefile,main.c,mpconfigport.h,mphalport.h,qstrdefsport.h} "$port/"
  cp "$HERE/gccollect-wasm.c" "$port/gccollect.c"
  # Fixed build date and time in the version header, so that the build is reproducible.
  SOURCE_DATE_EPOCH=$(git -C "$tree" log -1 --format=%ct) \
  make -C "$port" -j"${JOBS:-$(nproc 2>/dev/null || echo 4)}" \
    CC=emcc CPP="emcc -E" SIZE=true STRIP=true \
    BUILD="$build" PROG="mpy-cross-$ver.mjs" \
    COPT="-Oz -flto" CWARN="-Wall -Wno-unused-parameter -Wno-array-bounds" CFLAGS_EXTRA="$COMMON_CFLAGS" \
    LDFLAGS_ARCH="" LDFLAGS_EXTRA="$LDFLAGS_EM" >/dev/null
  local prog=$build/mpy-cross-$ver.mjs
  [ -f "$prog" ] || prog=$port/mpy-cross-$ver.mjs # MicroPython 1.18 puts PROG beside the Makefile
  cp "$prog" "${prog%.mjs}.wasm" "$OUT/"
  chmod 644 "$OUT/mpy-cross-$ver.mjs" "$OUT/mpy-cross-$ver.wasm"
}

mkdir -p "$OUT"
build 1.18
build 1.24
build 1.29

cat > "$OUT/BUILD-INFO.txt" <<EOF
Built by scripts/build-wasm.sh; do not edit.
emcc: $EMCC_VERSION
mpy-cross-1.18: $MP118_REPO $MP118_TAG ($MP118_SHA)
mpy-cross-1.24: $MP124_REPO $MP124_SHA
mpy-cross-1.29: $MP129_REPO $MP129_TAG ($MP129_SHA)
EOF
(cd "$OUT" && sha256sum BUILD-INFO.txt mpy-cross-1.18.mjs mpy-cross-1.18.wasm mpy-cross-1.24.mjs mpy-cross-1.24.wasm \
  mpy-cross-1.29.mjs mpy-cross-1.29.wasm > SHA256SUMS)
ls -l "$OUT"
