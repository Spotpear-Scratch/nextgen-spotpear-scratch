# Fake `bluetooth` module: a GATT server that records writes/notifies and lets a test act as
# the central (connect, exchange MTU, write characteristics, disconnect).
_IRQ_CENTRAL_CONNECT = 1
_IRQ_CENTRAL_DISCONNECT = 2
_IRQ_GATTS_WRITE = 3
_IRQ_GATTS_READ_REQUEST = 4
_IRQ_GATTS_INDICATE_DONE = 20
_IRQ_MTU_EXCHANGED = 21

FLAG_READ = 0x0002
FLAG_WRITE_NO_RESPONSE = 0x0004
FLAG_WRITE = 0x0008
FLAG_NOTIFY = 0x0010
FLAG_INDICATE = 0x0020


class UUID:
    def __init__(self, value):
        self.value = value.lower() if isinstance(value, str) else value

    def __eq__(self, other):
        return isinstance(other, UUID) and other.value == self.value

    def __hash__(self):
        return hash(self.value)

    def __repr__(self):
        return "UUID(%r)" % (self.value,)


class BLE:
    def __init__(self):
        self.is_active = False
        self.cfg = {"mac": (0, b"\xaa\xbb\xcc\xdd\x1a\x2b")}
        self.handler = None
        self.services = None
        self.uuid_of = {}  # handle -> UUID
        self.values = {}  # handle -> bytes
        self.append = {}  # handle -> bool
        self.notifies = []  # (conn, handle, bytes)
        self.adverts = []  # (interval, adv, resp, connectable)
        self.conn = None
        self._next_handle = 16
        self.indications = []  # (conn, handle, bytes)
        self.passkeys = []  # (conn, action, passkey)
        self.registrations = 0

    # ---- API used by ble_serial ----
    def active(self, v=None):
        if v is None:
            return self.is_active
        self.is_active = bool(v)

    def config(self, *args, **kw):
        if args:
            return self.cfg[args[0]]
        self.cfg.update(kw)

    def irq(self, handler):
        self.handler = handler

    def gatts_register_services(self, services):
        self.registrations += 1
        out = []
        for svc_uuid, chars in services:
            handles = []
            for char in chars:
                uuid, flags = char[0], char[1]
                h = self._next_handle
                self._next_handle += 2
                self.uuid_of[h] = uuid
                self.values[h] = b""
                handles.append(h)
            out.append(tuple(handles))
        self.services = services
        return tuple(out)

    def gatts_set_buffer(self, handle, size, append=False):
        self.append[handle] = append

    def gatts_write(self, handle, data, send_update=False):
        self.values[handle] = bytes(data)

    def gatts_read(self, handle):
        v = self.values[handle]
        if self.append.get(handle):
            self.values[handle] = b""
        return v

    def gatts_notify(self, conn, handle, data=None):
        if self.conn is None:
            raise OSError(-128)
        if data is None:
            data = self.values[handle]
        self.notifies.append((conn, handle, bytes(data)))

    def gatts_indicate(self, conn, handle, data=None):
        if self.conn is None:
            raise OSError(-128)
        if data is None:
            data = self.values[handle]
        self.indications.append((conn, handle, bytes(data)))

    def gap_passkey(self, conn, action, passkey):
        self.passkeys.append((conn, action, passkey))

    def gap_advertise(self, interval_us, adv_data=None, resp_data=None, connectable=True):
        self.adverts.append((interval_us, None if adv_data is None else bytes(adv_data),
                             None if resp_data is None else bytes(resp_data), connectable))

    # ---- central-side helpers for tests ----
    def connect(self, conn=1):
        self.conn = conn
        self.handler(_IRQ_CENTRAL_CONNECT, (conn, 0, b""))

    def disconnect(self):
        conn = self.conn
        self.conn = None
        self.handler(_IRQ_CENTRAL_DISCONNECT, (conn, 0, b""))

    def mtu(self, mtu):
        self.handler(_IRQ_MTU_EXCHANGED, (self.conn, mtu))

    def write(self, handle, data):
        """A remote write: honours append mode, then raises the GATTS_WRITE event."""
        if self.append.get(handle):
            self.values[handle] = self.values[handle] + bytes(data)
        else:
            self.values[handle] = bytes(data)
        self.handler(_IRQ_GATTS_WRITE, (self.conn, handle))

    def indicate_done(self, handle, status=0):
        self.handler(_IRQ_GATTS_INDICATE_DONE, (self.conn, handle, status))

    def indicated(self, handle):
        return [d for c, h, d in self.indications if h == handle]

    def notified(self, handle):
        return [d for c, h, d in self.notifies if h == handle]
