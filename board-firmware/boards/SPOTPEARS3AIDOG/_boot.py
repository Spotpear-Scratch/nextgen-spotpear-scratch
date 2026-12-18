# Boot script for the SpotPear ESP32-S3 AI Dog board (frozen with opt=3). WORK IN PROGRESS: written before the dog
# arrived (README.ESP32-S3-AI-Dog.md).
#
# 1. Mount the user "vfs" LittleFS at / (format on first boot via inisetup).
# 2. Mount the read-mostly "assets" LittleFS at /assets (format if empty).
# 3. Recovery: BOOT (GPIO0, active low) held during the first 100 ms after boot deletes main.py,
#    so a program that hangs the board can always be cleared without a flasher.
# 4. BLE direct mode, unless a file "ble.off" exists.
#
# Nothing here touches the servos: a leg moves only when a program asks it to (dog.py).
import gc
import vfs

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

# Direct BLE serial (ble-serial-profile-v1 section 9): a dog walking about is programmed without the cable. Create an
# empty file "ble.off" in the vfs to keep the radio off.
try:
    os.stat("ble.off")
except OSError:
    try:
        import ble_serial

        ble_serial.start(board="AIDOG", board_id=ble_serial.BOARD_ID_UNKNOWN)  # profile.json has no id for it yet
    except Exception as _e:
        print("ble_serial:", _e)
