# Fake `network`: one WLAN object per interface with the state ESP-NOW needs (active, channel,
# isconnected). Setting the channel while joined to an AP raises like the esp32 port.
STA_IF = 0
AP_IF = 1

_ifaces = {}


class _WLAN:
    def __init__(self, iface):
        self.iface = iface
        self._active = False
        self._connected = False
        self.channel = 1
        self.log = []

    def active(self, flag=None):
        if flag is None:
            return self._active
        self._active = bool(flag)
        self.log.append(("active", self._active))
        return self._active

    def isconnected(self):
        return self._connected

    def connect(self, ssid=None, key=None, **kw):
        self._connected = True

    def disconnect(self):
        self._connected = False

    def config(self, param=None, **kw):
        if param is not None:
            return getattr(self, param)
        for k, v in kw.items():
            if k == "channel":
                if self._connected:
                    raise OSError("Wifi Invalid Argument")
                self.log.append(("channel", v))
            setattr(self, k, v)


def WLAN(iface=STA_IF):
    if iface not in _ifaces:
        _ifaces[iface] = _WLAN(iface)
    return _ifaces[iface]


def reset():
    _ifaces.clear()
