# ota.py chunk accounting: block packing, padding, size and sha256 checks, boot slot.
import esp32
import hashlib
import binascii
import ota

image = bytes((i * 7 + 3) & 0xFF for i in range(10000))
sha = binascii.hexlify(hashlib.sha256(image).digest()).decode()

o = ota.OTA()
print("target", o.part, "capacity", o.capacity, "running", ota.running())
print("begin ->", o.begin(len(image), sha))
pos = 0
for n in (1, 4095, 4096, 1000, 808):  # odd chunk boundaries
    pos_end = pos + n
    print("write", n, "->", o.write(image[pos:pos_end]), "blocks so far", o.blocks, "progress", o.progress())
    pos = pos_end
r = o.finish()
print("finish", r)
writes = esp32.Partition.table["ota_1"]["writes"]
print("blocks", [b for b, _ in writes], "sizes", [len(d) for _, d in writes])
print("data ok", b"".join(d for _, d in writes)[:10000] == image, "padding", set(writes[-1][1][10000 - 8192:]))
print("boot slot", esp32.Partition.boot_label)

# errors
o2 = ota.OTA()
try:
    o2.begin(o2.capacity + 1)
except ValueError as e:
    print("ValueError:", e)
o2.begin(100)
o2.write(b"\x00" * 100)
try:
    o2.write(b"\x00")
except ValueError as e:
    print("ValueError:", e)
try:
    o2.finish("00" * 32)
except ValueError as e:
    print("ValueError:", str(e)[:24])
o3 = ota.OTA()
o3.begin(100)
o3.write(b"\x00" * 50)
try:
    o3.finish()
except ValueError as e:
    print("ValueError:", e)
try:
    ota.OTA().write(b"x")
except OSError as e:
    print("OSError:", e)

# module-level API + base64 + mark_valid
print("module begin", ota.begin(6, binascii.hexlify(hashlib.sha256(b"abcdef").digest()).decode()))
print("b64", ota.write_b64("YWJj"), ota.write(b"def"), ota.progress())
print("module finish", ota.finish()["written"], "mark_valid", ota.mark_valid(), esp32.Partition.marked_valid)
