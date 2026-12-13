# Boot script for the SpotPear S3 LCD 1.28 BOX board (frozen with opt=3).
#
# 0. Drive the power-hold line (GPIO3) high so the battery power path stays latched (power.hold).
# 1. Mount the user "vfs" LittleFS at / (format on first boot via inisetup).
# 2. Mount the read-mostly "assets" LittleFS at /assets (format if empty).
# 3. Mount a micro-SD card, when one is in the slot, at /sd (docs/design-lcd-128-box.md decision 5).
# 4. Recovery: BOOT (GPIO0, active low) held during the first 100 ms after boot deletes main.py,
#    so a program that hangs the board can always be cleared without a flasher.
import gc
import vfs

try:
    import power

    power.hold(True)
except Exception as _e:
    print("power hold:", _e)

from flashbdev import bdev

try:
    if bdev:
        vfs.mount(bdev, "/")
except OSError:
    import inisetup

    inisetup.setup()


def _mount_assets():
    try:
        from esp32 import Partition

        parts = Partition.find(Partition.TYPE_DATA, label="assets")
        if not parts:
            return
        p = parts[0]
        try:
            fs = vfs.VfsLfs2(p)
        except OSError:
            vfs.VfsLfs2.mkfs(p)
            fs = vfs.VfsLfs2(p)
        import os

        # A mount point needs no directory; one left by earlier images makes os.listdir("/")
        # show "assets" twice (the mount and the directory), so an empty leftover goes.
        try:
            os.rmdir("/assets")
        except OSError:
            pass
        vfs.mount(fs, "/assets")
    except Exception:
        pass


_mount_assets()


def _mount_sd():
    """Mount a FAT micro-SD card at /sd. An empty slot (an OSError) is not an error; anything else is printed, so a
    card that never mounts says why (the d0= keyword the firmware did not take went unnoticed until 2026-12-13)."""
    try:
        import os
        from machine import SDCard

        # SD mode, 1 bit: the pins go through the S3's GPIO matrix (cmd= / data=: patch 0006 of the pinned MicroPython)
        sd = SDCard(slot=1, width=1, sck=17, cmd=18, data=(21,))
        fs = vfs.VfsFat(sd)
        try:
            os.rmdir("/sd")  # no directory under a mount point (see _mount_assets)
        except OSError:
            pass
        vfs.mount(fs, "/sd")
        return True
    except OSError:
        return False
    except Exception as e:
        print("sd:", repr(e))
        return False


_mount_sd()
gc.collect()

import time
import os
from machine import Pin

_boot_btn = Pin(0, Pin.IN, Pin.PULL_UP)
for _ in range(10):  # 10 x 10 ms
    if _boot_btn.value() == 0:
        try:
            os.remove("main.py")
        except OSError:
            pass
        break
    time.sleep_ms(10)
del _boot_btn

# Direct BLE serial (ble-serial-profile-v1 section 9) is the everyday link on this board; create
# an empty file "ble.off" in the vfs to keep the radio off.
try:
    os.stat("ble.off")
except OSError:
    try:
        import ble_serial

        ble_serial.start(board="BOX128")
    except Exception as _e:
        print("ble_serial:", _e)
