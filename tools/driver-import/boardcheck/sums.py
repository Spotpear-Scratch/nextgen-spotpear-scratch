# SPDX-License-Identifier: MIT
# Every file on the board with its size and sha256, to check that a board check left the board as it was.
import os, hashlib, binascii
def walk(p):
    for n in sorted(os.listdir(p)):
        q = p + '/' + n if p != '/' else '/' + n
        st = os.stat(q)
        if st[0] & 0x4000: print('D', q); walk(q)
        else:
            h = hashlib.sha256()
            with open(q, 'rb') as f:
                while True:
                    b = f.read(512)
                    if not b: break
                    h.update(b)
            print('F', q, st[6], binascii.hexlify(h.digest()).decode())
walk('/')
