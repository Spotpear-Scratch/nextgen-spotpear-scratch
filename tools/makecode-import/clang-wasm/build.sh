#!/bin/sh
# Build clang as a WebAssembly (WASI preview 1) program with one back end, for compiling C and C++
# to native MicroPython modules in the browser (README.MakeCode.md, section 5.3):
#   arm     the ARM back end (Cortex-M4 objects for the micro:bit), from YoWASP's LLVM fork
#   xtensa  the Xtensa back end (ESP32-S3 objects, windowed ABI), from Espressif's LLVM fork
#   riscv   the RISC-V back end (ESP32-C3 objects, rv32imc/ilp32), from YoWASP's LLVM fork
# One back end per file keeps the browser's download small.
#
# @yowasp/clang on npm only has the WebAssembly back end (`clang --print-targets` lists wasm32
# and wasm64), so it cannot make ARM objects. This script builds the same LLVM fork (YoWASP's,
# patched to run under WASI) with LLVM_TARGETS_TO_BUILD=ARM, following YoWASP's own build.sh
# (github.com/YoWASP/clang) but building only the `clang` program and without LTO.
#
# Upstream LLVM's Xtensa back end is experimental and its clang knows no Xtensa CPU, ABI or
# floating-point arguments (section 6.3, 2026-12-17), so the Xtensa build takes Espressif's fork
# (the LLVM behind ESP-IDF's esp-clang) at a release of the same LLVM version, with YoWASP's WASI
# patch (llvm-wasi-yowasp.patch) on top. RISC-V is a full upstream target, and the ESP32-C3 needs
# nothing from Espressif's fork (its RISC-V changes are for the ESP32-P4's vector extension), so
# the RISC-V build takes the same source as the ARM one.
#
# Usage: build.sh WORK_DIR [JOBS] [arm|xtensa|riscv]
# Output: WORK_DIR/out/clang.wasm and WORK_DIR/out/clang-resource-headers/ (clang's own headers).
# Use a separate WORK_DIR per back end.
# Needs: git, curl, patch, cmake (3.28 or later), ninja, a host C++ compiler; about 4 GB of disk and
# 40 minutes with 12 jobs.
set -eu
HERE=$(dirname "$(realpath "$0")")

WORK=$(realpath "${1:?usage: build.sh WORK_DIR [JOBS] [arm|xtensa|riscv]}")
JOBS=${2:-$(nproc)}
ARCH=${3:-arm}
case "$ARCH" in
arm)
  LLVM_REPO=https://github.com/YoWASP/llvm-project.git
  # The commit YoWASP/clang pins (github.com/YoWASP/clang, llvm-src submodule): LLVM 22.1.0.
  LLVM_COMMIT=97196c8eeb1d495fa43bb8af2fb26af5ef5b89fb
  TARGETS=${TARGETS:-ARM}
  EXPERIMENTAL_TARGETS=
  DEFAULT_TRIPLE=thumbv7em-none-eabi
  PATCHES=
  ;;
riscv)
  LLVM_REPO=https://github.com/YoWASP/llvm-project.git
  # The same commit as the ARM build: LLVM 22.1.0.
  LLVM_COMMIT=97196c8eeb1d495fa43bb8af2fb26af5ef5b89fb
  TARGETS=RISCV
  EXPERIMENTAL_TARGETS=
  DEFAULT_TRIPLE=riscv32-unknown-elf
  PATCHES=
  ;;
xtensa)
  LLVM_REPO=https://github.com/espressif/llvm-project.git
  # Espressif's release esp-22.1.4_20260825: LLVM 22.1.4.
  LLVM_COMMIT=3f19539fb25df04eb74664ddf9dc81574953192c
  # Xtensa is one of LLVM's experimental targets, which have their own list.
  TARGETS=
  EXPERIMENTAL_TARGETS=Xtensa
  DEFAULT_TRIPLE=xtensa-esp-unknown-elf
  PATCHES=llvm-wasi-yowasp.patch
  ;;
*)
  echo "build.sh: unknown back end $ARCH (arm, xtensa or riscv)" >&2
  exit 1
  ;;
esac
WASI_SDK=wasi-sdk-29.0-x86_64-linux
WASI_SDK_URL=https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-29/$WASI_SDK.tar.gz

mkdir -p "$WORK"
cd "$WORK"

if [ ! -d llvm-src/.git ]; then
  git init -q llvm-src
  git -C llvm-src remote add origin "$LLVM_REPO"
  git -C llvm-src fetch -q --depth 1 origin "$LLVM_COMMIT"
  git -C llvm-src checkout -q FETCH_HEAD
  for p in $PATCHES; do (cd llvm-src && patch -p1 -s --no-backup-if-mismatch < "$HERE/$p"); done
  # The fork's WASI close() returns a stale errno, so clang fails on writing an object
  # ("IO failure on output stream") after any header search that missed.
  git -C llvm-src apply "$HERE/llvm-wasi-close.patch"
fi
[ -d "$WASI_SDK" ] || curl -sSL "$WASI_SDK_URL" | tar xzf -
SDK="$WORK/$WASI_SDK"

# Host tools that generate sources during the build.
if [ ! -x tblgen/bin/clang-tblgen ]; then
  cmake -G Ninja -B tblgen -S llvm-src/llvm \
    -DCMAKE_BUILD_TYPE=Release \
    -DLLVM_TARGETS_TO_BUILD="$TARGETS" -DLLVM_EXPERIMENTAL_TARGETS_TO_BUILD="$EXPERIMENTAL_TARGETS" \
    -DLLVM_ENABLE_PROJECTS=clang \
    -DLLVM_INCLUDE_TESTS=OFF -DLLVM_INCLUDE_EXAMPLES=OFF -DLLVM_INCLUDE_BENCHMARKS=OFF \
    -DLLVM_INCLUDE_DOCS=OFF -DCLANG_INCLUDE_TESTS=OFF -DCLANG_BUILD_TOOLS=OFF
  ninja -C tblgen -j "$JOBS" llvm-tblgen clang-tblgen
fi

CFLAGS="--sysroot $SDK/share/wasi-sysroot -mcpu=lime1 -D_WASI_EMULATED_MMAN"
# Clang needs a large stack for C++; 4 GB of memory at most.
LDFLAGS="--sysroot $SDK/share/wasi-sysroot -lwasi-emulated-mman -Wl,--max-memory=4294967296 -Wl,-z,stack-size=8388608,--stack-first -Wl,--strip-all"
# wasi-sdk's Platform/WASI.cmake, for CMake versions that do not know WASI.
cat > toolchain-wasi.cmake <<END
list(APPEND CMAKE_MODULE_PATH $SDK/share/cmake)
set(CMAKE_SYSTEM_NAME WASI)
set(CMAKE_SYSTEM_VERSION 1)
set(CMAKE_SYSTEM_PROCESSOR wasm32)
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE ONLY)
set(CMAKE_C_COMPILER $SDK/bin/clang)
set(CMAKE_C_COMPILER_TARGET wasm32-wasip1)
set(CMAKE_CXX_COMPILER $SDK/bin/clang++)
set(CMAKE_CXX_COMPILER_TARGET wasm32-wasip1)
set(CMAKE_LINKER $SDK/bin/wasm-ld)
set(CMAKE_AR $SDK/bin/ar)
set(CMAKE_RANLIB $SDK/bin/ranlib)
set(CMAKE_C_FLAGS "$CFLAGS")
set(CMAKE_CXX_FLAGS "$CFLAGS")
set(CMAKE_EXE_LINKER_FLAGS "$LDFLAGS")
END

cmake -G Ninja -B build -S llvm-src/llvm \
  -DCMAKE_TOOLCHAIN_FILE="$WORK/toolchain-wasi.cmake" \
  -DLLVM_NATIVE_TOOL_DIR="$WORK/tblgen/bin" \
  -DCMAKE_BUILD_TYPE=MinSizeRel \
  -DLLVM_ENABLE_ASSERTIONS=OFF -DLLVM_PARALLEL_LINK_JOBS=1 \
  -DLLVM_BUILD_SHARED_LIBS=OFF -DLLVM_ENABLE_PIC=OFF -DLLVM_BUILD_STATIC=ON \
  -DLLVM_ENABLE_THREADS=OFF \
  -DLLVM_ENABLE_ZLIB=OFF -DLLVM_ENABLE_ZSTD=OFF -DLLVM_ENABLE_LIBXML2=OFF -DLLVM_ENABLE_TERMINFO=OFF \
  -DLLVM_BUILD_RUNTIME=OFF -DLLVM_BUILD_TOOLS=OFF -DLLVM_INCLUDE_UTILS=OFF -DLLVM_BUILD_UTILS=OFF \
  -DLLVM_INCLUDE_RUNTIMES=OFF -DLLVM_INCLUDE_EXAMPLES=OFF -DLLVM_INCLUDE_TESTS=OFF \
  -DLLVM_INCLUDE_BENCHMARKS=OFF -DLLVM_INCLUDE_DOCS=OFF \
  -DLLVM_TARGETS_TO_BUILD="$TARGETS" -DLLVM_EXPERIMENTAL_TARGETS_TO_BUILD="$EXPERIMENTAL_TARGETS" \
  -DLLVM_DEFAULT_TARGET_TRIPLE=$DEFAULT_TRIPLE \
  -DLLVM_ENABLE_PROJECTS=clang \
  -DCLANG_ENABLE_ARCMT=OFF -DCLANG_ENABLE_STATIC_ANALYZER=OFF -DCLANG_ENABLE_OBJC_REWRITER=OFF \
  -DCLANG_INCLUDE_TESTS=OFF -DCLANG_BUILD_TOOLS=OFF -DCLANG_BUILD_EXAMPLES=OFF -DCLANG_INCLUDE_DOCS=OFF \
  -DCLANG_PLUGIN_SUPPORT=OFF \
  -DCLANG_RESOURCE_DIR=/clang
ninja -C build -j "$JOBS" clang clang-resource-headers

mkdir -p out
cp build/bin/clang out/clang.wasm
rm -rf out/clang-resource-headers
cp -r build/lib/clang/*/include out/clang-resource-headers 2>/dev/null || cp -r build/clang/include out/clang-resource-headers
ls -l out/clang.wasm
