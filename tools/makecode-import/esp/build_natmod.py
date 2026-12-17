#!/usr/bin/env python3
"""Build a MicroPython native C module (.mpy) for our ESP32 firmwares (MicroPython 1.24.1).

The C3 boards are RISC-V (rv32imc) and the S3 boards Xtensa (xtensawin). MicroPython 1.24.1's own
mpy_ld cannot link RISC-V native modules (support came in 1.25), so the module is linked with a newer
mpy_ld (pinned below) while everything that has to match the firmware comes from the firmware's tree:

  1. config header: the firmware's mpy_ld --preprocess (1.24.1 puts the mp_int_t typedefs there;
     1.29 moved them into mpconfig.h). Both versions share the same 165 static qstrs.
  2. compile: the firmware's py/dynruntime.h, so the module calls the firmware's function table;
     the ESP-IDF's GCC (the compiler the firmware is built with).
  3. link: the newer mpy_ld, which also links libgcc (and libm with --libm) and memset/memcpy/memmove.

The .mpy format (6.3) is the same from 1.24.1 to 1.29, so the result loads on our firmware. Checked on
the C3 MiniTV 2026-12-17 with MicroPython's natmod examples features0 and features1
(README.MakeCode.md, section 6.3).

Example:
  build_natmod.py --arch rv32imc --src features0.c --module features0 \\
      --firmware .tools/lv_micropython --out build/features0
"""

import argparse
import glob
import os
import shlex
import subprocess
import sys

# The mpy_ld used for linking: the newest release, fetched once (only tools/ and py/).
MPY_LD_REPO = "https://github.com/micropython/micropython.git"
MPY_LD_TAG = "v1.29.0"
DEFAULT_CACHE = os.path.expanduser("~/.cache/spotpear/micropython-" + MPY_LD_TAG)

ESPRESSIF_TOOLS = os.path.expanduser("~/.espressif/tools")
# The firmware is built with ESP-IDF 5.2.2, whose toolchains are esp-13.2.0.
TOOLCHAINS = {
    "rv32imc": ("riscv32-esp-elf", "riscv32-esp-elf-gcc", ["-march=rv32imc", "-mabi=ilp32", "-mno-relax"]),
    "xtensawin": ("xtensa-esp-elf", "xtensa-esp32s3-elf-gcc", []),
}


def run(cmd, **kw):
    print("+", " ".join(shlex.quote(c) for c in cmd[:5]), "..." if len(cmd) > 5 else "")
    return subprocess.run(cmd, check=True, **kw)


def fetch_mpy_ld(cache):
    """A shallow, sparse checkout of the pinned MicroPython release: just tools/ and py/."""
    if os.path.exists(os.path.join(cache, "tools", "mpy_ld.py")):
        return cache
    os.makedirs(os.path.dirname(cache), exist_ok=True)
    run(["git", "clone", "-q", "--depth", "1", "--filter=blob:none", "--sparse",
         "--branch", MPY_LD_TAG, MPY_LD_REPO, cache])
    run(["git", "-C", cache, "sparse-checkout", "set", "tools", "py"])
    return cache


def find_gcc(arch, version):
    folder, name, flags = TOOLCHAINS[arch]
    pattern = os.path.join(ESPRESSIF_TOOLS, folder, version, folder, "bin", name)
    found = sorted(glob.glob(pattern))
    if not found:
        raise SystemExit("no %s under %s (install the ESP-IDF tools)" % (name, pattern))
    return found[-1], flags


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--arch", required=True, choices=sorted(TOOLCHAINS))
    ap.add_argument("--src", action="append", required=True, help="C source (repeatable)")
    ap.add_argument("--module", required=True, help="module name: the .mpy file is <module>.mpy")
    ap.add_argument("--firmware", required=True, help="the firmware's MicroPython tree (.tools/lv_micropython)")
    ap.add_argument("--out", required=True, help="build directory")
    ap.add_argument("--mpy-ld-tree", default=None, help="MicroPython tree whose mpy_ld links (default: fetch %s)" % MPY_LD_TAG)
    ap.add_argument("--toolchain", default="esp-13.2.0_*", help="ESP-IDF toolchain version folder (glob)")
    ap.add_argument("--float", default="float", choices=["none", "float", "double"])
    ap.add_argument("--libm", action="store_true", help="also link the toolchain's libm (sin, exp, ...)")
    ap.add_argument("--python", default=sys.executable, help="Python with the pyelftools and ar packages")
    a = ap.parse_args()

    # mpy_ld reads the object with pyelftools and libgcc.a with the ar package
    if subprocess.run([a.python, "-c", "import elftools, ar"], capture_output=True).returncode:
        raise SystemExit("%s needs the pyelftools and ar packages: %s -m pip install pyelftools ar"
                         % (a.python, a.python))

    ld_tree = a.mpy_ld_tree or fetch_mpy_ld(DEFAULT_CACHE)
    new_ld = os.path.join(ld_tree, "tools", "mpy_ld.py")
    old_ld = os.path.join(a.firmware, "tools", "mpy_ld.py")
    gcc, arch_flags = find_gcc(a.arch, a.toolchain)
    os.makedirs(a.out, exist_ok=True)
    config_h = os.path.abspath(os.path.join(a.out, a.module + ".config.h"))

    # 1. the config header from the firmware's own mpy_ld
    run([a.python, old_ld, "--arch", a.arch, "--preprocess", "-o", config_h] + a.src)

    # 2. compile against the firmware's headers
    cflags = [
        "-I" + a.out, "-I" + a.firmware, "-std=c99", "-Os", "-Wall", "-Werror", "-DNDEBUG", "-DNO_QSTR",
        "-DMICROPY_ENABLE_DYNRUNTIME", "-DMP_CONFIGFILE=<%s>" % config_h,
        "-fpic", "-fno-common", "-U_FORTIFY_SOURCE",
        "-DMICROPY_FLOAT_IMPL=MICROPY_FLOAT_IMPL_" + a.float.upper(),
    ] + arch_flags
    objs = []
    for src in a.src:
        obj = os.path.join(a.out, os.path.splitext(os.path.basename(src))[0] + ".o")
        run([gcc] + cflags + ["-c", src, "-o", obj])
        objs.append(obj)

    # 3. link with the newer mpy_ld, with libgcc (and libm) from the same toolchain
    libs = [subprocess.run([gcc] + arch_flags + ["--print-libgcc-file-name"], check=True,
                           capture_output=True, text=True).stdout.strip()]
    if a.libm:
        libs.append(subprocess.run([gcc] + arch_flags + ["--print-file-name=libm.a"], check=True,
                                   capture_output=True, text=True).stdout.strip())
    out_mpy = os.path.abspath(os.path.join(a.out, a.module + ".mpy"))
    cmd = [a.python, os.path.abspath(new_ld), "--arch", a.arch, "--qstrs", config_h, "-o", out_mpy]
    for lib in libs:
        cmd += ["-l", lib]
    # run in the build directory: mpy_ld keeps its .mpy_ld_cache-<arch> (libraries unpacked) where it runs
    run(cmd + [os.path.abspath(obj) for obj in objs], cwd=a.out)
    print("wrote %s (%d bytes)" % (out_mpy, os.path.getsize(out_mpy)))


if __name__ == "__main__":
    main()
