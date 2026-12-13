"""bridge_model.py: the in-process reference bridge."""
import pytest

from spotpear_ble_serial import profile as P
from spotpear_ble_serial.bridge_model import (
    BridgeModel, FakeMicroPythonTarget, LoopbackTarget, Pins, VirtualClock, DEFAULT_BRIDGE_FEATURES,
)
from spotpear_ble_serial.profile import AttError, CtrlLines, Feature, Info, LineCoding, LineStatus, Status

RXD, TXD, CREDITS, STATUS, LINE_STATUS, CTRL, LC, INFO = (
    P.RXD_UUID, P.TXD_UUID, P.CREDITS_UUID, P.STATUS_UUID, P.LINE_STATUS_UUID, P.CTRL_LINES_UUID,
    P.LINE_CODING_UUID, P.INFO_UUID,
)
RING = P.TX_RING_BYTES


def u16(n: int) -> bytes:
    return n.to_bytes(2, "little")


class Harness:
    def __init__(self, target=None, **kw):
        self.clock = VirtualClock()
        self.target = target if target is not None else LoopbackTarget()
        self.model = BridgeModel(self.target, self.clock, **kw)
        self.model.connect(mtu=kw.pop("mtu", 247) if "mtu" in kw else 247)

    def subscribe(self, *uuids):
        for u in uuids:
            self.model.subscribe(u, True)

    def notes(self, uuid):
        return [d for u, d in self.model.notifications if u == uuid]

    def rx_bytes(self):
        return b"".join(self.notes(RXD))

    def clear(self):
        self.model.notifications.clear()


@pytest.fixture
def h():
    return Harness()


# ---------------------------------------------------------------- INFO --------------------

def test_info_max_payload_follows_mtu(h):
    m = h.model
    info = Info.decode(m.handle_read(INFO))
    assert info.protocol_version == 1 and info.mode == 0 and info.max_payload == 244
    assert info.features == DEFAULT_BRIDGE_FEATURES and info.board_id == 1
    assert info.rx_buffer == 16384 and info.tx_buffer == 16384 and info.reserved == 0
    m.set_mtu(23)
    assert Info.decode(m.handle_read(INFO)).max_payload == 20
    m.set_mtu(517)
    assert Info.decode(m.handle_read(INFO)).max_payload == 512
    m.set_mtu(2000)
    assert Info.decode(m.handle_read(INFO)).max_payload == 512


def test_info_before_mtu_exchange_is_20():
    m = BridgeModel(LoopbackTarget(), VirtualClock())
    m.connect()
    assert Info.decode(m.handle_read(INFO)).max_payload == 20


def test_info_is_configurable():
    m = BridgeModel(LoopbackTarget(), VirtualClock(), mode=1, board_id=16,
                    features=int(Feature.CREDITS | Feature.LINE_CODING | Feature.BOOTLOADER_CMD), fw_version=(1, 2, 3))
    m.connect(mtu=100)
    info = Info.decode(m.handle_read(INFO))
    assert (info.mode, info.board_id, info.fw_version, info.max_payload) == (1, 16, "1.2.3", 97)
    assert info.has("BOOTLOADER_CMD") and not info.has("HAS_EN")


# ---------------------------------------------------------------- credits host -> bridge ---

def test_initial_grant_on_credits_subscribe(h):
    h.subscribe(RXD)
    assert h.notes(CREDITS) == []
    h.subscribe(CREDITS)
    assert h.notes(CREDITS) == [u16(RING)]
    assert h.model.host_credits == RING and h.model.credits_subscribed


def test_resubscribe_resets_counters_and_regrants(h):
    h.subscribe(RXD, CREDITS)
    h.model.handle_write(CREDITS, u16(1000))
    h.model.handle_write(TXD, b"x" * 100)
    h.clock.advance_ms(5)  # the echo coalesces before it is notified
    assert h.model.host_credits == RING - 100 and h.model.rx_credits == 1000 - 100
    h.model.subscribe(CREDITS, False)
    assert h.model.host_credits == 0 and h.model.rx_credits == 0 and not h.model.credits_subscribed
    h.clear()
    h.model.subscribe(CREDITS, True)
    assert h.notes(CREDITS) == [u16(RING)]
    assert h.model.rx_credits == 0


def test_txd_consumes_credits_and_replenishes_at_a_quarter(h):
    h.subscribe(RXD, CREDITS)
    h.clear()
    m = h.model
    m.pause_uart()  # keep bytes in the ring so nothing drains
    quarter = RING // 4
    for _ in range(quarter // 244):
        m.handle_write(TXD, b"a" * 244)
    m.handle_write(TXD, b"a" * (quarter - (quarter // 244) * 244))
    assert m.host_credits == RING - quarter and len(m.tx_ring) == quarter
    assert h.notes(CREDITS) == []
    m.drain_tx(quarter - 1)
    assert h.notes(CREDITS) == []  # not yet a quarter of the ring
    m.drain_tx(1)
    assert h.notes(CREDITS) == [u16(quarter)]
    assert m.host_credits == RING


def test_write_beyond_credits_drops_with_tx_overflow(h):
    h.subscribe(RXD, CREDITS, STATUS)
    m = h.model
    m.pause_uart()
    m.host_credits = 10  # pretend the host ignored the grant accounting
    m.handle_write(TXD, b"0123456789ABCDEF")
    assert len(m.tx_ring) == 10 and m.stats["tx_dropped"] == 6
    assert m.handle_read(STATUS)[0] & Status.TX_OVERFLOW
    assert not (m.handle_read(STATUS)[0] & Status.TX_OVERFLOW)  # cleared on read
    assert h.notes(STATUS) and h.notes(STATUS)[-1][0] & Status.TX_OVERFLOW


def test_txd_length_rules(h):
    h.subscribe(RXD, CREDITS)
    m = h.model
    m.handle_write(TXD, b"")  # ignored
    assert m.host_credits == RING and m.stats["txd_writes"] == 0
    with pytest.raises(AttError) as e:
        m.handle_write(TXD, b"x" * 245)
    assert e.value.code == 0x0D
    m.handle_write(TXD, b"x" * 244)
    assert h.target.received == 244


# ---------------------------------------------------------------- credits bridge -> host ---

def test_rxd_waits_for_host_credits(h):
    h.subscribe(RXD, CREDITS)
    m = h.model
    m.target_output(b"hello")
    h.clock.advance_ms(10)
    assert h.notes(RXD) == [] and len(m.rx_ring) == 5
    m.handle_write(CREDITS, u16(3))
    assert h.notes(RXD) == [b"hel"] and m.rx_credits == 0
    m.handle_write(CREDITS, u16(100))
    h.clock.advance_ms(5)
    assert h.notes(RXD) == [b"hel", b"lo"] and m.rx_credits == 98


def test_credit_write_zero_resets_the_counter(h):
    h.subscribe(RXD, CREDITS)
    h.model.handle_write(CREDITS, u16(500))
    h.model.handle_write(CREDITS, b"\x00\x00")
    assert h.model.rx_credits == 0
    with pytest.raises(AttError) as e:
        h.model.handle_write(CREDITS, b"\x01")
    assert e.value.code == 0x0D


def test_rx_overflow_when_host_starves_the_bridge(h):
    h.subscribe(RXD, CREDITS, STATUS)
    m = h.model
    m.target_output(b"x" * (RING + 100))
    assert len(m.rx_ring) == RING and m.stats["rx_dropped"] == 100
    assert m.handle_read(STATUS)[0] & Status.RX_OVERFLOW


# ---------------------------------------------------------------- unthrottled mode ---------

def test_no_credits_subscription_is_unthrottled(h):
    h.subscribe(RXD)
    m = h.model
    assert not m.credits_subscribed
    m.target_output(b"a" * 1000)
    h.clock.advance_ms(5)
    assert h.rx_bytes() == b"a" * 1000
    assert all(len(d) <= 244 for d in h.notes(RXD))
    m.handle_write(TXD, b"z" * 244)  # no credits needed either
    h.clock.advance_ms(5)
    assert h.rx_bytes().endswith(b"z" * 244) and m.stats["tx_dropped"] == 0


def test_unthrottled_overflow_flags(h):
    h.subscribe(STATUS)  # neither RXD nor CREDITS subscribed
    m = h.model
    m.target_output(b"r" * (RING + 1))
    assert m.stats["rx_dropped"] == 1
    m.pause_uart()
    for _ in range(RING // 244 + 1):
        m.handle_write(TXD, b"t" * 244)
    assert len(m.tx_ring) == RING and m.stats["tx_dropped"] > 0
    v = m.handle_read(STATUS)[0]
    assert v & Status.RX_OVERFLOW and v & Status.TX_OVERFLOW and v & Status.DATA_READY and not v & Status.TX_DONE
    assert h.notes(STATUS)[-1][0] & (Status.RX_OVERFLOW | Status.TX_OVERFLOW)
    assert not (m.handle_read(STATUS)[0] & P.STATUS_STICKY_MASK)


# ---------------------------------------------------------------- coalescing ---------------

def test_rxd_coalesces_for_5ms_or_max_payload(h):
    h.subscribe(RXD)
    m = h.model
    m.target_output(b"0123456789")
    assert h.notes(RXD) == []
    h.clock.advance_ms(4)
    m.target_output(b"abcde")
    assert h.notes(RXD) == []
    h.clock.advance_ms(1)  # 5 ms after the FIRST byte
    assert h.notes(RXD) == [b"0123456789abcde"]
    h.clear()
    m.target_output(b"x" * 244)  # a full payload goes out immediately
    assert h.notes(RXD) == [b"x" * 244]
    h.clear()
    m.target_output(b"y" * 500)
    assert h.notes(RXD) == [b"y" * 244, b"y" * 244]
    h.clock.advance_ms(5)
    assert h.notes(RXD) == [b"y" * 244, b"y" * 244, b"y" * 12]


def test_coalesce_timer_is_not_restarted_by_later_bytes(h):
    h.subscribe(RXD)
    for i in range(4):
        h.model.target_output(b"a")
        h.clock.advance_ms(1)
    assert h.notes(RXD) == []
    h.clock.advance_ms(1)
    assert h.notes(RXD) == [b"aaaa"]


# ---------------------------------------------------------------- STATUS -------------------

def test_status_sticky_bits_clear_on_read_and_rate_limit(h):
    h.subscribe(STATUS)
    m = h.model
    h.clear()
    m.set_sticky(Status.UART_ERROR)
    assert len(h.notes(STATUS)) == 1 and h.notes(STATUS)[0][0] & Status.UART_ERROR
    assert m.handle_read(STATUS)[0] & Status.UART_ERROR
    assert not m.handle_read(STATUS)[0] & Status.UART_ERROR
    h.clear()
    m.set_sticky(Status.ERROR)  # within 50 ms of the last notification: deferred
    assert h.notes(STATUS) == []
    m.set_sticky(Status.UART_ERROR)
    h.clock.advance_ms(49)
    assert h.notes(STATUS) == []
    h.clock.advance_ms(1)
    assert len(h.notes(STATUS)) == 1
    assert h.notes(STATUS)[0][0] & Status.ERROR and h.notes(STATUS)[0][0] & Status.UART_ERROR
    assert m.handle_read(STATUS)[0] & (Status.ERROR | Status.UART_ERROR)
    assert m.handle_read(STATUS)[0] & P.STATUS_STICKY_MASK == 0


def test_status_data_ready_and_tx_done(h):
    m = h.model
    assert m.handle_read(STATUS)[0] == Status.TX_DONE
    m.target_output(b"q")
    assert m.handle_read(STATUS)[0] == Status.TX_DONE | Status.DATA_READY
    m.pause_uart()
    m.handle_write(TXD, b"w")
    assert m.handle_read(STATUS)[0] == Status.DATA_READY
    m.resume_uart()
    assert m.handle_read(STATUS)[0] & Status.TX_DONE


# ---------------------------------------------------------------- CTRL_LINES ---------------

@pytest.mark.parametrize("dtr,rts,en_low,boot_low", [
    (0, 0, False, False),
    (0, 1, True, False),
    (1, 0, False, True),
    (1, 1, False, False),
])
def test_ctrl_lines_nodemcu_truth_table(h, dtr, rts, en_low, boot_low):
    v = (CtrlLines.DTR if dtr else 0) | (CtrlLines.RTS if rts else 0)
    h.model.handle_write(CTRL, bytes([int(v)]))
    assert h.model.pins == Pins(EN=en_low, BOOT=boot_low)
    assert h.model.handle_read(CTRL) == bytes([int(v)])


def test_ctrl_lines_break_and_power(h):
    m = h.model
    h.subscribe(LINE_STATUS)
    m.handle_write(CTRL, bytes([int(CtrlLines.POWER)]))
    assert m.pins.POWER and m.handle_read(LINE_STATUS)[0] & LineStatus.TARGET_POWERED
    assert h.notes(LINE_STATUS) == [bytes([int(LineStatus.TARGET_POWERED)])]
    m.handle_write(CTRL, bytes([int(CtrlLines.POWER | CtrlLines.BREAK)]))
    assert m.pins.BREAK
    m.handle_write(TXD, b"lost")  # TX line held low: nothing reaches the target
    assert h.target.received == 0
    m.handle_write(CTRL, bytes([0]))
    assert h.notes(LINE_STATUS)[-1] == b"\x00"
    assert h.target.pin_events == [("POWER", True), ("BREAK", True), ("BREAK", False), ("POWER", False)]


def test_ctrl_lines_pin_log_for_classic_sequence(h):
    m = h.model
    m.handle_write(CTRL, bytes([int(CtrlLines.RTS)]))
    h.clock.advance_ms(100)
    m.handle_write(CTRL, bytes([int(CtrlLines.DTR)]))
    h.clock.advance_ms(50)
    m.handle_write(CTRL, bytes([0]))
    assert m.pin_transitions() == [("EN", True), ("BOOT", True), ("EN", False), ("BOOT", False)]
    assert [round(t.t, 3) for t in m.pin_log] == [0.0, 0.1, 0.1, 0.15]


def test_ctrl_lines_ignored_without_the_feature():
    m = BridgeModel(LoopbackTarget(), VirtualClock(), features=int(Feature.CREDITS | Feature.LINE_CODING))
    m.connect(mtu=247)
    m.handle_write(CTRL, bytes([0x0F]))
    assert m.pins == Pins() and m.pin_log == []
    assert m.handle_read(CTRL) == b"\x0f"  # accepted, and reported back
    with pytest.raises(AttError) as e:
        m.handle_write(CTRL, b"\x00\x00")
    assert e.value.code == 0x0D


# ---------------------------------------------------------------- LINE_CODING --------------

def test_line_coding_validation(h):
    m = h.model
    assert len(m.handle_read(LC)) == 7  # no HW_FLOW feature: the 7-byte form
    assert LineCoding.decode(m.handle_read(LC)) == LineCoding()
    m.handle_write(LC, LineCoding.from_params(baud=921600).encode())
    assert m.line_coding.baud == 921600
    m.handle_write(LC, LineCoding.from_params(baud=9600, parity="even", stop_bits=2, flow="none").encode())
    assert len(m.line_coding_log) == 2 and m.line_coding.parity == 2
    for bad, code in (
        (LineCoding(baud=100).encode(), 0x80),
        (LineCoding(baud=4_000_000).encode(), 0x80),
        (LineCoding(data_bits=9).encode(), 0x80),
        (LineCoding(parity=7).encode(), 0x80),
        (LineCoding(flow_control=1).encode(), 0x80),  # hardware flow on a bridge without HW_FLOW
        (b"\x00" * 6, 0x0D),
        (b"\x00" * 9, 0x0D),
    ):
        with pytest.raises(AttError) as e:
            m.handle_write(LC, bad)
        assert e.value.code == code, bad
    assert m.line_coding.baud == 9600  # rejected writes leave the coding alone


def test_line_coding_with_hw_flow_feature():
    m = BridgeModel(LoopbackTarget(), VirtualClock(), features=DEFAULT_BRIDGE_FEATURES | int(Feature.HW_FLOW))
    m.connect()
    assert len(m.handle_read(LC)) == 8
    m.handle_write(LC, LineCoding(flow_control=1).encode())
    assert m.handle_read(LC)[7] == 1


# ---------------------------------------------------------------- LINE_STATUS --------------

def test_target_link_up_holds_for_2s(h):
    h.subscribe(LINE_STATUS, RXD)
    m = h.model
    m.target_output(b"x")
    assert h.notes(LINE_STATUS) == [bytes([int(LineStatus.TARGET_LINK_UP)])]
    h.clock.advance_ms(1500)
    m.target_output(b"y")  # re-arms
    h.clock.advance_ms(1500)
    assert len(h.notes(LINE_STATUS)) == 1
    h.clock.advance_ms(500)
    assert h.notes(LINE_STATUS)[-1] == b"\x00"
    m.set_input_lines(cts=True, dcd=True)
    assert m.handle_read(LINE_STATUS)[0] == LineStatus.CTS | LineStatus.DCD


# ---------------------------------------------------------------- disconnect ---------------

def test_disconnect_releases_lines_keeps_power_resets_credits(h):
    h.subscribe(RXD, CREDITS, STATUS)
    m = h.model
    m.handle_write(CTRL, bytes([int(CtrlLines.RTS | CtrlLines.BREAK | CtrlLines.POWER)]))
    assert m.pins == Pins(EN=True, BREAK=True, POWER=True)
    m.handle_write(CREDITS, u16(4000))
    m.pause_uart()
    m.handle_write(TXD, b"pending")
    n_log = len(m.pin_log)
    m.disconnect()
    assert m.pins == Pins(POWER=True)
    assert m.handle_read(CTRL) == bytes([int(CtrlLines.POWER)])
    assert set(m.pin_transitions(n_log)) == {("EN", False), ("BREAK", False)}
    assert m.host_credits == 0 and m.rx_credits == 0 and not m.credits_subscribed
    assert m.subscriptions == set() and not m.connected
    assert len(m.tx_ring) == 0 and len(m.rx_ring) == 0
    m.connect()
    assert Info.decode(m.handle_read(INFO)).max_payload == 20  # MTU exchange pending again
    m.subscribe(CREDITS, True)
    assert m.notifications[-1] == (CREDITS, u16(RING))


# ---------------------------------------------------------------- misc ATT rules ----------

def test_att_permissions(h):
    m = h.model
    for u, code in ((TXD, 0x02), (RXD, 0x02), (P.NUS_RX_UUID, 0x02)):
        with pytest.raises(AttError) as e:
            m.handle_read(u)
        assert e.value.code == code
    for u in (INFO, STATUS, LINE_STATUS, RXD, P.NUS_TX_UUID):
        with pytest.raises(AttError) as e:
            m.handle_write(u, b"\x00")
        assert e.value.code == 0x03
    with pytest.raises(AttError) as e:
        m.handle_read("0000fff5-5350-4541-5242-4c4553455249")
    assert e.value.code == 0x0A
    assert m.handle_read(CREDITS) == u16(0)


def test_nus_characteristics_share_the_rings(h):
    h.subscribe(P.NUS_TX_UUID)
    m = h.model
    m.handle_write(P.NUS_RX_UUID, b"ping")
    h.clock.advance_ms(5)
    assert h.notes(P.NUS_TX_UUID) == [b"ping"] and h.notes(RXD) == []
    h.subscribe(RXD)
    m.handle_write(TXD, b"both")
    h.clock.advance_ms(5)
    assert h.notes(RXD) == [b"both"] and h.notes(P.NUS_TX_UUID)[-1] == b"both"


# ---------------------------------------------------------------- 1 MB loopback ------------

def test_1mb_loopback_through_the_model_with_credits(h):
    h.subscribe(RXD, CREDITS, STATUS)
    m = h.model
    m.record_notifications = False
    received = bytearray()
    host_credits = [0]
    rx_window = 16384
    consumed_since_grant = [0]

    def on_notify(uuid, data):
        if uuid == RXD:
            received.extend(data)
            consumed_since_grant[0] += len(data)
            if consumed_since_grant[0] >= rx_window // 4:
                m.handle_write(CREDITS, u16(consumed_since_grant[0]))
                consumed_since_grant[0] = 0
        elif uuid == CREDITS:
            host_credits[0] += int.from_bytes(data, "little")

    m.on_notify = on_notify
    m.subscribe(CREDITS, True)  # resubscribe so the fixture's grant reaches on_notify
    m.handle_write(CREDITS, u16(rx_window))
    n = 1 << 20
    payload = bytes((i * 31 + (i >> 9)) & 0xFF for i in range(n))
    off = 0
    stalls = 0
    while off < n:
        chunk = min(m.max_payload, n - off, host_credits[0])
        if chunk <= 0:
            stalls += 1
            assert stalls < 10, "credit stall with an idle target"
            continue
        m.handle_write(TXD, payload[off:off + chunk])
        host_credits[0] -= chunk
        off += chunk
    h.clock.advance_ms(5)
    assert len(received) == n and bytes(received) == payload
    assert m.stats["rx_dropped"] == 0 and m.stats["tx_dropped"] == 0
    assert m.handle_read(STATUS)[0] & P.STATUS_STICKY_MASK == 0
    assert m.stats["credit_grants"] > 100


# ---------------------------------------------------------------- targets ------------------

def test_fake_micropython_target_ident_and_bootloader():
    hh = Harness(FakeMicroPythonTarget())
    hh.subscribe(RXD)
    m, t = hh.model, hh.target
    m.handle_write(TXD, b"\x03import os ; print(os.uname().machine)\r")
    hh.clock.advance_ms(5)
    out = hh.rx_bytes()
    assert b"Spotpear" in out and out.endswith(b">>> ")
    assert t.state == "running"
    hh.clear()
    m.handle_write(TXD, b"\r\x01")
    hh.clock.advance_ms(5)
    assert t.state == "raw" and b"raw REPL" in hh.rx_bytes()
    hh.clear()
    m.handle_write(TXD, b"import machine\r\nmachine.bootloader()\r\n\x04")
    hh.clock.advance_ms(500)
    assert t.state == "bootloader"
    hh.clear()
    m.handle_write(TXD, b"\x03\x03\r\nprint(1)\r\n")
    hh.clock.advance_ms(50)
    assert hh.rx_bytes() == b""  # silent until a reset pin transition
    m.handle_write(CTRL, bytes([int(CtrlLines.RTS)]))
    assert t.state == "reset"
    m.handle_write(CTRL, bytes([0]))
    hh.clock.advance_ms(5)
    assert t.state == "running" and b"MicroPython" in hh.rx_bytes()


def test_fake_micropython_target_without_hook_reports_error():
    hh = Harness(FakeMicroPythonTarget(has_bootloader_hook=False))
    hh.subscribe(RXD)
    hh.model.handle_write(TXD, b"\x01import machine\r\nmachine.bootloader()\r\n\x04")
    hh.clock.advance_ms(5)
    assert hh.target.state == "raw" and b"NotImplementedError" in hh.rx_bytes()
