"""``FakeBleakClient``: the bleak client surface wired to a ``BridgeModel`` in-process.

It mirrors what ``BleSerialCentral`` uses of bleak 3 (``connect``/``disconnect``/``is_connected``/
``mtu_size``/``services``/``read_gatt_char``/``write_gatt_char``/``start_notify``/``stop_notify``,
notification callbacks ``cb(characteristic, bytearray)``).  While connected it pumps the model's
``VirtualClock`` whenever the event loop is idle, so 5 ms coalescing timers and 100 ms reset waits
resolve in microseconds of wall time but in the right order.
"""
from __future__ import annotations

import asyncio
import inspect
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from . import profile as P
from .bridge_model import BridgeModel, LoopbackTarget, Target, VirtualClock
from .central import BleSerialCentral
from .profile import AttError

__all__ = ["FakeBleakClient", "FakeCharacteristic", "FakeService", "FakeServiceCollection", "fake_central", "FakeSetup"]


@dataclass
class FakeCharacteristic:
    uuid: str
    properties: list[str]
    service_uuid: str
    handle: int = 0

    @property
    def description(self) -> str:
        return P.UUID_NAME.get(self.uuid, self.uuid)

    @property
    def max_write_without_response_size(self) -> int:
        return self._mtu() - 3

    _mtu: Callable[[], int] = lambda: P.MIN_MTU  # replaced by the client


@dataclass
class FakeService:
    uuid: str
    characteristics: list[FakeCharacteristic] = field(default_factory=list)

    def get_characteristic(self, uuid: str) -> Optional[FakeCharacteristic]:
        u = P.normalize_uuid(uuid)
        return next((c for c in self.characteristics if c.uuid == u), None)


class FakeServiceCollection:
    def __init__(self, services: list[FakeService]):
        self._services = {s.uuid: s for s in services}

    @property
    def services(self) -> dict[str, FakeService]:
        return self._services

    @property
    def characteristics(self) -> dict[str, FakeCharacteristic]:
        return {c.uuid: c for s in self._services.values() for c in s.characteristics}

    def get_service(self, uuid: str) -> Optional[FakeService]:
        return self._services.get(P.normalize_uuid(uuid))

    def get_characteristic(self, uuid: str) -> Optional[FakeCharacteristic]:
        for s in self._services.values():
            c = s.get_characteristic(uuid)
            if c is not None:
                return c
        return None

    def __iter__(self):
        return iter(self._services.values())


def _profile_services(v1: bool = True, nus: bool = True) -> list[FakeService]:
    out: list[FakeService] = []
    if v1:
        chars = [FakeCharacteristic(P.CHAR_UUID[name], list(ch["properties"]), P.SERVICE_UUID, 0x10 + i * 2)
                 for i, (name, ch) in enumerate(P.PROFILE["characteristics"].items())]
        out.append(FakeService(P.SERVICE_UUID, chars))
    if nus:
        out.append(FakeService(P.NUS_SERVICE_UUID, [
            FakeCharacteristic(P.NUS_RX_UUID, ["write-without-response", "write"], P.NUS_SERVICE_UUID, 0x40),
            FakeCharacteristic(P.NUS_TX_UUID, ["notify"], P.NUS_SERVICE_UUID, 0x42),
        ]))
    return out


class FakeBleakClient:
    def __init__(self, model: BridgeModel, address: str = "AA:BB:CC:DD:EE:FF", *, mtu: int = 247,
                 clock: Optional[VirtualClock] = None, v1: bool = True, nus: bool = True,
                 disconnected_callback: Optional[Callable[[Any], None]] = None,
                 record_ops: bool = True, yield_on_write: bool = True, **_ignored: Any):
        self.model = model
        self.address = address
        self._mtu = mtu
        self.clock: VirtualClock = clock if clock is not None else model.clock  # type: ignore[assignment]
        if not isinstance(self.clock, VirtualClock):
            raise TypeError("FakeBleakClient needs a VirtualClock on the model or passed explicitly")
        self._services = FakeServiceCollection(_profile_services(v1, nus))
        for c in self._services.characteristics.values():
            c._mtu = lambda: self._mtu
        self._disconnected_callback = disconnected_callback
        self._connected = False
        self._callbacks: dict[str, Callable[..., Any]] = {}
        self._pump_task: Optional[asyncio.Task[None]] = None
        self.ops: list[tuple[Any, ...]] = []
        self.record_ops = record_ops
        self.yield_on_write = yield_on_write
        self.sleep = self.clock.sleep  # inject into BleSerialCentral(sleep=client.sleep)

    # ---- bleak surface ---------------------------------------------------------------------
    @property
    def is_connected(self) -> bool:
        return self._connected

    @property
    def mtu_size(self) -> int:
        return self._mtu if self._connected else P.MIN_MTU

    @property
    def services(self) -> FakeServiceCollection:
        return self._services

    async def connect(self, **_kw: Any) -> None:
        if self._connected:
            return
        self._op("connect")
        self.model.connect()
        self.model.on_notify = self._deliver
        self._connected = True
        self.model.set_mtu(self._mtu)  # the MTU exchange happens right after connecting
        self._pump_task = asyncio.get_running_loop().create_task(self._pump())

    async def disconnect(self) -> None:
        if not self._connected:
            return
        self._op("disconnect")
        self._connected = False
        self._callbacks.clear()
        self.model.disconnect()
        self.model.on_notify = None
        if self._pump_task is not None:
            self._pump_task.cancel()
            try:
                await self._pump_task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001
                pass
            self._pump_task = None
        if self._disconnected_callback is not None:
            self._disconnected_callback(self)

    def drop_link(self) -> None:
        """Simulate a supervision timeout: the peripheral sees a disconnect too."""
        self._connected = False
        self._callbacks.clear()
        self.model.disconnect()
        self.model.on_notify = None
        if self._pump_task is not None:
            self._pump_task.cancel()
            self._pump_task = None
        if self._disconnected_callback is not None:
            self._disconnected_callback(self)

    def _char(self, spec: Any, need: Optional[str] = None) -> FakeCharacteristic:
        if not self._connected:
            raise AttError(P.ATT_ERR_ATTR_NOT_FOUND, "not connected")
        uuid = getattr(spec, "uuid", spec)
        c = self._services.get_characteristic(str(uuid))
        if c is None:
            raise AttError(P.ATT_ERR_ATTR_NOT_FOUND, f"characteristic {uuid} not found")
        if need is not None and need not in c.properties:
            code = P.ATT_ERR_READ_NOT_PERMITTED if need == "read" else P.ATT_ERR_WRITE_NOT_PERMITTED
            raise AttError(code, f"{c.description} lacks {need}")
        return c

    async def read_gatt_char(self, spec: Any, **_kw: Any) -> bytearray:
        c = self._char(spec, "read")
        value = bytearray(self.model.handle_read(c.uuid))
        self._op("read", c.uuid, bytes(value))
        return value

    async def write_gatt_char(self, spec: Any, data: Any, response: Optional[bool] = None) -> None:
        c = self._char(spec)
        if response is None:
            response = "write-without-response" not in c.properties
        need = "write" if response else "write-without-response"
        if need not in c.properties:
            raise AttError(P.ATT_ERR_WRITE_NOT_PERMITTED, f"{c.description} lacks {need}")
        data = bytes(data)
        if not response and len(data) > c.max_write_without_response_size:
            raise AttError(P.ATT_ERR_INVALID_ATTR_VALUE_LEN, f"{len(data)} > MTU-3 ({c.max_write_without_response_size})")
        if response and len(data) > P.MAX_PAYLOAD_CAP:
            raise AttError(P.ATT_ERR_INVALID_ATTR_VALUE_LEN, f"{len(data)} > 512")
        self._op("write", c.uuid, data, response)
        if self.yield_on_write:
            await asyncio.sleep(0)  # a radio would take a connection event; let other tasks run
        self.model.handle_write(c.uuid, data, with_response=response)

    async def start_notify(self, spec: Any, callback: Callable[..., Any], **_kw: Any) -> None:
        c = self._char(spec, "notify")
        self._op("start_notify", c.uuid)
        self._callbacks[c.uuid] = callback
        self.model.subscribe(c.uuid, True)

    async def stop_notify(self, spec: Any) -> None:
        c = self._char(spec, "notify")
        self._op("stop_notify", c.uuid)
        self._callbacks.pop(c.uuid, None)
        self.model.subscribe(c.uuid, False)

    # ---- plumbing --------------------------------------------------------------------------
    def _op(self, *op: Any) -> None:
        if self.record_ops:
            self.ops.append(op)

    def _deliver(self, uuid: str, data: bytes) -> None:
        cb = self._callbacks.get(uuid)
        if cb is None:
            return
        c = self._services.get_characteristic(uuid)
        res = cb(c, bytearray(data))
        if inspect.isawaitable(res):
            asyncio.ensure_future(res)

    async def _pump(self) -> None:
        """Advance the virtual clock whenever every task is waiting on it."""
        try:
            while True:
                for _ in range(4):
                    await asyncio.sleep(0)
                if not self.clock.advance_to_next():
                    await asyncio.sleep(0.0005)
        except asyncio.CancelledError:
            raise

    def op_index(self, kind: str, uuid: Optional[str] = None) -> int:
        for i, op in enumerate(self.ops):
            if op[0] == kind and (uuid is None or op[1] == uuid):
                return i
        return -1

    def ops_of(self, kind: str, uuid: Optional[str] = None) -> list[tuple[Any, ...]]:
        return [op for op in self.ops if op[0] == kind and (uuid is None or op[1] == uuid)]


@dataclass
class FakeSetup:
    central: BleSerialCentral
    model: BridgeModel
    target: Any
    clock: VirtualClock
    clients: list[FakeBleakClient] = field(default_factory=list)

    @property
    def client(self) -> FakeBleakClient:
        return self.clients[-1]


def fake_central(target: Optional[Target] = None, *, mtu: int = 247, v1: bool = True, nus: bool = True,
                 model_kwargs: Optional[dict[str, Any]] = None, **central_kwargs: Any) -> FakeSetup:
    """A ``BleSerialCentral`` whose client factory yields ``FakeBleakClient``s on one model."""
    clock = VirtualClock()
    target = target if target is not None else LoopbackTarget()
    model = BridgeModel(target, clock, **(model_kwargs or {}))
    setup_clients: list[FakeBleakClient] = []

    def factory(address: Any, **kw: Any) -> FakeBleakClient:
        addr = getattr(address, "address", address)
        c = FakeBleakClient(model, str(addr), mtu=mtu, clock=clock, v1=v1, nus=nus,
                            disconnected_callback=kw.get("disconnected_callback"))
        setup_clients.append(c)
        return c

    central = BleSerialCentral(client_factory=factory, sleep=clock.sleep, **central_kwargs)
    return FakeSetup(central=central, model=model, target=target, clock=clock, clients=setup_clients)
