#!/usr/bin/env python3
# Write files to a micro:bit's filesystem through its REPL, then read each back and compare its
# length and byte sum. Usage: mb_upload.py <port> <local file>...
#
# Why not `mpremote fs cp`: in the proof of concept, mpremote 1.29 copied a 7 KB .mpy to the
# micro:bit (MicroPython 1.18) as a 1.5 KB fragment without reporting an error, and importing that
# fragment hung the firmware. Small chunks, a prompt after each and a check at the end avoid both.
# Needs pyserial.
import serial, sys, time, os
s = serial.Serial(sys.argv[1], 115200, timeout=0.1)

def cmd(line, wait=5.0):
    s.write(line.encode() + b'\r')
    end = time.time() + wait; out = b''
    while time.time() < end:
        out += s.read(4000)
        if out.endswith(b'>>> '):
            return out.decode(errors='replace')
    raise RuntimeError('no prompt after %r: %r' % (line[:60], out[-200:]))

s.write(b'\x03\x03\r'); time.sleep(0.3); s.read(4000)
cmd('import os')
for path in sys.argv[2:]:
    name = os.path.basename(path)
    data = open(path, 'rb').read()
    t0 = time.time()
    cmd('f=open(%r,"wb")' % name)
    for i in range(0, len(data), 48):
        out = cmd('f.write(%r)' % data[i:i + 48])
        # Look past the echoed line: the data itself may contain the word "Error".
        if 'Error' in out.split('\n', 1)[1]:
            raise RuntimeError(out)
    cmd('f.close()')
    out = cmd('f=open(%r,"rb");d=f.read();f.close();print(len(d),sum(d));del d' % name)
    got = out.split('\n')[1].strip()
    want = '%d %d' % (len(data), sum(data))
    print(name, 'OK' if got == want else 'MISMATCH %s != %s' % (got, want), '%.1f s' % (time.time() - t0))
