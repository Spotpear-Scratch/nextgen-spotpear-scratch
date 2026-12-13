# Fake `espnow` (the esp32 port's ESP-NOW binding): a peer list, a send log and injectable
# incoming messages, with the same recv/irecv/irq/any semantics the board code relies on.
MAX_DATA_LEN = 250
ADDR_LEN = 6
MAX_TOTAL_PEER_NUM = 20

instances = []
PEER_MAC = b"\x24\x6f\x28\x01\x02\x03"


class ESPNow:
    def __init__(self):
        self._active = False
        self.peers = []  # mac bytes, in add order
        self.sent = []  # (mac, bytes, sync)
        self._rx = []  # pending (mac, bytes)
        self._irq = None
        self.rxbuf = 526
        self.timeout_ms = 300000
        self.send_result = True
        instances.append(self)

    def active(self, flag=None):
        if flag is None:
            return self._active
        self._active = bool(flag)
        return self._active

    def config(self, param=None, **kw):
        if param is not None:
            return getattr(self, param)
        for k, v in kw.items():
            setattr(self, k, v)

    def add_peer(self, mac, lmk=None, channel=0, ifidx=None, encrypt=False):
        if not self._active:
            raise OSError(-12393, "ESP_ERR_ESPNOW_NOT_INIT")
        mac = bytes(mac)
        if mac in self.peers:
            raise OSError(-12395, "ESP_ERR_ESPNOW_EXIST")
        self.peers.append(mac)

    def del_peer(self, mac):
        self.peers.remove(bytes(mac))

    def get_peers(self):
        return tuple((p, b"", 0, 0, False) for p in self.peers)

    def send(self, mac, msg, sync=True):
        if not self._active:
            raise OSError(-12393, "ESP_ERR_ESPNOW_NOT_INIT")
        msg = bytes(msg)
        if len(msg) > MAX_DATA_LEN:
            raise ValueError("ESPNow.send(): message too long")
        if mac is not None and bytes(mac) not in self.peers:
            raise OSError(-12394, "ESP_ERR_ESPNOW_NOT_FOUND")
        self.sent.append((None if mac is None else bytes(mac), msg, sync))
        return self.send_result

    def any(self):
        return len(self._rx) > 0

    def recv(self, timeout_ms=None):
        if self._rx:
            mac, msg = self._rx.pop(0)
            return [mac, msg]
        return (None, None)

    irecv = recv

    def irq(self, callback):
        self._irq = callback

    def stats(self):
        return (len(self.sent), 0, 0, 0, 0)

    # ---- test helpers ----------------------------------------------------------------------
    def inject(self, msg, mac=PEER_MAC, fire_irq=True):
        """Queue an incoming frame; fire_irq=False leaves it for polling."""
        self._rx.append((bytes(mac), bytes(msg)))
        if fire_irq and self._irq is not None:
            self._irq(self)
