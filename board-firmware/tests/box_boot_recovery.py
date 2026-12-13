# board: SPOTPEARS3LCD128BOX
# _boot.py of the BOX: the power hold first, mounts vfs + assets (+ /sd when a card is in), deletes
# main.py when BOOT is held, starts BLE.
import os
import machine
import sys
import vfs_fake as vfs
sys.modules["vfs"] = vfs  # the builtin vfs is not extensible; _boot.py must see the fake
import bluetooth
import esp32

boot_src = open(os.getenv("SPOTPEAR_BOARD_DIR") + "/_boot.py").read()

def run(button_low, ble_off=False, sd=False, sd_error=None):
    for f in ("main.py", "ble.off"):
        try:
            os.remove(f)
        except OSError:
            pass
    with open("main.py", "w") as f:
        f.write("print('user program')\n")
    if ble_off:
        with open("ble.off", "w") as f:
            f.write("")
    machine.Pin.set_level(0, 0 if button_low else 1)
    machine.Pin.levels.pop(3, None)
    machine.SDCard.present = sd
    machine.SDCard.error = sd_error
    del machine.SDCard.instances[:]
    del vfs.mounted[:]
    import ble_serial
    ble_serial.stop()
    import power
    power._hold = None
    exec(boot_src, {"__name__": "_boot"})
    s = ble_serial.serial()
    print("button", "held" if button_low else "up", "-> main.py", "removed" if "main.py" not in os.listdir() else "kept",
          "| hold", machine.Pin.levels.get(3), "| mounts", vfs.mounted,
          "| sd", [i.kw for i in machine.SDCard.instances], "| ble", None if s is None else (s.name, s.started))

run(False)
run(True)
run(False, ble_off=True)
run(False, sd=True)
# a card that fails in another way than an empty slot is reported, not swallowed
run(False, sd=True, sd_error=RuntimeError("card fault"))
