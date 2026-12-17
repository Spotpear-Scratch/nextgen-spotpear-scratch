#!/bin/sh
# Build clang as a WebAssembly (WASI preview 1) program with the ARM back end, for compiling
# MakeCode extension C++ to Cortex-M4 objects in the browser (README.MakeCode.md, section 5.3).
#
# @yowasp/clang on npm only has the WebAssembly back end (`clang --print-targets` lists wasm32
# and wasm64), so it cannot make ARM objects. This script builds the same LLVM fork (YoWASP's,
# patched to run under WASI) with LLVM_TARGETS_TO_BUILD=ARM, following YoWASP's own build.sh
# (github.com/YoWASP/clang) but building only the `clang` program and without LTO.
#
# Usage: build.sh WORK_DIR [JOBS]
# Output: WORK_DIR/out/clang.wasm and WORK_DIR/out/clang-resource-headers/ (clang's own headers).
# Needs: git, curl, cmake (3.28 or later), ninja, a host C++ compiler; about 4 GB of disk and
# 40 minutes with 12 jobs.
set -eu
HERE=$(dirname "$(realpath "$0")")

WORK=$(realpath "${1:?usage: build.sh WORK_DIR [JOBS]}")
JOBS=${2:-$(nproc)}
LLVM_REPO=https://github.com/YoWASP/llvm-project.git
# The commit YoWASP/clang pins (github.com/YoWASP/clang, llvm-src submodule): LLVM 22.1.0.
LLVM_COMMIT=97196c8eeb1d495fa43bb8af2fb26af5ef5b89fb
WASI_SDK=wasi-sdk-29.0-x86_64-linux
WASI_SDK_URL=https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-29/$WASI_SDK.tar.gz
TARGETS=${TARGETS:-ARM}

mkdir -p "$WORK"
cd "$WORK"

if [ ! -d llvm-src/.git ]; then
  git init -q llvm-src
  git -C llvm-src remote add origin "$LLVM_REPO"
  git -C llvm-src fetch -q --depth 1 origin "$LLVM_COMMIT"
  git -C llvm-src checkout -q FETCH_HEAD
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
    -DLLVM_TARGETS_TO_BUILD="$TARGETS" \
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
  -DLLVM_ENABLE_ASSERTIONS=OFF \
  -DLLVM_BUILD_SHARED_LIBS=OFF -DLLVM_ENABLE_PIC=OFF -DLLVM_BUILD_STATIC=ON \
  -DLLVM_ENABLE_THREADS=OFF \
  -DLLVM_ENABLE_ZLIB=OFF -DLLVM_ENABLE_ZSTD=OFF -DLLVM_ENABLE_LIBXML2=OFF -DLLVM_ENABLE_TERMINFO=OFF \
  -DLLVM_BUILD_RUNTIME=OFF -DLLVM_BUILD_TOOLS=OFF -DLLVM_INCLUDE_UTILS=OFF -DLLVM_BUILD_UTILS=OFF \
  -DLLVM_INCLUDE_RUNTIMES=OFF -DLLVM_INCLUDE_EXAMPLES=OFF -DLLVM_INCLUDE_TESTS=OFF \
  -DLLVM_INCLUDE_BENCHMARKS=OFF -DLLVM_INCLUDE_DOCS=OFF \
  -DLLVM_TARGETS_TO_BUILD="$TARGETS" \
  -DLLVM_DEFAULT_TARGET_TRIPLE=thumbv7em-none-eabi \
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
