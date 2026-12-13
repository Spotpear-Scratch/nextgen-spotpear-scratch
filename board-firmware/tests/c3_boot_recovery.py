# board: SPOTPEARC3
# _boot.py of the C3 board: both buttons held at boot delete main.py.
import os
import machine
import sys
import vfs_fake as vfs
sys.modules["vfs"] = vfs  # the builtin vfs is not extensible; _boot.py must see the fake

boot_src = open(os.getenv("SPOTPEAR_BOARD_DIR") + "/_boot.py").read()

def run(b1, b2):
    try:
        os.remove("main.py")
    except OSError:
        pass
    with open("main.py", "w") as f:
        f.write("print('user program')\n")
    machine.Pin.set_level(8, 0 if b1 else 1)
    machine.Pin.set_level(10, 0 if b2 else 1)
    del vfs.mounted[:]
    exec(boot_src, {"__name__": "_boot"})
    print("buttons", b1, b2, "-> main.py", "removed" if "main.py" not in os.listdir() else "kept", "| mounts", vfs.mounted)

run(False, False)
run(True, False)
run(False, True)
run(True, True)
