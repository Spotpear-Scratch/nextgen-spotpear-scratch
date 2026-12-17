#!/bin/bash
# Build MicroPython for the micro:bit V2 (v2.1.2) in one of three forms:
#
# Usage: tools/makecode-import/firmware/build.sh <work dir> [official|mpyload|spotpear]
#   official  the unchanged v2.1.2 firmware, to check the toolchain
#   mpyload   v2.1.2 + microbit-v2.1.2-mpy-load.patch: loads .mpy files (bytecode, viper and
#             native modules) from its filesystem; the proof of concept (the default)
#   spotpear  the SpotPear micro:bit firmware: mpyload + the function table of
#             function-table.txt, the relocation ops that use it (spotpear/spotpear_abi.h,
#             micropython-1.18-spotpear.patch, microbit-v2.1.2-spotpear.patch) and the
#             MakeCode helpers of spotpear/spotpear_pxt.cpp
#
# It needs git, curl, python3 and make. ARM GCC 10.3-2021.10
# goes to ~/.local/arm-gnu, CMake 3.28.3 and pyelftools to a venv in the work dir (the versions
# micro:bit MicroPython's CI uses today; the v2.1.2 release hex was built with an older GCC, so
# "official" gives the same memory map, not the same bytes).
# Results: <work dir>/MICROBIT-<label>.{hex,elf,map}, and mpy_ld_externs.py for native modules.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${1:?usage: build.sh <work dir> [official|mpyload]}
LABEL=${2:-mpyload}
GCC_DIR=$HOME/.local/arm-gnu/gcc-arm-none-eabi-10.3-2021.10
GCC_URL=https://developer.arm.com/-/media/Files/downloads/gnu-rm/10.3-2021.10/gcc-arm-none-eabi-10.3-2021.10-x86_64-linux.tar.bz2
GCC_SHA256=97dbb4f019ad1650b732faffcc881689cedc14e2b7ee863d390e0a41ef16c9a3

mkdir -p "$WORK"
cd "$WORK"

if [ ! -x "$GCC_DIR/bin/arm-none-eabi-gcc" ]; then
  echo "== ARM GCC 10.3-2021.10"
  curl -sSL -o gcc-arm.tar.bz2 "$GCC_URL"
  echo "$GCC_SHA256  gcc-arm.tar.bz2" | sha256sum -c -
  mkdir -p "$HOME/.local/arm-gnu"
  tar xjf gcc-arm.tar.bz2 -C "$HOME/.local/arm-gnu"
  rm gcc-arm.tar.bz2
fi

if [ ! -x venv/bin/cmake ]; then
  echo "== CMake 3.28.3 and pyelftools"
  python3 -m venv venv
  venv/bin/pip install -q cmake==3.28.3 pyelftools
fi

if [ ! -d mpmb ]; then
  echo "== micropython-microbit-v2 v2.1.2"
  git clone -q --depth 1 --branch v2.1.2 https://github.com/microbit-foundation/micropython-microbit-v2.git mpmb
  # Only the two direct submodules: MicroPython's own submodules are not needed (and are gigabytes).
  git -C mpmb submodule update -q --init --depth 1 lib/codal lib/micropython
  # The banner says "MicroPython v1.18" only if git describe finds the tag; without it the
  # banner, and so every address after it, differs from the release.
  git -C mpmb/lib/micropython fetch -q --depth 1 origin tag v1.18
fi

cd mpmb
git checkout -q -- src
git -C lib/micropython checkout -q -- py
rm -f src/codal_port/spotpear_abi.[ch] src/codal_port/spotpear_table.[ch] src/codal_app/spotpear_pxt.cpp
case "$LABEL" in
  official) ;;
  mpyload) git apply "$HERE/microbit-v2.1.2-mpy-load.patch" ;;
  spotpear)
    git apply "$HERE/microbit-v2.1.2-mpy-load.patch"
    git apply "$HERE/microbit-v2.1.2-spotpear.patch"
    git -C lib/micropython apply "$HERE/micropython-1.18-spotpear.patch"
    cp "$HERE/spotpear/spotpear_abi.h" "$HERE/spotpear/spotpear_abi.c" src/codal_port/
    cp "$HERE/spotpear/spotpear_pxt.cpp" src/codal_app/
    python3 -I "$HERE/function-table.py" gen "$HERE/function-table.txt" src/codal_port
    ;;
  *) echo "unknown firmware: $LABEL" >&2; exit 2 ;;
esac

# The linker for native modules, with firmware externs.
if [ ! -f lib/micropython/tools/mpy_ld_externs.py ]; then
  cp lib/micropython/tools/mpy_ld.py lib/micropython/tools/mpy_ld_externs.py
  (cd lib/micropython/tools && patch -s -p2 mpy_ld_externs.py < "$HERE/../cpp/mpy_ld-1.18-externs.patch")
fi

export PATH=$GCC_DIR/bin:$WORK/venv/bin:$PATH
# The banner holds the build date; the v2.1.2 release hex was built on 2023-10-30.
export SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH:-$(date -u -d 2023-10-30 +%s)}
# Host GCC 14+ treats this warning in emitinlinethumb.c as an error; it only affects mpy-cross.
make -C lib/micropython/mpy-cross -j8 CWARN="-Wall -Wno-unterminated-string-initialization" >/dev/null
make -C src -j8
cp src/MICROBIT.hex "$WORK/MICROBIT-$LABEL.hex"
cp lib/codal/build/MICROBIT "$WORK/MICROBIT-$LABEL.elf"
cp lib/codal/build/MICROBIT.map "$WORK/MICROBIT-$LABEL.map"
arm-none-eabi-size "$WORK/MICROBIT-$LABEL.elf"
# The code must end before the filesystem (src/codal_port/filesystem.ld): the linker does not
# check it, and a firmware that runs into it is overwritten by the first file saved.
python3 -I - "$WORK/MICROBIT-$LABEL.elf" src/codal_port/filesystem.ld <<'PY'
import re, subprocess, sys
fs = int(re.search(r"_fs_start\s*=\s*(0x[0-9a-fA-F]+)", open(sys.argv[2]).read()).group(1), 16)
end = 0
for line in subprocess.run(["arm-none-eabi-readelf", "-lW", sys.argv[1]], capture_output=True, text=True).stdout.splitlines():
    f = line.split()
    if f and f[0] == "LOAD" and int(f[3], 16) < fs and int(f[4], 16) > 0:
        end = max(end, int(f[3], 16) + int(f[4], 16))
print(f"flash used up to 0x{end:x}; filesystem at 0x{fs:x}; {fs - end} bytes free")
sys.exit(1 if end > fs else 0)
PY
echo "built $WORK/MICROBIT-$LABEL.hex"
