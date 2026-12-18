# spotpear_gatt.py - one GATT server on bluetooth.BLE() for everything on the board that serves Bluetooth: the
# BLE REPL (ble_serial.py, on the BOX and the AMOLED) and MakeCode extensions (CODAL's Bluetooth UART service,
# board-firmware/compat/backends/esp32/spotpear_ble.c).
#
# MicroPython registers a board's GATT services all at once (gatts_register_services replaces the table), so each
# owner adds its services here: add() registers them with the others', gives every owner its (new) handles and
# sends each Bluetooth event to every owner. Advertising goes through advertise(), so the server can stop it while
# it registers and start it again afterwards. NimBLE cannot change the table while a central is connected: add()
# raises OSError then.
#
# The UART service is CODAL's (Nordic's UUIDs, as the micro:bit has it): RX takes writes, TX sends indications of at
# most 20 bytes. Its buffers are the micro:bit's (61 bytes received, 60 to send), and Python shares it with
# extensions: uart_write() / uart_read() here are what spotpear_ble's are on the micro:bit.
import micropython
from micropython import const

try:
    import bluetooth
except ImportError:  # host tests give a fake through use()
    bluetooth = None

_IRQ_CENTRAL_CONNECT = const(1)
_IRQ_CENTRAL_DISCONNECT = const(2)
_IRQ_GATTS_WRITE = const(3)
_IRQ_GATTS_INDICATE_DONE = const(20)
_IRQ_GET_SECRET = const(29)
_IRQ_SET_SECRET = const(30)
_IRQ_PASSKEY_ACTION = const(31)
_PASSKEY_ACTION_DISPLAY = const(3)

_FLAG_READ = const(0x0002)
_FLAG_WRITE_NO_RESPONSE = const(0x0004)
_FLAG_WRITE = const(0x0008)
_FLAG_INDICATE = const(0x0020)
_FLAG_WRITE_ENCRYPTED = const(0x1000)
_FLAG_WRITE_AUTHENTICATED = const(0x2000)

UART_SERVICE = "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
UART_RX = "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"  # the central writes here
UART_TX = "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"  # indications to the central

# CODAL's event ids and values (ExternalEvents.h, MicroBitUARTService.h)
MICROBIT_ID_BLE = const(1000)
MICROBIT_ID_BLE_UART = const(1200)
MICROBIT_BLE_EVT_CONNECTED = const(1)
MICROBIT_BLE_EVT_DISCONNECTED = const(2)
UART_EVT_DELIM_MATCH = const(1)
UART_EVT_HEAD_MATCH = const(2)
UART_EVT_RX_FULL = const(3)

# Security, as the micro:bit's modes: 1 open, 2 Just Works (the UART needs an encrypted link), 3 passkey (an
# authenticated one, with the 6-digit key printed on the console).
OPEN = const(1)
JUST_WORKS = const(2)
PASSKEY = const(3)

UART_RX_SIZE = const(61)
UART_TX_SIZE = const(60)
_UART_CHUNK = const(20)

_ble = None
_owners = []  # [services, on_handles, irq]
_adv = None  # (interval_us, adv_data, resp_data), or None when not advertising
_adv_last = None  # the last payloads advertised, for readvertise()
_conns = set()
_secrets = {}  # bonding keys, in RAM until reset
_security = OPEN
_passkey = None
# Set by the firmware while an extension uses Bluetooth: _event_hook(id, value) raises a CODAL event.
_event_hook = None


def use(ble):
    """Serve on this BLE object (the host tests' fake); bluetooth.BLE() otherwise."""
    global _ble
    _ble = ble


def ble():
    """The active BLE object, with this module's event handler."""
    global _ble
    if _ble is None:
        _ble = bluetooth.BLE()
    if not _ble.active():
        _ble.active(True)
    _ble.irq(_irq)
    return _ble


def running():
    return _ble is not None and bool(_ble.active())


def connected():
    return bool(_conns)


def add(services, on_handles=None, irq=None):
    """Registers services (gatts_register_services' argument) with those already added and returns their handles;
    on_handles(handles) is called now and whenever a later add() registers the table again (the handles and the
    values written change then). irq(event, data) gets every Bluetooth event."""
    b = ble()
    owner = [services, on_handles, irq]
    _owners.append(owner)
    try:
        _register(b)
    except OSError:
        _owners.remove(owner)
        if not _conns:  # the table was cleared: give the others theirs back
            try:
                _register(b)
            except OSError:
                pass
        raise
    return owner[3]


def remove(irq):
    """Takes away the services of the owner that add() was given irq for. With none left, Bluetooth stops; else the
    others are registered again (once no central is connected: NimBLE keeps the table until then)."""
    global _uart
    for o in _owners:
        if o[2] is irq:
            _owners.remove(o)
            break
    else:
        return
    if not _owners:
        advertise(None)
        _ble.active(False)
        _conns.clear()
        _uart = None
        return
    if not _conns:
        try:
            _register(_ble)
        except OSError:
            pass
    if _uart is not None and len(_owners) == 1:
        _uart_advertise()  # the UART service is all that is left: advertise it as uart_start() does


def _register(b):
    if _conns:
        raise OSError(16)  # EBUSY: NimBLE keeps the table while a central is connected
    adv = _adv
    if adv is not None:
        b.gap_advertise(None)
    every = []
    for o in _owners:
        every.extend(o[0])
    handles = b.gatts_register_services(tuple(every))
    i = 0
    for o in _owners:
        o[3:] = [tuple(handles[i:i + len(o[0])])]
        i += len(o[0])
    for o in _owners:
        if o[1] is not None:
            o[1](o[3])
    if adv is not None:
        b.gap_advertise(adv[0], adv_data=adv[1], resp_data=adv[2], connectable=True)


def advertise(adv_data=None, resp_data=None, interval_us=100000):
    """Advertises (connectable) with these payloads; advertise() with no data stops."""
    global _adv, _adv_last
    b = ble()
    if adv_data is None:
        _adv = None
        try:
            b.gap_advertise(None)
        except OSError:
            pass
        return
    _adv = _adv_last = (interval_us, adv_data, resp_data)
    if not _conns:
        b.gap_advertise(interval_us, adv_data=adv_data, resp_data=resp_data, connectable=True)


def readvertise():
    """Advertises again with the last payloads (after advertise() stopped it)."""
    if _adv is None and _adv_last is not None:
        advertise(_adv_last[1], _adv_last[2], _adv_last[0])


def advertising():
    return _adv is not None


def set_security(mode):
    """1 open, 2 Just Works, 3 passkey: for the UART service started after this (reset to change it)."""
    global _security
    mode = int(mode)
    if mode not in (OPEN, JUST_WORKS, PASSKEY):
        raise ValueError("security: 1 open, 2 Just Works, 3 passkey")
    if _uart is not None and mode != _security:
        raise RuntimeError("the UART service runs with another security: reset first")
    _security = mode


def security():
    return _security


def passkey():
    """The 6 digits of the last passkey pairing, or None."""
    return _passkey


def _fire(ident, value):
    if _event_hook is not None:
        _event_hook(ident, value)


def _irq(event, data):
    global _passkey
    if event == _IRQ_CENTRAL_CONNECT:
        _conns.add(data[0])
    elif event == _IRQ_CENTRAL_DISCONNECT:
        _conns.discard(data[0])
    elif event == _IRQ_GET_SECRET:
        sec_type, index, key = data
        if key is None:
            vals = [v for (t, k), v in _secrets.items() if t == sec_type]
            return vals[index] if index < len(vals) else None
        return _secrets.get((sec_type, bytes(key)), None)
    elif event == _IRQ_SET_SECRET:
        sec_type, key, value = data
        if value is None:
            _secrets.pop((sec_type, bytes(key)), None)
        else:
            _secrets[(sec_type, bytes(key))] = bytes(value)
        return True
    elif event == _IRQ_PASSKEY_ACTION:
        conn, action, _ = data
        if action == _PASSKEY_ACTION_DISPLAY:
            import random

            _passkey = "%06d" % random.randint(0, 999999)
            print("passkey", _passkey)
            _ble.gap_passkey(conn, action, int(_passkey))
    for o in _owners:
        if o[2] is not None:
            o[2](event, data)
    if event == _IRQ_CENTRAL_CONNECT:
        _fire(MICROBIT_ID_BLE, MICROBIT_BLE_EVT_CONNECTED)
    elif event == _IRQ_CENTRAL_DISCONNECT:
        _fire(MICROBIT_ID_BLE, MICROBIT_BLE_EVT_DISCONNECTED)
        if _adv is not None and not _conns:
            try:
                _ble.gap_advertise(_adv[0], adv_data=_adv[1], resp_data=_adv[2], connectable=True)
            except OSError:
                pass


# ---- CODAL's UART service ---------------------------------------------------------------------------------------
class _Uart:
    def __init__(self):
        self.rx = bytearray()
        self.tx = bytearray()
        self.rx_h = self.tx_h = None
        self.conn = None
        self.sending = 0  # bytes of the indication on the air
        self.delims = b""
        self.head_match = -1  # fire HEAD_MATCH when rx holds this many bytes

    def handles(self, h):
        ((self.tx_h, self.rx_h),) = h
        _ble.gatts_set_buffer(self.rx_h, _UART_CHUNK, True)

    def irq(self, event, data):
        if event == _IRQ_CENTRAL_CONNECT:
            self.conn = data[0]
        elif event == _IRQ_CENTRAL_DISCONNECT:
            if data[0] == self.conn:
                self.conn = None
                self.tx = bytearray()
                self.sending = 0
        elif event == _IRQ_GATTS_WRITE and data[1] == self.rx_h:
            self.received(_ble.gatts_read(self.rx_h))
        elif event == _IRQ_GATTS_INDICATE_DONE and data[1] == self.tx_h:
            self.tx = self.tx[self.sending:]
            self.sending = 0
            self.pump()

    def received(self, data):
        for c in data:
            if len(self.rx) >= UART_RX_SIZE:
                _fire(MICROBIT_ID_BLE_UART, UART_EVT_RX_FULL)
                break
            self.rx.append(c)
            if self.delims and bytes((c,)) in self.delims:
                _fire(MICROBIT_ID_BLE_UART, UART_EVT_DELIM_MATCH)
            if len(self.rx) == self.head_match:
                self.head_match = -1
                _fire(MICROBIT_ID_BLE_UART, UART_EVT_HEAD_MATCH)

    def pump(self):
        if self.sending or not self.tx or self.conn is None:
            return
        n = min(len(self.tx), _UART_CHUNK)
        try:
            _ble.gatts_indicate(self.conn, self.tx_h, bytes(self.tx[:n]))
            self.sending = n
        except OSError:
            micropython.schedule(_uart_pump, None)


_uart = None


def _uart_pump(_):
    if _uart is not None:
        _uart.pump()


def _rx_flags(mode):
    # The RX characteristic's: writes with and without response, as CODAL's; the _ENCRYPTED / _AUTHENTICATED flags
    # only add a requirement, so the write properties stay.
    flags = _FLAG_WRITE | _FLAG_WRITE_NO_RESPONSE
    if mode == JUST_WORKS:
        flags |= _FLAG_WRITE_ENCRYPTED
    elif mode == PASSKEY:
        flags |= _FLAG_WRITE_AUTHENTICATED
    return flags


def uart_start():
    """Starts Bluetooth and the UART service when they do not run; advertises when nothing else does."""
    global _uart
    if _uart is not None:
        return
    b = ble()
    if _security != OPEN:
        b.config(bond=True, mitm=_security == PASSKEY, io=0 if _security == PASSKEY else 3)
    U = bluetooth.UUID
    u = _Uart()
    add(((U(UART_SERVICE), ((U(UART_TX), _FLAG_INDICATE), (U(UART_RX), _rx_flags(_security)))),), u.handles, u.irq)
    _uart = u
    if _adv is None:
        _uart_advertise()


def _uart_advertise():
    # The board's name, and the UART service's UUID in the scan response.
    name = _ble.config("gap_name")
    name = name.encode() if isinstance(name, str) else bytes(name)
    adv = bytes([2, 0x01, 0x06, len(name) + 1, 0x09]) + name
    resp = bytes([17, 0x07]) + bytes(reversed(bytes.fromhex(UART_SERVICE.replace("-", ""))))
    advertise(adv, resp)


def uart_status(what):
    """0 running, 1 connected, 2 bytes received and not read, 3 bytes not yet sent."""
    if what == 0:
        return int(running())
    if what == 1:
        return int(connected())
    if _uart is None:
        return 0
    return len(_uart.rx) if what == 2 else len(_uart.tx)


def uart_send(data):
    """Queues what fits of data for TX: the number of bytes queued, or -1 when no central is connected."""
    u = _uart
    if u is None or u.conn is None:
        return -1
    n = min(len(data), UART_TX_SIZE - len(u.tx))
    u.tx += data[:n]
    u.pump()
    return n


def uart_read(n=UART_RX_SIZE, delims=None):
    """Up to n bytes received (b"" when none). With delims: the text before the first of them received, which is
    taken with its delimeter, or None (nothing taken) when none was received."""
    u = _uart
    if u is None:
        return None if delims else b""
    if delims:
        for i in range(len(u.rx)):
            if bytes((u.rx[i],)) in delims:
                data = bytes(u.rx[:min(i, n)])
                u.rx = u.rx[i + 1:]
                return data
        return None
    data = bytes(u.rx[:n])
    u.rx = u.rx[len(data):]
    return data


def uart_event(delims=None, after=0):
    """CODAL's eventOn (delims: bytes) and eventAfter (after: a count)."""
    u = _uart
    if u is None:
        return
    if delims is not None:
        u.delims = bytes(delims)
    if after > 0:
        u.head_match = len(u.rx) + after


def uart_write(data):
    """Sends all of data, waiting while the TX buffer is full; OSError ENOTCONN (107) without a central."""
    import time

    done = 0
    while done < len(data):
        n = uart_send(data[done:])
        if n < 0:
            raise OSError(107)
        done += n
        if done < len(data):
            time.sleep_ms(5)
    return done
