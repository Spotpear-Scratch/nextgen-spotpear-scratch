# ota.py - minimal firmware update into the next OTA slot, driven over the REPL (USB, UART or
# BLE direct mode). Firmware updates in direct mode must use this path, never the ROM loader
# (the radio dies on reset; see ble-serial-profile-v1.md section 9).
#
#   import ota
#   ota.begin(size, sha256="<hex of the whole image>")   # size in bytes
#   ota.write(chunk) / ota.write_b64("...")               # any chunk sizes, in order
#   ota.finish()                                          # verifies size + sha256, sets boot slot
#   machine.reset()
#
# After the reboot the new image must call ota.mark_valid() (spotpear.board_setup does it) or the
# bootloader rolls back to the previous slot on the next reset (CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE).
import esp32
import hashlib
import binascii

BLOCK = 4096


class OTA:
    def __init__(self, partition=None):
        if partition is None:
            partition = esp32.Partition(esp32.Partition.RUNNING).get_next_update()
        self.part = partition
        self.capacity = self.part.info()[3]
        self.size = 0
        self.expect_sha = None
        self.written = 0
        self.blocks = 0
        self._buf = bytearray(BLOCK)
        self._fill = 0
        self._hash = None
        self.active = False

    def begin(self, size, sha256=None):
        size = int(size)
        if size <= 0 or size > self.capacity:
            raise ValueError("image size %d does not fit partition (%d)" % (size, self.capacity))
        self.size = size
        self.expect_sha = sha256.lower() if sha256 else None
        self.written = 0
        self.blocks = 0
        self._fill = 0
        self._hash = hashlib.sha256()
        self.active = True
        return self.capacity

    def _flush_block(self):
        if self._fill == 0:
            return
        if self._fill < BLOCK:
            for i in range(self._fill, BLOCK):
                self._buf[i] = 0xFF
        self.part.writeblocks(self.blocks, self._buf)
        self.blocks += 1
        self._fill = 0

    def write(self, chunk):
        if not self.active:
            raise OSError("ota: call begin() first")
        chunk = memoryview(chunk)
        n = len(chunk)
        if self.written + n > self.size:
            raise ValueError("ota: more data than announced (%d > %d)" % (self.written + n, self.size))
        self._hash.update(chunk)
        off = 0
        while off < n:
            take = min(BLOCK - self._fill, n - off)
            self._buf[self._fill:self._fill + take] = chunk[off:off + take]
            self._fill += take
            off += take
            if self._fill == BLOCK:
                self._flush_block()
        self.written += n
        return self.written

    def write_b64(self, text):
        return self.write(binascii.a2b_base64(text))

    def progress(self):
        return (self.written, self.size)

    def finish(self, sha256=None):
        if not self.active:
            raise OSError("ota: call begin() first")
        if self.written != self.size:
            raise ValueError("ota: incomplete image (%d of %d bytes)" % (self.written, self.size))
        self._flush_block()
        digest = binascii.hexlify(self._hash.digest()).decode()
        expect = (sha256 or self.expect_sha)
        if expect and expect.lower() != digest:
            self.active = False
            raise ValueError("ota: sha256 mismatch %s != %s" % (digest, expect))
        self.part.set_boot()
        self.active = False
        return {"written": self.written, "blocks": self.blocks, "sha256": digest,
                "partition": self.part.info()[4]}

    def abort(self):
        self.active = False
        self._fill = 0


_ota = None


def begin(size, sha256=None):
    global _ota
    _ota = OTA()
    return _ota.begin(size, sha256)


def write(chunk):
    return _ota.write(chunk)


def write_b64(text):
    return _ota.write_b64(text)


def progress():
    return _ota.progress() if _ota else (0, 0)


def finish(sha256=None):
    return _ota.finish(sha256)


def abort():
    if _ota:
        _ota.abort()


def mark_valid():
    """Confirm the running image so the bootloader does not roll back."""
    try:
        esp32.Partition.mark_app_valid_cancel_rollback()
        return True
    except OSError:
        return False


def running():
    return esp32.Partition(esp32.Partition.RUNNING).info()[4]
