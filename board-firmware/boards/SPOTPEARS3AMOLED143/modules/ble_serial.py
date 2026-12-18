# ble_serial.py - SpotPear BLE Serial profile v1, direct mode (profile section 9).
#
# The board is its own "bridge": a GATT server with TXD / RXD / INFO / CREDITS / LINE_CODING /
# STATUS / CTRL_LINES / LINE_STATUS on bluetooth.BLE(), and the REPL attached through os.dupterm().
#   INFO.mode = 1 (direct), features = CREDITS | LINE_CODING | BOOTLOADER_CMD
#   CTRL_LINES: DTR rising edge -> machine.soft_reset(), RTS rising edge -> machine.reset(),
#               BREAK ignored, POWER accepted and ignored.
#   LINE_CODING is accepted and stored (there is no UART to apply it to).
#   Firmware updates in direct mode go through ota.py, never the ROM loader.
#
# Modelled on micropython/examples/bluetooth/ble_uart_repl.py: the object is the dupterm stream
# (readinto / write / ioctl) and os.dupterm_notify() wakes the REPL when bytes arrive.
#
# The UUIDs and bit positions are copied from ble-bridge/docs/profile.json; tests/ble_profile.py
# compares them with the JSON so they cannot drift.
import io
import struct
import machine
import micropython
from micropython import const

try:
    import bluetooth
except ImportError:  # host tests inject a fake through start(ble=...)
    bluetooth = None
# The board's one GATT server, shared with MakeCode extensions' Bluetooth UART service.
import spotpear_gatt

# ---- profile constants -----------------------------------------------------------------------
PROTOCOL_VERSION = const(1)
NAME_PREFIX = "SpotPear"
UUID_BASE = "0000XXXX-5350-4541-5242-4C4553455249"
SERVICE_UUID = "0000fff0-5350-4541-5242-4c4553455249"
LINE_STATUS_UUID = "0000fff1-5350-4541-5242-4c4553455249"
CTRL_LINES_UUID = "0000fff2-5350-4541-5242-4c4553455249"
STATUS_UUID = "0000fff3-5350-4541-5242-4c4553455249"
LINE_CODING_UUID = "0000fff4-5350-4541-5242-4c4553455249"
TXD_UUID = "0000fff8-5350-4541-5242-4c4553455249"
RXD_UUID = "0000fff9-5350-4541-5242-4c4553455249"
INFO_UUID = "0000fffa-5350-4541-5242-4c4553455249"
CREDITS_UUID = "0000fffb-5350-4541-5242-4c4553455249"

CHAR_UUIDS = {
    "LINE_STATUS": LINE_STATUS_UUID,
    "CTRL_LINES": CTRL_LINES_UUID,
    "STATUS": STATUS_UUID,
    "LINE_CODING": LINE_CODING_UUID,
    "TXD": TXD_UUID,
    "RXD": RXD_UUID,
    "INFO": INFO_UUID,
    "CREDITS": CREDITS_UUID,
}

MODE_BRIDGE = const(0)
MODE_DIRECT = const(1)

# INFO.features bit positions
FEATURE_HAS_EN = const(1 << 0)
FEATURE_HAS_BOOT = const(1 << 1)
FEATURE_HAS_POWER = const(1 << 2)
FEATURE_HAS_BREAK = const(1 << 3)
FEATURE_CREDITS = const(1 << 4)
FEATURE_LINE_CODING = const(1 << 5)
FEATURE_HW_FLOW = const(1 << 6)
FEATURE_NUS_COMPAT = const(1 << 7)
FEATURE_BOOTLOADER_CMD = const(1 << 8)
FEATURE_USB_CDC = const(1 << 9)
DIRECT_FEATURES = const(FEATURE_CREDITS | FEATURE_LINE_CODING | FEATURE_BOOTLOADER_CMD)

FEATURE_BITS = {
    "HAS_EN": 0, "HAS_BOOT": 1, "HAS_POWER": 2, "HAS_BREAK": 3, "CREDITS": 4, "LINE_CODING": 5,
    "HW_FLOW": 6, "NUS_COMPAT": 7, "BOOTLOADER_CMD": 8, "USB_CDC": 9,
}

# LINE_STATUS bits
LS_RI = const(1 << 0)
LS_CTS = const(1 << 1)
LS_DSR = const(1 << 2)
LS_DCD = const(1 << 3)
LS_TARGET_POWERED = const(1 << 6)
LS_TARGET_LINK_UP = const(1 << 7)
LINE_STATUS_BITS = {"RI": 0, "CTS": 1, "DSR": 2, "DCD": 3, "TARGET_POWERED": 6, "TARGET_LINK_UP": 7}

# CTRL_LINES bits
CTRL_DTR = const(1 << 0)
CTRL_RTS = const(1 << 1)
CTRL_BREAK = const(1 << 2)
CTRL_POWER = const(1 << 3)
CTRL_LINES_BITS = {"DTR": 0, "RTS": 1, "BREAK": 2, "POWER": 3}

# STATUS bits
ST_ERROR = const(1 << 0)
ST_DATA_READY = const(1 << 1)
ST_TX_DONE = const(1 << 2)
ST_RX_OVERFLOW = const(1 << 4)
ST_TX_OVERFLOW = const(1 << 5)
ST_UART_ERROR = const(1 << 6)
ST_STICKY = const(ST_ERROR | ST_RX_OVERFLOW | ST_TX_OVERFLOW | ST_UART_ERROR)
STATUS_BITS = {"ERROR": 0, "DATA_READY": 1, "TX_DONE": 2, "RX_OVERFLOW": 4, "TX_OVERFLOW": 5, "UART_ERROR": 6}

INFO_LENGTH = const(16)
LINE_CODING_LENGTH = const(7)
LINE_CODING_MAX_LENGTH = const(8)
BAUD_MIN = const(300)
BAUD_MAX = const(3000000)
DEFAULT_LINE_CODING = (115200, 0, 0, 8)  # baud, stop bits code, parity code, data bits
STOP_BITS_CODES = (0, 1, 2)
PARITY_CODES = (0, 1, 2, 3, 4)
DATA_BITS_VALID = (5, 6, 7, 8)
FLOW_CODES = (0, 1)

MIN_MTU = const(23)
MIN_PAYLOAD = const(20)
MAX_PAYLOAD_CAP = const(512)
PREFERRED_MTU = const(517)
CREDIT_REPLENISH_FRACTION = 4  # replenish when a quarter of the ring was consumed

BOARD_ID_UNKNOWN = const(0)
BOARD_ID_C3_DIRECT = const(16)
BOARD_ID_S3BOX_DIRECT = const(17)
BOARD_ID_S3AMOLED_DIRECT = const(18)
# profile.json has no id for the S3 AMOLED board yet; it advertises 0 (unknown) until one is added.

# MicroPython bluetooth constants (module-level so the fake does not have to provide them)
_IRQ_CENTRAL_CONNECT = const(1)
_IRQ_CENTRAL_DISCONNECT = const(2)
_IRQ_GATTS_WRITE = const(3)
_IRQ_GATTS_READ_REQUEST = const(4)
_IRQ_MTU_EXCHANGED = const(21)
_FLAG_READ = const(0x0002)
_FLAG_WRITE_NO_RESPONSE = const(0x0004)
_FLAG_WRITE = const(0x0008)
_FLAG_NOTIFY = const(0x0010)

_MP_STREAM_POLL = const(3)
_MP_STREAM_POLL_RD = const(0x0001)
_MP_STREAM_POLL_WR = const(0x0004)


# ---- codecs (pure functions, mirrored from tools/spotpear_ble_serial/profile.py) ----------------
def encode_info(mode=MODE_DIRECT, max_payload=MIN_PAYLOAD, features=DIRECT_FEATURES, rx_buffer=0,
                tx_buffer=0, fw=(0, 0, 0), board_id=BOARD_ID_UNKNOWN):
    return struct.pack("<BBHHHHBBBBH", PROTOCOL_VERSION, mode, max_payload, features, rx_buffer,
                       tx_buffer, fw[0], fw[1], fw[2], board_id, 0)


def decode_info(data):
    if len(data) != INFO_LENGTH:
        raise ValueError("INFO must be %d bytes" % INFO_LENGTH)
    v = struct.unpack("<BBHHHHBBBBH", bytes(data))
    return {"protocol_version": v[0], "mode": v[1], "max_payload": v[2], "features": v[3],
            "rx_buffer": v[4], "tx_buffer": v[5], "fw": (v[6], v[7], v[8]), "board_id": v[9],
            "reserved": v[10]}


def encode_line_coding(baud=115200, stop_bits=0, parity=0, data_bits=8, flow=None):
    core = struct.pack("<IBBB", baud, stop_bits, parity, data_bits)
    if flow is None:
        return core
    return core + struct.pack("<B", flow)


def decode_line_coding(data):
    """(baud, stop_bits, parity, data_bits, flow-or-None); ValueError on a bad length."""
    data = bytes(data)
    if len(data) not in (LINE_CODING_LENGTH, LINE_CODING_MAX_LENGTH):
        raise ValueError("LINE_CODING length %d" % len(data))
    baud, stop_bits, parity, data_bits = struct.unpack("<IBBB", data[:LINE_CODING_LENGTH])
    flow = data[LINE_CODING_LENGTH] if len(data) == LINE_CODING_MAX_LENGTH else None
    return baud, stop_bits, parity, data_bits, flow


def validate_line_coding(lc):
    """ValueError for values a bridge would answer with ATT error 0x80."""
    baud, stop_bits, parity, data_bits, flow = lc
    if not (BAUD_MIN <= baud <= BAUD_MAX):
        raise ValueError("baud %d" % baud)
    if stop_bits not in STOP_BITS_CODES:
        raise ValueError("stop bits code %d" % stop_bits)
    if parity not in PARITY_CODES:
        raise ValueError("parity code %d" % parity)
    if data_bits not in DATA_BITS_VALID:
        raise ValueError("data bits %d" % data_bits)
    if flow is not None and flow not in FLOW_CODES:
        raise ValueError("flow code %d" % flow)
    if flow == 1:
        raise ValueError("hardware flow control not available")
    return lc


def encode_credits(grant):
    return struct.pack("<H", grant & 0xFFFF)


def decode_credits(data):
    if len(data) != 2:
        raise ValueError("CREDITS length %d" % len(data))
    return struct.unpack("<H", bytes(data))[0]


def max_payload_for_mtu(mtu):
    return max(MIN_PAYLOAD, min(int(mtu) - 3, MAX_PAYLOAD_CAP))


def uuid128_bytes(uuid_str):
    """The 16 little-endian bytes of a 128-bit UUID string (as bluetooth.UUID would give)."""
    hexstr = uuid_str.replace("-", "")
    raw = bytes(int(hexstr[i:i + 2], 16) for i in range(0, 32, 2))
    return bytes(reversed(raw))


def adv_payloads(name, service_uuid=SERVICE_UUID):
    """(advertising data, scan response): flags + complete name; 128-bit service list."""
    nb = name.encode()
    adv = bytes([2, 0x01, 0x06, len(nb) + 1, 0x09]) + nb
    resp = bytes([17, 0x07]) + uuid128_bytes(service_uuid)
    return adv, resp


def device_name(board="S3", mac=None):
    """SpotPear-{board}-{addr4}: the profile's direct_name_format."""
    if mac is None:
        addr4 = "0000"
    else:
        addr4 = "%02X%02X" % (mac[-2], mac[-1])
    return "%s-%s-%s" % (NAME_PREFIX, board, addr4)


# ---- the server / stream ---------------------------------------------------------------------
class BLESerial(io.IOBase):
    # io.IOBase: os.dupterm() accepts only a stream object; a plain class raised "stream operation not
    # supported" at every boot (the S3 boards, session 14) and the REPL never reached the radio.
    def __init__(self, ble=None, name=None, board="S3", board_id=BOARD_ID_UNKNOWN, fw=(0, 1, 0),
                 rx_ring=4096, tx_ring=4096, on_dtr=None, on_rts=None, timer=None):
        if ble is None:
            ble = bluetooth.BLE()
        self._ble = ble
        self.board = board
        self.board_id = board_id
        self.fw = fw
        self.rx_ring = rx_ring
        self.tx_ring = tx_ring
        self._rx = bytearray()  # host -> target (REPL input)
        self._tx = bytearray()  # target -> host (REPL output)
        self.conn = None
        self.max_payload = MIN_PAYLOAD
        self.ctrl = 0
        self.status = 0
        self.line_coding = DEFAULT_LINE_CODING + (None,)
        self._host_credits = 0  # bytes we may still notify (host -> us grants)
        self._throttled = False  # host has written CREDITS at least once
        self._grant = 0  # bytes the host may still write (our grants)
        self._consumed = 0
        self._on_dtr = on_dtr
        self._on_rts = on_rts
        self._timer = timer
        self._pump_armed = False
        self._name = name
        self.handles = None
        self.started = False
        self.dupterm_active = False

    # ---- lifecycle -----------------------------------------------------------------------------
    def start(self, dupterm=True):
        ble = self._ble
        ble.active(True)
        try:
            ble.config(mtu=PREFERRED_MTU)
        except (OSError, ValueError):
            pass
        if self._name is None:
            try:
                mac = ble.config("mac")[1]
            except (OSError, ValueError, TypeError):
                mac = None
            self._name = device_name(self.board, mac)
        try:
            ble.config(gap_name=self._name)
        except (OSError, ValueError):
            pass
        U = bluetooth.UUID if bluetooth else _StrUUID
        chars = (
            (U(LINE_STATUS_UUID), _FLAG_READ | _FLAG_NOTIFY),
            (U(CTRL_LINES_UUID), _FLAG_READ | _FLAG_WRITE),
            (U(STATUS_UUID), _FLAG_READ | _FLAG_NOTIFY),
            (U(LINE_CODING_UUID), _FLAG_READ | _FLAG_WRITE),
            (U(TXD_UUID), _FLAG_WRITE | _FLAG_WRITE_NO_RESPONSE),
            (U(RXD_UUID), _FLAG_NOTIFY),
            (U(INFO_UUID), _FLAG_READ),
            (U(CREDITS_UUID), _FLAG_WRITE | _FLAG_WRITE_NO_RESPONSE | _FLAG_NOTIFY),
        )
        spotpear_gatt.use(ble)
        self._gatt_irq = self._irq  # one bound method, so spotpear_gatt.remove() knows it again
        spotpear_gatt.add(((U(SERVICE_UUID), chars),), self._registered, self._gatt_irq)
        self._advertise()
        self.started = True
        if dupterm:
            self.attach()
        return self

    def _registered(self, handles):
        # The service's handles, now and whenever spotpear_gatt registers the board's table again.
        ble = self._ble
        ((self.h_line_status, self.h_ctrl, self.h_status, self.h_line_coding, self.h_txd, self.h_rxd,
          self.h_info, self.h_credits),) = handles
        self.handles = {
            "LINE_STATUS": self.h_line_status, "CTRL_LINES": self.h_ctrl, "STATUS": self.h_status,
            "LINE_CODING": self.h_line_coding, "TXD": self.h_txd, "RXD": self.h_rxd,
            "INFO": self.h_info, "CREDITS": self.h_credits,
        }
        ble.gatts_set_buffer(self.h_txd, MAX_PAYLOAD_CAP, True)
        ble.gatts_set_buffer(self.h_line_coding, LINE_CODING_MAX_LENGTH, False)
        ble.gatts_set_buffer(self.h_credits, 2, False)
        ble.gatts_write(self.h_line_status, bytes([LS_TARGET_POWERED | LS_TARGET_LINK_UP]))
        ble.gatts_write(self.h_ctrl, bytes([self.ctrl]))
        ble.gatts_write(self.h_status, bytes([0]))
        ble.gatts_write(self.h_line_coding, encode_line_coding(*self.line_coding[:4]))
        self._update_info()

    def stop(self):
        self.detach()
        # Bluetooth stops unless a MakeCode extension's UART service still uses it
        spotpear_gatt.remove(self._gatt_irq)
        self.started = False

    def attach(self):
        """Route the REPL through this stream (os.dupterm)."""
        import os

        if hasattr(os, "dupterm"):
            os.dupterm(self)
            self.dupterm_active = True
        return self.dupterm_active

    def detach(self):
        import os

        if self.dupterm_active and hasattr(os, "dupterm"):
            os.dupterm(None)
        self.dupterm_active = False

    @property
    def name(self):
        return self._name

    def _advertise(self):
        adv, resp = adv_payloads(self._name)
        spotpear_gatt.advertise(adv, resp)

    def info_bytes(self):
        return encode_info(MODE_DIRECT, self.max_payload, DIRECT_FEATURES, self.rx_ring, self.tx_ring,
                           self.fw, self.board_id)

    def _update_info(self):
        self._ble.gatts_write(self.h_info, self.info_bytes())

    # ---- IRQ ----------------------------------------------------------------------------------
    def _irq(self, event, data):
        if event == _IRQ_CENTRAL_CONNECT:
            self.conn = data[0]
            self.max_payload = MIN_PAYLOAD
            self.ctrl = 0
            self._host_credits = 0
            self._throttled = False
            self._consumed = 0
            self._update_info()
            self._ble.gatts_write(self.h_ctrl, bytes([0]))
            self._grant_initial()
        elif event == _IRQ_CENTRAL_DISCONNECT:
            self.conn = None
            self.ctrl = 0
            self._ble.gatts_write(self.h_ctrl, bytes([0]))
            # spotpear_gatt advertises again once no central is connected
        elif event == _IRQ_MTU_EXCHANGED:
            self.max_payload = max_payload_for_mtu(data[1])
            self._update_info()
        elif event == _IRQ_GATTS_WRITE:
            handle = data[1]
            if handle not in (self.h_txd, self.h_ctrl, self.h_line_coding, self.h_credits):
                return  # another service's (spotpear_gatt shares the table): reading would take its data
            value = self._ble.gatts_read(handle)
            if handle == self.h_txd:
                self._on_txd(value)
            elif handle == self.h_ctrl:
                if len(value):
                    self._on_ctrl(value[0])
            elif handle == self.h_line_coding:
                self._on_line_coding(value)
            elif handle == self.h_credits:
                if len(value) == 2:
                    self._on_credits(decode_credits(value))

    def _on_txd(self, value):
        n = len(value)
        if n == 0:
            return
        if self._grant < n:
            self._set_status(ST_TX_OVERFLOW)
        self._grant = max(0, self._grant - n)
        free = self.rx_ring - len(self._rx)
        if n > free:
            self._set_status(ST_TX_OVERFLOW)
            value = value[:free]
        if len(value):
            self._rx += value
            self._notify_repl()

    def _on_ctrl(self, value):
        rising = value & ~self.ctrl
        self.ctrl = value & 0x0F
        self._ble.gatts_write(self.h_ctrl, bytes([self.ctrl]))
        if rising & CTRL_DTR:
            micropython.schedule(self._do_soft_reset, 0)
        if rising & CTRL_RTS:
            micropython.schedule(self._do_reset, 0)
        # BREAK and POWER: accepted, ignored

    def _do_soft_reset(self, _):
        if self._on_dtr is not None:
            self._on_dtr()
        else:
            machine.soft_reset()

    def _do_reset(self, _):
        if self._on_rts is not None:
            self._on_rts()
        else:
            machine.reset()

    def _on_line_coding(self, value):
        try:
            lc = validate_line_coding(decode_line_coding(value))
        except ValueError:
            # The bridge answers ATT 0x80; a MicroPython GATT server cannot reject a write that
            # already happened, so restore the previous value instead.
            self._set_status(ST_ERROR)
            self._ble.gatts_write(self.h_line_coding, encode_line_coding(*self.line_coding))
            return
        self.line_coding = lc
        self._ble.gatts_write(self.h_line_coding, encode_line_coding(*lc))

    def _on_credits(self, grant):
        self._throttled = True
        if grant == 0:
            self._host_credits = 0
        else:
            self._host_credits += grant
        if not self._grant:
            self._grant_initial()
        self._pump()

    # ---- credits / status ----------------------------------------------------------------------
    def _grant_initial(self):
        free = self.rx_ring - len(self._rx)
        self._grant = free
        self._consumed = 0
        self._notify(self.h_credits, encode_credits(free))

    def _replenish(self, n):
        self._consumed += n
        if self._consumed >= self.rx_ring // CREDIT_REPLENISH_FRACTION:
            g = self._consumed
            self._consumed = 0
            self._grant += g
            self._notify(self.h_credits, encode_credits(g))

    def _set_status(self, bits):
        self.status |= bits
        self._ble.gatts_write(self.h_status, bytes([self.status]))
        self._notify(self.h_status, bytes([self.status]))
        # The ESP32 port does not report read requests, so sticky bits are shown once in a
        # notification and stay readable until the next status change.
        self.status &= ~ST_STICKY

    def _notify(self, handle, data):
        if self.conn is None:
            return False
        try:
            self._ble.gatts_notify(self.conn, handle, data)
            return True
        except OSError:
            return False

    # ---- target -> host --------------------------------------------------------------------------
    def _pump(self, _=None):
        self._pump_armed = False
        if self.conn is None:
            return
        while self._tx:
            n = min(len(self._tx), self.max_payload)
            if self._throttled:
                n = min(n, self._host_credits)
            if n <= 0:
                break
            chunk = bytes(self._tx[:n])
            try:
                self._ble.gatts_notify(self.conn, self.h_rxd, chunk)
            except OSError:
                self._arm_pump()
                break
            self._tx = self._tx[n:]
            if self._throttled:
                self._host_credits -= n

    def _arm_pump(self):
        if self._pump_armed:
            return
        self._pump_armed = True
        if self._timer is None and hasattr(machine, "Timer"):
            self._timer = machine.Timer(-1)
        if self._timer is not None:
            self._timer.init(mode=machine.Timer.ONE_SHOT, period=20, callback=self._pump_tick)
        else:
            micropython.schedule(self._pump, None)

    def _pump_tick(self, t):
        micropython.schedule(self._pump, None)

    def write(self, buf):
        n = len(buf)
        free = self.tx_ring - len(self._tx)
        if n > free:
            self._set_status(ST_RX_OVERFLOW)
            buf = buf[:free]
        self._tx += buf
        self._pump()
        return n

    # ---- host -> target (stream side) -------------------------------------------------------------
    def _notify_repl(self):
        import os

        if self.dupterm_active and hasattr(os, "dupterm_notify"):
            micropython.schedule(_dupterm_notify, None)

    def any(self):
        return len(self._rx)

    def readinto(self, buf):
        n = min(len(buf), len(self._rx))
        if n == 0:
            return None
        buf[:n] = self._rx[:n]
        self._rx = self._rx[n:]
        self._replenish(n)
        return n

    def read(self, n=None):
        if n is None or n > len(self._rx):
            n = len(self._rx)
        if n == 0:
            return None
        data = bytes(self._rx[:n])
        self._rx = self._rx[n:]
        self._replenish(n)
        return data

    def ioctl(self, op, arg):
        if op == _MP_STREAM_POLL:
            flags = _MP_STREAM_POLL_WR
            if self._rx:
                flags |= _MP_STREAM_POLL_RD
            return flags
        return 0


def _dupterm_notify(_):
    import os

    os.dupterm_notify(None)


class _StrUUID:
    """Stand-in when the bluetooth module is missing (host tests without a fake)."""

    def __init__(self, s):
        self.s = s

    def __repr__(self):
        return "UUID(%r)" % self.s


_serial = None


def start(board="S3", board_id=BOARD_ID_S3AMOLED_DIRECT, fw=(0, 1, 0), ble=None, name=None, dupterm=True):
    """Start direct mode; returns the BLESerial (also stored as ble_serial.serial())."""
    global _serial
    if _serial is None:
        _serial = BLESerial(ble=ble, name=name, board=board, board_id=board_id, fw=fw)
    if not _serial.started:
        _serial.start(dupterm=dupterm)
    return _serial


def stop():
    global _serial
    if _serial is not None:
        _serial.stop()
        _serial = None


def serial():
    return _serial
