# The micro:bit's flat filesystem: every file and its size (no hashlib on the micro:bit). Read-only.
import os

print("machine", os.uname().machine)
for n in sorted(os.listdir()):
    print("file", "/" + n, os.size(n), "-")
print("END")
