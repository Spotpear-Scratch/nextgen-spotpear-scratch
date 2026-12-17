# Every directory and file on the board (path, size, sha256), for the before/after comparison.
# hwtest.py runs it at the start and at the end of a session and compares the two listings.
# Skips /sd (a removable card the tests never write to). Read-only.
import os, hashlib, binascii

try:
    ARGS
except NameError:
    ARGS = {}
SKIP = ARGS.get("skip", ("/sd",))
BUF = bytearray(1024)  # one buffer for every file: no large allocation on a fragmented heap


def walk(p):
    for n in sorted(os.listdir(p)):
        f = p.rstrip("/") + "/" + n
        if f in SKIP:
            print("skip", f)
            continue
        st = os.stat(f)
        if st[0] & 0x4000:
            print("dir", f)
            walk(f)
        else:
            h = hashlib.sha256()
            with open(f, "rb") as fh:
                while True:
                    k = fh.readinto(BUF)
                    if not k:
                        break
                    h.update(memoryview(BUF)[:k])
            print("file", f, st[6], binascii.hexlify(h.digest()).decode())


print("machine", os.uname().machine)
walk("/")
print("END")
