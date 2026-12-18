# Fake `esp32`: a partition table with two OTA slots and the data partitions of the S3 board.
class Partition:
    TYPE_APP = 0
    TYPE_DATA = 1
    BOOT = 0
    RUNNING = 1

    table = None
    boot_label = "ota_0"
    running_label = "ota_0"
    marked_valid = 0

    def __init__(self, id, block_size=4096):
        if Partition.table is None:
            Partition._make_table()
        if id == Partition.RUNNING:
            self._p = Partition.table[Partition.running_label]
        elif id == Partition.BOOT:
            self._p = Partition.table[Partition.boot_label]
        elif isinstance(id, str):
            self._p = Partition.table[id]
        else:
            self._p = id
        self.block_size = block_size

    @staticmethod
    def _make_table():
        Partition.table = {}
        for label, ptype, subtype, addr, size in (
            ("nvs", 1, 2, 0x9000, 0x4000),
            ("otadata", 1, 0, 0xD000, 0x2000),
            ("phy_init", 1, 1, 0xF000, 0x1000),
            ("ota_0", 0, 0x10, 0x10000, 0x300000),
            ("ota_1", 0, 0x11, 0x310000, 0x300000),
            ("assets", 1, 0x81, 0x610000, 0x80000),
            ("vfs", 1, 0x81, 0x690000, 0x170000),
        ):
            Partition.table[label] = {"label": label, "type": ptype, "subtype": subtype, "addr": addr,
                                      "size": size, "writes": []}

    @staticmethod
    def find(ptype, subtype=0xFF, label=None, block_size=4096):
        if Partition.table is None:
            Partition._make_table()
        out = []
        for p in Partition.table.values():
            if p["type"] == ptype and (label is None or p["label"] == label) and (subtype == 0xFF or p["subtype"] == subtype):
                out.append(Partition(p, block_size))
        return out

    def info(self):
        p = self._p
        return (p["type"], p["subtype"], p["addr"], p["size"], p["label"], False)

    def get_next_update(self):
        nxt = "ota_1" if self._p["label"] == "ota_0" else "ota_0"
        return Partition(Partition.table[nxt])

    def set_boot(self):
        Partition.boot_label = self._p["label"]

    def writeblocks(self, block_num, buf, offset=None):
        self._p["writes"].append((block_num, bytes(buf)))

    def readblocks(self, block_num, buf, offset=None):
        for i in range(len(buf)):
            buf[i] = 0xFF

    def ioctl(self, op, arg):
        if op == 4:
            return self._p["size"] // self.block_size
        if op == 5:
            return self.block_size
        return 0

    @staticmethod
    def mark_app_valid_cancel_rollback():
        Partition.marked_valid += 1

    def __repr__(self):
        return "Partition(%s)" % self._p["label"]


def idf_heap_info(caps):
    return []


HEAP_DATA = 4
HEAP_EXEC = 1


class NVS:
    """Fake NVS: one dict per namespace, kept for the whole run (as the board keeps it across resets). A missing
    key raises OSError(ESP_ERR_NVS_NOT_FOUND) like the real one."""
    store = {}
    commits = 0
    NOT_FOUND = -0x1102

    def __init__(self, namespace):
        if not isinstance(namespace, str) or len(namespace) > 15:
            raise ValueError("namespace")
        self.ns = NVS.store.setdefault(namespace, {})

    def set_blob(self, key, value):
        if len(key) > 15:
            raise OSError(-0x1109)  # ESP_ERR_NVS_KEY_TOO_LONG
        self.ns[key] = bytes(value)

    def get_blob(self, key, buf):
        if key not in self.ns:
            raise OSError(NVS.NOT_FOUND)
        v = self.ns[key]
        if len(v) > len(buf):
            raise OSError(-0x110C)  # ESP_ERR_NVS_INVALID_LENGTH
        buf[: len(v)] = v
        return len(v)

    def erase_key(self, key):
        if key not in self.ns:
            raise OSError(NVS.NOT_FOUND)
        del self.ns[key]

    def commit(self):
        NVS.commits += 1
