"""mock_peripheral.py: importable and well-behaved without bless; GATT layout from the profile."""
import asyncio
import sys

import pytest

from spotpear_ble_serial import profile as P
from spotpear_ble_serial.bridge_model import AsyncioClock, BridgeModel, FakeMicroPythonTarget, LoopbackTarget
from spotpear_ble_serial.mock_peripheral import DEFAULT_MOCK_NAME, MockPeripheral, gatt_layout, make_target


def test_gatt_layout_from_profile_v1_first():
    layout = gatt_layout()
    assert layout[0][0] == P.SERVICE_UUID, "bless advertises only the first service"
    assert layout[1][0] == P.NUS_SERVICE_UUID
    v1 = dict(layout[0][1])
    assert set(v1) == set(P.CHAR_UUID.values())
    assert v1[P.TXD_UUID] == ["write-without-response", "write"] and v1[P.RXD_UUID] == ["notify"]
    assert dict(layout[1][1])[P.NUS_TX_UUID] == ["notify"]
    assert DEFAULT_MOCK_NAME == "SpotPear-Bridge-MOCK"


def test_make_target():
    assert isinstance(make_target("loopback"), LoopbackTarget)
    assert isinstance(make_target("micropython"), FakeMicroPythonTarget)
    with pytest.raises(ValueError):
        make_target("nope")


def test_start_without_bless_raises_clear_error(monkeypatch):
    monkeypatch.setitem(sys.modules, "bless", None)  # makes `import bless` fail
    mock = MockPeripheral(BridgeModel(LoopbackTarget(), AsyncioClock()))
    with pytest.raises(RuntimeError, match="bless"):
        asyncio.run(mock.start())


def test_peripheral_glue_against_a_fake_bless_server():
    """The read/write/notify glue, exercised with a stand-in for BlessServer."""
    calls = []

    class Char:
        def __init__(self, uuid):
            self.uuid = uuid
            self.value = bytearray()

    class Server:
        def __init__(self):
            self.chars = {}
            self.app = type("App", (), {"subscribed_characteristics": []})()

        def get_characteristic(self, uuid):
            return self.chars.get(P.normalize_uuid(uuid))

        def update_value(self, svc, uuid):
            calls.append(("notify", uuid, bytes(self.get_characteristic(uuid).value)))
            return True

    model = BridgeModel(FakeMicroPythonTarget(), AsyncioClock(asyncio.new_event_loop()))
    model.connect(mtu=517)
    mock = MockPeripheral(model)
    mock.server = Server()
    for svc, chars in gatt_layout():
        for uuid, _ in chars:
            mock.server.chars[uuid] = Char(uuid)
            mock._service_of[uuid] = svc
    model.on_notify = mock._notify

    assert P.Info.decode(mock._on_read(Char(P.INFO_UUID))).max_payload == 512
    mock.server.app.subscribed_characteristics = [P.RXD_UUID, P.CREDITS_UUID]
    mock._sync_subscriptions()
    assert model.credits_subscribed and calls[-1] == ("notify", P.CREDITS_UUID, (16384).to_bytes(2, "little"))
    mock._on_write(Char(P.CREDITS_UUID), bytearray((1000).to_bytes(2, "little")))
    mock._on_write(Char(P.TXD_UUID), bytearray(b"\x03"))
    model.clock.loop.call_later(0.01, model.clock.loop.stop)
    model.clock.loop.run_forever()  # lets the 5 ms coalescing timer fire on the real loop
    assert calls[-1][1] == P.RXD_UUID and b"KeyboardInterrupt" in calls[-1][2]
    with pytest.raises(P.AttError):
        mock._on_write(Char(P.LINE_CODING_UUID), bytearray(b"\x00" * 6))
    mock.server.app.subscribed_characteristics = [P.RXD_UUID]
    mock._sync_subscriptions()
    assert not model.credits_subscribed
    model.clock.loop.close()
