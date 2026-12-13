"""A real GATT peripheral (Linux BlueZ, via ``bless``) that publishes a ``BridgeModel``.

Lets the browser polyfill (``@spotpear/web-serial-ble``) and phone terminal apps be tested
without a bridge board.  ``bless`` is imported lazily: this module imports without it and raises
a clear error from ``MockPeripheral.start()`` when it is missing.

    python -m spotpear_ble_serial mock --target micropython
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any, Optional

from . import profile as P
from .bridge_model import AsyncioClock, BridgeModel, FakeMicroPythonTarget, LoopbackTarget, Target
from .profile import AttError

log = logging.getLogger("spotpear_ble_serial.mock")

__all__ = ["MockPeripheral", "DEFAULT_MOCK_NAME", "make_target", "run_mock", "gatt_layout"]

DEFAULT_MOCK_NAME = P.PROFILE["uuid"]["bridge_name_format"].format(addr4="MOCK")

_PROP_NAMES = {
    "read": "read", "write": "write", "write-without-response": "write_without_response",
    "notify": "notify", "indicate": "indicate",
}


def gatt_layout() -> list[tuple[str, list[tuple[str, list[str]]]]]:
    """(service uuid, [(characteristic uuid, properties)]) for the v1 service then NUS, from the
    profile.  The v1 service comes first because bless only advertises the first service UUID."""
    v1 = [(P.CHAR_UUID[name], list(ch["properties"])) for name, ch in P.PROFILE["characteristics"].items()]
    nus = [(P.NUS_RX_UUID, ["write-without-response", "write"]), (P.NUS_TX_UUID, ["notify"])]
    return [(P.SERVICE_UUID, v1), (P.NUS_SERVICE_UUID, nus)]


def make_target(kind: str = "loopback") -> Target:
    kind = kind.lower()
    if kind == "loopback":
        return LoopbackTarget()
    if kind in ("micropython", "mpy"):
        return FakeMicroPythonTarget()
    raise ValueError(f"unknown target {kind!r}; use loopback or micropython")


class MockPeripheral:
    def __init__(self, model: Optional[BridgeModel] = None, name: str = DEFAULT_MOCK_NAME,
                 adapter: Optional[str] = None, target: Optional[Target] = None, mtu: int = P.PREFERRED_MTU):
        if model is None:
            model = BridgeModel(target if target is not None else LoopbackTarget(), AsyncioClock())
        self.model = model
        self.name = name
        self.adapter = adapter
        self.mtu = mtu
        self.server: Any = None
        self._bless: Any = None
        self._service_of: dict[str, str] = {}
        self._subscribed: set[str] = set()
        self._poll_task: Optional[asyncio.Task[None]] = None

    # ---------------------------------------------------------------- bless glue -------------
    def _import_bless(self) -> Any:
        try:
            import bless  # type: ignore
        except ImportError as e:  # pragma: no cover - depends on the environment
            raise RuntimeError(
                "the mock peripheral needs the optional 'bless' package: pip install 'spotpear-ble-serial[mock]' "
                "(Linux BlueZ only; the tests do not need it)"
            ) from e
        return bless

    async def start(self) -> None:
        bless = self._import_bless()
        loop = asyncio.get_running_loop()
        if isinstance(self.model.clock, AsyncioClock):
            self.model.clock._loop = loop
        kwargs: dict[str, Any] = {}
        if self.adapter:
            kwargs["adapter"] = self.adapter
        self.server = bless.BlessServer(name=self.name, loop=loop, **kwargs)
        self.server.read_request_func = self._on_read
        self.server.write_request_func = self._on_write

        Props = bless.GATTCharacteristicProperties
        Perms = bless.GATTAttributePermissions
        for svc_uuid, chars in gatt_layout():
            await self.server.add_new_service(svc_uuid)
            for char_uuid, props in chars:
                flags = Props(0)
                perms = Perms(0)
                for pr in props:
                    flags |= getattr(Props, _PROP_NAMES[pr])
                    if pr == "read":
                        perms |= Perms.readable
                    if pr in ("write", "write-without-response"):
                        perms |= Perms.writeable
                if "notify" in props and "read" not in props:
                    perms |= Perms.readable  # BlueZ wants a readable CCCD-bearing attribute
                initial = self._initial_value(char_uuid)
                await self.server.add_new_characteristic(svc_uuid, char_uuid, flags, initial, perms)
                self._service_of[P.normalize_uuid(char_uuid)] = svc_uuid

        # bless's StartNotify/StopNotify hooks do not say which characteristic changed; diff the
        # application's subscription list after each call instead.
        app = getattr(self.server, "app", None)
        if app is not None:
            app.StartNotify = lambda _x: loop.call_soon(self._sync_subscriptions)
            app.StopNotify = lambda _x: loop.call_soon(self._sync_subscriptions)
        self.model.on_notify = self._notify
        self.model.connect(mtu=self.mtu)
        await self.server.start()
        self._poll_task = loop.create_task(self._poll_connection())
        log.info("mock peripheral %s advertising %s", self.name, P.SERVICE_UUID)

    async def stop(self) -> None:
        if self._poll_task is not None:
            self._poll_task.cancel()
            self._poll_task = None
        if self.server is not None:
            await self.server.stop()
        self.model.on_notify = None

    def _initial_value(self, uuid: str) -> Optional[bytearray]:
        try:
            return bytearray(self.model.handle_read(uuid))
        except AttError:
            return bytearray(b"")

    def _on_read(self, characteristic: Any, **_kw: Any) -> bytearray:
        uuid = P.normalize_uuid(characteristic.uuid)
        try:
            value = bytearray(self.model.handle_read(uuid))
        except AttError as e:
            log.warning("read %s: %s", P.UUID_NAME.get(uuid, uuid), e)
            raise
        characteristic.value = value
        return value

    def _on_write(self, characteristic: Any, value: Any, **_kw: Any) -> None:
        uuid = P.normalize_uuid(characteristic.uuid)
        try:
            self.model.handle_write(uuid, bytes(value))
        except AttError as e:
            # bless cannot return an ATT status; the error is logged and surfaces as a D-Bus failure.
            log.warning("write %s %s: %s", P.UUID_NAME.get(uuid, uuid), bytes(value).hex(), e)
            raise
        if uuid in (P.CTRL_LINES_UUID, P.LINE_CODING_UUID):
            characteristic.value = bytearray(self.model.handle_read(uuid))

    def _notify(self, uuid: str, data: bytes) -> None:
        svc = self._service_of.get(uuid)
        if svc is None or self.server is None:
            return
        char = self.server.get_characteristic(uuid)
        if char is None:
            return
        char.value = bytearray(data)
        self.server.update_value(svc, uuid)

    def _sync_subscriptions(self) -> None:
        app = getattr(self.server, "app", None)
        if app is None:
            return
        current = {P.normalize_uuid(u) for u in getattr(app, "subscribed_characteristics", [])}
        for u in current - self._subscribed:
            self.model.subscribe(u, True)
        for u in self._subscribed - current:
            self.model.subscribe(u, False)
        self._subscribed = current

    async def _poll_connection(self) -> None:
        """BlueZ gives no disconnect callback through bless; poll and apply §2 on link loss."""
        was = False
        try:
            while True:
                await asyncio.sleep(0.5)
                try:
                    now = bool(await self.server.is_connected())
                except Exception:  # noqa: BLE001
                    continue
                if now and not was:
                    log.info("central connected")
                    self.model.connect(mtu=self.mtu)
                    self._subscribed.clear()
                elif was and not now:
                    log.info("central disconnected")
                    self.model.disconnect()
                    self._subscribed.clear()
                    self.model.connect(mtu=self.mtu)  # ready for the next central
                was = now
        except asyncio.CancelledError:
            pass


async def run_mock(target: str = "loopback", name: str = DEFAULT_MOCK_NAME, adapter: Optional[str] = None) -> None:
    model = BridgeModel(make_target(target), AsyncioClock())
    mock = MockPeripheral(model, name=name, adapter=adapter)
    await mock.start()
    print(f"mock bridge '{name}' advertising {P.SERVICE_UUID} (target={target}); Ctrl-C to stop")
    try:
        while True:
            await asyncio.sleep(1)
    finally:
        await mock.stop()
