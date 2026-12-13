"""central.py against FakeBleakClient / BridgeModel."""
import asyncio

import pytest

from spotpear_ble_serial import profile as P
from spotpear_ble_serial.bridge_model import FakeMicroPythonTarget, LoopbackTarget
from spotpear_ble_serial.central import BleSerialCentral, CreditTimeout, SerialError
from spotpear_ble_serial.fake_client import FakeBleakClient, fake_central
from spotpear_ble_serial.profile import CtrlLines, Feature, LineStatus, Status

RXD, TXD, CREDITS, STATUS, LINE_STATUS, CTRL, LC, INFO = (
    P.RXD_UUID, P.TXD_UUID, P.CREDITS_UUID, P.STATUS_UUID, P.LINE_STATUS_UUID, P.CTRL_LINES_UUID,
    P.LINE_CODING_UUID, P.INFO_UUID,
)


async def opened(target=None, **kw):
    s = fake_central(target, **kw)
    await s.central.connect("AA:BB:CC:DD:EE:FF")
    await s.central.open()
    return s


async def test_open_sequence_order():
    s = fake_central()
    c = s.central
    assert await c.connect("AA:BB:CC:DD:EE:FF") == "v1"
    info = await c.open(baud=921600)
    ops = s.client.ops
    subs = [i for i, op in enumerate(ops) if op[0] == "start_notify"]
    assert [ops[i][1] for i in subs] == [RXD, STATUS, LINE_STATUS, CREDITS]
    info_read = s.client.op_index("read", INFO)
    assert info_read > max(subs), "INFO must be read after subscribing (MTU exchanged, max_payload final)"
    assert info.max_payload == 244 == c.max_payload
    lc_write = s.client.op_index("write", LC)
    ctrl_write = s.client.op_index("write", CTRL)
    credit_write = s.client.op_index("write", CREDITS)
    assert info_read < lc_write < ctrl_write < credit_write
    assert ops[lc_write][2][:4] == (921600).to_bytes(4, "little") and ops[lc_write][3] is True
    assert ops[ctrl_write][2] == b"\x00" and ops[ctrl_write][3] is True, "no DTR on open"
    assert not (s.model.ctrl_lines & CtrlLines.DTR) and s.model.pin_log == []
    assert ops[credit_write][2] == (16384).to_bytes(2, "little")
    assert s.model.rx_credits == 16384
    assert c.host_credits == 16384 and c.credit_grants == [16384]
    assert s.model.line_coding.baud == 921600
    await c.close()
    assert not s.client.is_connected and not c.is_open


async def test_write_fragments_at_max_payload():
    s = await opened()
    c = s.central
    await c.write(b"x" * 1000)
    writes = s.client.ops_of("write", TXD)
    assert [len(w[2]) for w in writes] == [244, 244, 244, 244, 24]
    assert all(w[3] is False for w in writes)  # write-without-response
    assert c.host_credits == 16384 - 1000
    assert await c.read_exactly(1000, timeout=1) == b"x" * 1000
    await c.close()


async def test_write_honours_credits_stall_and_resume():
    s = await opened()
    c, m = s.central, s.model
    m.pause_uart()
    task = asyncio.ensure_future(c.write(b"a" * (16384 + 100), timeout=5))
    for _ in range(2000):  # each fake write yields once; run until the writer is out of credits
        await asyncio.sleep(0)
        if c.host_credits == 0 and c.bytes_written == 16384:
            break
    for _ in range(20):
        await asyncio.sleep(0)
    assert not task.done()
    assert c.host_credits == 0 and len(m.tx_ring) == 16384
    assert c.bytes_written == 16384
    m.drain_tx(4096)  # a quarter drained -> the bridge grants 4096
    await asyncio.wait_for(task, 2)
    assert c.bytes_written == 16384 + 100 and c.host_credits == 4096 - 100
    m.resume_uart()
    got = await c.read_exactly(16384 + 100, timeout=2)
    assert got == b"a" * (16384 + 100)
    await c.close()


async def test_credit_timeout_when_bridge_never_grants():
    s = await opened(credit_timeout=0.05)
    s.model.pause_uart()
    await s.central.write(b"b" * 16384)
    with pytest.raises(CreditTimeout):
        await s.central.write(b"c")
    await s.central.close()


async def test_host_replenishes_rx_credits_after_a_quarter():
    s = await opened()
    c, m = s.central, s.model
    before = len(s.client.ops_of("write", CREDITS))
    m.target_output(b"r" * 4000)
    assert await c.read_exactly(4000, timeout=1) == b"r" * 4000
    assert len(s.client.ops_of("write", CREDITS)) == before  # 4000 < 4096
    m.target_output(b"s" * 200)
    await c.read_exactly(200, timeout=1)
    grants = s.client.ops_of("write", CREDITS)
    assert len(grants) == before + 1 and grants[-1][2] == (4200).to_bytes(2, "little")
    assert m.rx_credits == 16384
    await c.close()


async def test_classic_reset_pin_transitions():
    s = await opened(FakeMicroPythonTarget())
    c, m = s.central, s.model
    t0 = s.clock.now()
    await c.reset_classic()
    assert m.pin_transitions() == [("EN", True), ("BOOT", True), ("EN", False), ("BOOT", False)]
    times = [round(p.t - t0, 3) for p in m.pin_log]
    assert times == [0.0, 0.1, 0.1, 0.15]
    assert s.target.state == "bootloader"
    ctrl = s.client.ops_of("write", CTRL)[1:]  # after the open()'s CTRL_LINES=0
    assert [w[2][0] for w in ctrl] == [CtrlLines.RTS, CtrlLines.DTR, 0]
    assert all(w[3] is True for w in ctrl), "CTRL_LINES is written with response"
    assert await c.read_ctrl_lines() == 0
    await c.close()


async def test_hard_reset_reboots_into_the_app():
    s = await opened(FakeMicroPythonTarget())
    c, m = s.central, s.model
    await c.reset_classic()
    assert s.target.state == "bootloader"
    n = len(m.pin_log)
    await c.hard_reset()
    assert m.pin_transitions(n) == [("EN", True), ("EN", False)]
    assert s.target.state == "running"
    banner = await c.read_until(b">>> ", timeout=1)
    assert b"MicroPython" in banner and b"Spotpear" in banner
    await c.close()


async def test_bootloader_cmd_takes_micropython_to_bootloader():
    s = await opened(FakeMicroPythonTarget())
    c = s.central
    await c.write(b"\x03import os ; print(os.uname().machine)\r")
    ident = await c.read_until(b">>> ", timeout=1)
    assert b"Spotpear-C3-MiniTV-144" in ident
    t0 = s.clock.now()
    await c.enter_bootloader_cmd()
    assert s.target.state == "bootloader"
    assert s.target.executed[-1].strip() == "import machine\r\nmachine.bootloader()".strip()
    assert c.in_waiting == 0, "RXD discarded after the 500 ms wait"
    assert round(s.clock.now() - t0, 2) == pytest.approx(0.65, abs=0.02)
    assert s.model.pin_log == [], "the bridge never touches EN/BOOT on its own"
    assert c.line_coding.baud == 115200
    assert await c.read(timeout=0.05) == b""  # silent in the ROM
    await c.close()


async def test_nus_fallback():
    s = fake_central(LoopbackTarget(), v1=False, nus=True)
    c = s.central
    assert await c.connect("11:22:33:44:55:66") == "nus"
    info = await c.open()
    assert c.transport == "nus" and info.features == 0 and info.protocol_version == 0
    assert c.max_payload == 244 and not c.credits_enabled
    assert s.client.ops_of("start_notify") == [("start_notify", P.NUS_TX_UUID)]
    assert s.client.ops_of("read") == []
    await c.write(b"hello nus " * 40)
    assert await c.read_exactly(400, timeout=1) == b"hello nus " * 40
    assert [w[1] for w in s.client.ops_of("write")] == [P.NUS_RX_UUID] * 2
    assert await c.set_signals(dtr=True, rts=True) == 3  # resolves without effect
    assert s.model.pin_log == []
    assert await c.get_signals() == {"ri": False, "cts": False, "dsr": False, "dcd": False,
                                     "target_powered": False, "target_link_up": False,
                                     "dtr": True, "rts": True, "break": False, "power": False}
    assert await c.read_status() == 0
    await c.hard_reset()  # no CTRL_LINES on NUS
    assert s.client.ops_of("write", CTRL) == []
    await c.close()


async def test_neither_service_is_an_error():
    s = fake_central(v1=False, nus=False)
    with pytest.raises(SerialError):
        await s.central.connect("x")


async def test_loopback_test_1mb():
    s = await opened()
    r = await s.central.loopback_test(1 << 20, timeout=30)
    assert r.ok and r.bytes_received == 1 << 20 and r.lost == 0 and r.mismatches == 0
    assert not r.rx_overflow and not r.tx_overflow
    assert s.model.stats["rx_dropped"] == 0 and s.model.stats["tx_dropped"] == 0
    assert s.model.stats["credit_grants"] > 200
    assert r.bytes_per_second > 0 and "lost=0" in str(r)
    await s.central.close()


async def test_loopback_reports_loss_in_unthrottled_mode():
    s = fake_central(model_kwargs={"features": int(Feature.LINE_CODING | Feature.NUS_COMPAT)})
    c = s.central
    await c.connect("x")
    await c.open()
    assert not c.credits_enabled and s.client.ops_of("write", CREDITS) == []
    s.model.subscribe(RXD, False)  # nobody drains the bridge's rx ring
    s.model.pause_uart()
    for _ in range(80):
        await c.write(b"z" * 244)
    assert s.model.stats["tx_dropped"] > 0
    assert await c.read_status() & Status.TX_OVERFLOW
    await c.close()


async def test_length_rejection_halves_the_chunk_and_rereads_info():
    s = await opened()
    c, m = s.central, s.model
    m.set_mtu(23)  # the bridge's max_payload shrinks to 20 behind the host's back
    await c.write(b"k" * 300)
    sizes = [len(w[2]) for w in s.client.ops_of("write", TXD)]
    assert sizes[0] == 244 and all(n <= 20 for n in sizes[1:]) and sum(sizes[1:]) == 300
    assert c.max_payload == 20 and len(s.client.ops_of("read", INFO)) == 2
    await c.close()


async def test_status_and_line_status_notifications_and_reads():
    s = await opened()
    c, m = s.central, s.model
    m.handle_write(CTRL, b"\x00")
    await c.set_signals(power=True)
    for _ in range(5):
        await asyncio.sleep(0)
    assert c.line_status_log[-1] & LineStatus.TARGET_POWERED
    sig = await c.get_signals()
    assert sig["target_powered"] and sig["power"] and not sig["dtr"]
    m.set_sticky(Status.UART_ERROR)
    assert c.status_log[-1] & Status.UART_ERROR
    assert await c.read_status() & Status.UART_ERROR
    assert not (await c.read_status() & Status.UART_ERROR)
    await c.set_signals(brk=True)
    assert m.pins.BREAK
    await c.close()


async def test_link_drop_releases_lines_and_fails_writes():
    s = await opened()
    c, m = s.central, s.model
    await c.set_signals(rts=True, power=True)
    assert m.pins.EN and m.pins.POWER
    s.client.drop_link()
    assert not c.is_open and not c.connected
    assert not m.pins.EN and m.pins.POWER and m.host_credits == 0
    with pytest.raises(SerialError):
        await c.write(b"x")


async def test_async_iterator_yields_chunks():
    s = await opened()
    c, m = s.central, s.model
    m.target_output(b"abc")
    chunks = []
    async for chunk in c:
        chunks.append(chunk)
        if b"".join(chunks) == b"abc":
            break
    assert b"".join(chunks) == b"abc"
    await c.close()


async def test_scan_filters_on_service_uuid_and_name():
    class Dev:
        def __init__(self, address, name):
            self.address, self.name = address, name

    class Adv:
        def __init__(self, name, uuids, rssi):
            self.local_name, self.service_uuids, self.rssi = name, uuids, rssi

    async def discover(timeout):
        return {
            "1": (Dev("1", "SpotPear-Bridge-1234"), Adv("SpotPear-Bridge-1234", [P.SERVICE_UUID.upper()], -50)),
            "2": (Dev("2", None), Adv(None, [P.NUS_SERVICE_UUID], -60)),
            "3": (Dev("3", "SpotPear-c3-minitv-144-ABCD"), Adv("SpotPear-c3-minitv-144-ABCD", [], -70)),
            "4": (Dev("4", "Other"), Adv("Other", ["0000180f-0000-1000-8000-00805f9b34fb"], -40)),
            "5": (Dev("5", "SpotPear-mpy"), Adv("SpotPear-mpy", [P.NUS_SERVICE_UUID], -65)),
        }

    c = BleSerialCentral(discover=discover)
    res = await c.scan(1.0)
    assert [r.address for r in res] == ["1", "3", "5"]
    assert res[0].v1 and not res[0].nus and res[0].transport == "v1"
    assert res[1].v1 and res[1].name.startswith("SpotPear")
    assert res[2].nus and not res[2].v1 and res[2].transport == "nus"
    assert len(await c.scan(1.0, all_devices=True)) == 5
