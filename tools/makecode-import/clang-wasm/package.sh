#!/bin/sh
# Package a clang.wasm built by build.sh the way the editor downloads it: clang.wasm.gz and its
# SHA256SUMS, next to the input. Prints the pin (toolchain/clang-wasm.json) for that file.
# For the development server, put the firmware's header bundle (spotpear-microbit-abi<n>.headers.tar.gz,
# from @spotpear/native-build's scripts/make-headers.ts) in DIR first: SHA256SUMS lists it too.
#
# Usage: package.sh DIR TAG
#   DIR  the folder holding clang.wasm (build.sh's WORK_DIR/out, or ~/.cache/spotpear/clang-wasm
#        for the development server)
#   TAG  the release it is published as: toolchain-clang-wasm-<llvm version>-<n> for the ARM back end,
#        toolchain-clang-wasm-xtensa-<llvm version>-<n> for the Xtensa one (pinned in
#        toolchain/clang-wasm-xtensa.json), toolchain-clang-wasm-riscv-<llvm version>-<n> for RISC-V
#        (toolchain/clang-wasm-riscv.json)
set -eu
DIR=$(realpath "${1:?usage: package.sh DIR TAG}")
TAG=${2:?usage: package.sh DIR TAG}
case "$TAG" in
toolchain-clang-wasm-xtensa-*) NAME=xtensa ;;
toolchain-clang-wasm-riscv-*) NAME=riscv ;;
*) NAME= ;;
esac
LLVM=$(printf '%s' "${TAG#toolchain-clang-wasm-${NAME:+$NAME-}}" | sed -n 's/^\([0-9][0-9.]*\)-[0-9][0-9]*$/\1/p')
case "$TAG" in toolchain-clang-wasm-*) ;; *) LLVM= ;; esac
[ -n "$LLVM" ] || { echo "TAG must look like toolchain-clang-wasm-22.1.0-1, toolchain-clang-wasm-xtensa-22.1.4-1 or toolchain-clang-wasm-riscv-22.1.0-1" >&2; exit 1; }
BACKEND=
[ -z "$NAME" ] || BACKEND="
  \"backend\": \"$NAME\","
cd "$DIR"
[ -f clang.wasm ] || { echo "$DIR/clang.wasm not found" >&2; exit 1; }
# -n leaves out the name and time, so the same clang.wasm always gives the same file.
gzip -9 -n -c clang.wasm > clang.wasm.gz
SHA=$(sha256sum clang.wasm.gz | cut -d' ' -f1)
# Header bundles next to it (the development server's folder) are listed too: the editor checks them against it.
sha256sum clang.wasm.gz $(ls ./*.headers.tar.gz 2>/dev/null | sed 's#^\./##') > SHA256SUMS
SIZE=$(wc -c < clang.wasm.gz | tr -d ' ')
cat <<END
{
  "tag": "$TAG",$BACKEND
  "llvm": "$LLVM",
  "file": "clang.wasm.gz",
  "size": $SIZE,
  "sha256": "$SHA"
}
END
