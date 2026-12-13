"""``BleSerialCentral``: the reference host side of the SpotPear BLE Serial profile, on bleak.

The bleak client is injected (``client_factory``) so the whole class runs against
``fake_client.FakeBleakClient`` in-process; ``sleep`` is injectable for the same reason (reset
sequences wait on it).
"""
from __future__ import annotations

import asyncio
import inspect
import logging
import os
import time
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Awaitable, Callable, Optional, Union

from . import profile as P
from .profile import (
    AttError, CtrlLines, Feature, Info, LineCoding, LineStatus, Status,
    DiscardRxd, HostAction, SendTxd, SetLines, Wait, Step,
)

log = logging.getLogger("spotpear_ble_serial.central")

__all__ = ["BleSerialCentral", "ScanResult", "LoopbackResult", "SerialError", "CreditTimeout"]


class SerialError(Exception):
    pass


class CreditTimeout(SerialError, TimeoutError):
    pass


@dataclass
class ScanResult:
    address: str
    name: Optional[str]
    rssi: Optional[int]
    v1: bool
    nus: bool
    device: Any = None

    @property
    def transport(self) -> str:
        return "v1" if self.v1 else ("nus" if self.nus else "none")

    def __str__(self) -> str:
        return f"{self.address}  {self.name or '?':24s} rssi={self.rssi} {self.transport}"


@dataclass
class LoopbackResult:
    bytes_sent: int
    bytes_received: int
    lost: int
    mismatches: int
    seconds: float
    tx_status: int = 0
    rx_overflow: bool = False
    tx_overflow: bool = False

    @property
    def bytes_per_second(self) -> float:
        return self.bytes_sent / self.seconds if self.seconds > 0 else float("inf")

    @property
    def ok(self) -> bool:
        return self.lost == 0 and self.mismatches == 0

    def __str__(self) -> str:
        return (f"{self.bytes_sent} B sent, {self.bytes_received} B received, lost={self.lost} "
                f"mismatch={self.mismatches} in {self.seconds:.2f} s = {self.bytes_per_second / 1024:.1f} KiB/s"
                + (" RX_OVERFLOW" if self.rx_overflow else "") + (" TX_OVERFLOW" if self.tx_overflow else ""))


def _default_client_factory(address_or_device: Any, **kw: Any) -> Any:
    from bleak import BleakClient
    return BleakClient(address_or_device, **kw)


async def _default_discover(timeout: float) -> Any:
    from bleak import BleakScanner
    return await BleakScanner.discover(timeout=timeout, return_adv=True)


class BleSerialCentral:
    """A serial port over the v1 service (or NUS when the v1 service is absent).

    Typical use::

        c = BleSerialCentral()
        devs = await c.scan(5)
        await c.connect(devs[0].address)
        await c.open(baud=115200)
        await c.write(b"\\x03")
        print(await c.read(timeout=1))
        await c.close()
    """

    def __init__(
        self,
        client_factory: Callable[..., Any] = _default_client_factory,
        *,
        discover: Callable[[float], Awaitable[Any]] = _default_discover,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
        rx_window: int = P.RX_RING_BYTES,
        credit_timeout: float = 10.0,
    ):
        self._client_factory = client_factory
        self._discover = discover
        self._sleep = sleep
        self.rx_window = int(rx_window)
        self.credit_timeout = credit_timeout

        self.client: Any = None
        self.transport: Optional[str] = None      # "v1" | "nus"
        self.info: Optional[Info] = None
        self.max_payload = P.MIN_PAYLOAD
        self.line_coding: Optional[LineCoding] = None
        self.ctrl_lines = 0
        self.status = 0
        self.line_status = 0
        self.status_log: list[int] = []
        self.line_status_log: list[int] = []
        self.credits_enabled = False
        self.host_credits = 0
        self.credit_grants: list[int] = []
        self.is_open = False

        self._rx = bytearray()
        self._rx_event: Optional[asyncio.Event] = None
        self._credit_event: Optional[asyncio.Event] = None
        self._consumed_since_grant = 0
        self._closed_event: Optional[asyncio.Event] = None
        self._write_lock: Optional[asyncio.Lock] = None
        self.bytes_written = 0
        self.bytes_received = 0

    # ---------------------------------------------------------------- discovery ------------
    async def scan(self, timeout: float = 5.0, *, all_devices: bool = False) -> list[ScanResult]:
        """Devices advertising the v1 service UUID or a ``SpotPear`` name (NUS flagged too)."""
        found = await self._discover(timeout)
        results: list[ScanResult] = []
        items = found.values() if isinstance(found, dict) else found
        for item in items:
            dev, adv = item if isinstance(item, tuple) else (item, None)
            uuids = {P.normalize_uuid(u) for u in (getattr(adv, "service_uuids", None) or [])}
            name = (getattr(adv, "local_name", None) or getattr(dev, "name", None))
            v1 = P.SERVICE_UUID in uuids
            nus = P.NUS_SERVICE_UUID in uuids
            named = bool(name) and str(name).startswith(P.NAME_PREFIX)
            if not (v1 or named or all_devices):
                continue
            results.append(ScanResult(
                address=getattr(dev, "address", str(dev)), name=name,
                rssi=getattr(adv, "rssi", None), v1=v1 or named and not nus, nus=nus, device=dev))
        results.sort(key=lambda r: (not r.v1, -(r.rssi or -999)))
        return results

    # ---------------------------------------------------------------- connection -----------
    async def connect(self, address_or_device: Any, timeout: float = 20.0) -> str:
        """Connect and pick the transport: ``"v1"`` or ``"nus"`` (raises when neither exists)."""
        self._rx_event = asyncio.Event()
        self._credit_event = asyncio.Event()
        self._closed_event = asyncio.Event()
        self._write_lock = asyncio.Lock()
        self.client = self._client_factory(address_or_device, disconnected_callback=self._on_disconnect, timeout=timeout)
        await self.client.connect()
        services = self.client.services
        if services.get_service(P.SERVICE_UUID) is not None:
            self.transport = "v1"
        elif services.get_service(P.NUS_SERVICE_UUID) is not None:
            self.transport = "nus"
        else:
            await self.client.disconnect()
            raise SerialError("neither the SpotPear v1 service nor NUS found on the device")
        return self.transport

    def _on_disconnect(self, _client: Any = None) -> None:
        self.is_open = False
        if self._closed_event is not None:
            self._closed_event.set()
        if self._rx_event is not None:
            self._rx_event.set()
        if self._credit_event is not None:
            self._credit_event.set()

    @property
    def connected(self) -> bool:
        return bool(self.client is not None and self.client.is_connected)

    async def close(self) -> None:
        if self.client is None:
            return
        try:
            if self.client.is_connected:
                if self.transport == "v1" and self.is_open:
                    for u in (P.RXD_UUID, P.STATUS_UUID, P.LINE_STATUS_UUID, P.CREDITS_UUID):
                        try:
                            await self.client.stop_notify(u)
                        except Exception:  # noqa: BLE001 - best effort on the way out
                            pass
                await self.client.disconnect()
        finally:
            self.is_open = False
            self._on_disconnect()

    async def __aenter__(self) -> "BleSerialCentral":
        return self

    async def __aexit__(self, *exc: Any) -> None:
        await self.close()

    # ---------------------------------------------------------------- open -----------------
    async def open(self, baud: int = 115200, data_bits: int = 8, parity: str = "none",
                   stop_bits: Union[int, float] = 1, flow: str = "none",
                   rx_window: Optional[int] = None) -> Info:
        """Subscribe, read INFO (after the subscriptions so max_payload is final), apply the line
        coding, clear CTRL_LINES (no DTR on open) and grant the receive window."""
        if self.client is None or not self.client.is_connected:
            raise SerialError("not connected")
        if rx_window is not None:
            self.rx_window = int(rx_window)
        self._rx.clear()
        self._consumed_since_grant = 0
        if self.transport == "v1":
            await self.client.start_notify(P.RXD_UUID, self._notify)
            await self.client.start_notify(P.STATUS_UUID, self._notify)
            await self.client.start_notify(P.LINE_STATUS_UUID, self._notify)
            self.host_credits = 0
            self.credit_grants.clear()
            await self.client.start_notify(P.CREDITS_UUID, self._notify)
            self.info = Info.decode(await self.client.read_gatt_char(P.INFO_UUID))
            self.max_payload = self.info.max_payload
            self.credits_enabled = self.info.has("CREDITS")
            if self.info.has("LINE_CODING"):
                await self.set_line_coding(baud=baud, data_bits=data_bits, parity=parity, stop_bits=stop_bits, flow=flow)
            else:
                self.line_coding = LineCoding.decode(await self.client.read_gatt_char(P.LINE_CODING_UUID))
            self.ctrl_lines = 0
            await self.client.write_gatt_char(P.CTRL_LINES_UUID, bytes([0]), response=True)
            if self.credits_enabled:
                await self._grant_rx(self.rx_window)
        else:
            await self.client.start_notify(P.NUS_TX_UUID, self._notify)
            mtu = getattr(self.client, "mtu_size", P.MIN_MTU) or P.MIN_MTU
            self.max_payload = P.max_payload_for_mtu(mtu)
            self.info = Info(protocol_version=0, mode=0, max_payload=self.max_payload, features=0,
                             rx_buffer=0, tx_buffer=0)
            self.credits_enabled = False
            self.line_coding = None
        self.is_open = True
        return self.info

    async def read_info(self) -> Info:
        if self.transport != "v1":
            assert self.info is not None
            return self.info
        self.info = Info.decode(await self.client.read_gatt_char(P.INFO_UUID))
        self.max_payload = self.info.max_payload
        return self.info

    async def set_line_coding(self, baud: int = 115200, data_bits: int = 8, parity: str = "none",
                              stop_bits: Union[int, float] = 1, flow: str = "none") -> None:
        lc = LineCoding.from_params(baud=baud, data_bits=data_bits, parity=parity, stop_bits=stop_bits, flow=flow)
        if self.transport != "v1":
            log.info("NUS transport: line coding %s not applied", lc)
            self.line_coding = lc
            return
        # 7-byte form unless the bridge has hardware flow control or we ask for it.
        include_flow = (flow != "none") or bool(self.info and self.info.has("HW_FLOW"))
        await self.client.write_gatt_char(P.LINE_CODING_UUID, lc.encode(include_flow=include_flow), response=True)
        self.line_coding = lc

    # ---------------------------------------------------------------- notifications --------
    def _notify(self, sender: Any, data: bytearray) -> None:
        uuid = P.normalize_uuid(getattr(sender, "uuid", sender))
        if uuid in (P.RXD_UUID, P.NUS_TX_UUID):
            self._rx += data
            self.bytes_received += len(data)
            if self._rx_event is not None:
                self._rx_event.set()
        elif uuid == P.CREDITS_UUID:
            n = int.from_bytes(bytes(data[:2]), "little")
            self.host_credits += n
            self.credit_grants.append(n)
            if self._credit_event is not None:
                self._credit_event.set()
        elif uuid == P.STATUS_UUID:
            self.status = data[0]
            self.status_log.append(data[0])
        elif uuid == P.LINE_STATUS_UUID:
            self.line_status = data[0]
            self.line_status_log.append(data[0])

    # ---------------------------------------------------------------- data ------------------
    async def write(self, data: bytes, timeout: Optional[float] = None) -> int:
        """Write, fragmenting at max_payload and honouring credits.  Returns bytes written."""
        if not self.is_open:
            raise SerialError("port not open")
        buf = bytes(data)
        if not buf:
            return 0
        uuid = P.TXD_UUID if self.transport == "v1" else P.NUS_RX_UUID
        timeout = self.credit_timeout if timeout is None else timeout
        assert self._write_lock is not None
        async with self._write_lock:
            off = 0
            while off < len(buf):
                if self._closed_event is not None and self._closed_event.is_set():
                    raise SerialError("disconnected")
                n = min(self.max_payload, len(buf) - off)
                if self.credits_enabled:
                    await self._wait_credits(timeout)
                    n = min(n, self.host_credits)
                chunk = buf[off:off + n]
                try:
                    await self.client.write_gatt_char(uuid, chunk, response=False)
                except AttError as e:
                    if e.code == P.ATT_ERR_INVALID_ATTR_VALUE_LEN and self.max_payload > P.MIN_PAYLOAD:
                        await self._shrink_payload()
                        continue
                    raise
                except Exception as e:  # bleak backends report the length error as BleakError text
                    if "length" in str(e).lower() and self.max_payload > P.MIN_PAYLOAD:
                        await self._shrink_payload()
                        continue
                    raise
                if self.credits_enabled:
                    self.host_credits -= n
                off += n
                self.bytes_written += n
            return off

    async def _shrink_payload(self) -> None:
        """§4: a host whose write is rejected for length halves its chunk and re-reads INFO."""
        halved = max(P.MIN_PAYLOAD, self.max_payload // 2)
        info = await self.read_info()
        self.max_payload = min(halved, info.max_payload) if self.transport == "v1" else halved
        log.warning("TXD write rejected for length; max_payload now %d", self.max_payload)

    async def _wait_credits(self, timeout: Optional[float]) -> None:
        assert self._credit_event is not None
        while self.host_credits <= 0:
            if self._closed_event is not None and self._closed_event.is_set():
                raise SerialError("disconnected")
            self._credit_event.clear()
            try:
                await asyncio.wait_for(self._credit_event.wait(), timeout)
            except asyncio.TimeoutError:
                raise CreditTimeout(f"no TXD credits within {timeout} s") from None

    @property
    def in_waiting(self) -> int:
        return len(self._rx)

    async def read(self, n: int = -1, timeout: Optional[float] = None) -> bytes:
        """Up to ``n`` bytes (all that are queued when ``n < 0``); waits up to ``timeout`` for the
        first byte and returns ``b""`` on timeout."""
        assert self._rx_event is not None
        if not self._rx:
            self._rx_event.clear()
            try:
                await asyncio.wait_for(self._rx_event.wait(), timeout)
            except asyncio.TimeoutError:
                return b""
        if n < 0 or n >= len(self._rx):
            out = bytes(self._rx)
            self._rx.clear()
        else:
            out = bytes(self._rx[:n])
            del self._rx[:n]
        await self._consumed(len(out))
        return out

    async def read_exactly(self, n: int, timeout: Optional[float] = None) -> bytes:
        """Exactly ``n`` bytes; ``timeout`` bounds each wait for more data."""
        out = bytearray()
        while len(out) < n:
            chunk = await self.read(n - len(out), timeout)
            if not chunk:
                raise asyncio.TimeoutError(f"got {len(out)} of {n} bytes")
            out += chunk
        return bytes(out)

    async def read_until(self, sep: bytes, timeout: Optional[float] = None, max_bytes: int = 1 << 20) -> bytes:
        out = bytearray()
        while sep not in out and len(out) < max_bytes:
            chunk = await self.read(-1, timeout)
            if not chunk:
                break
            out += chunk
        return bytes(out)

    async def discard_input(self, settle: float = 0.0) -> int:
        """Drop queued RXD bytes (optionally after waiting ``settle`` seconds for stragglers)."""
        if settle:
            await self._sleep(settle)
        n = len(self._rx)
        self._rx.clear()
        await self._consumed(n)
        return n

    def __aiter__(self) -> AsyncIterator[bytes]:
        return self._iter()

    async def _iter(self) -> AsyncIterator[bytes]:
        while self.is_open:
            chunk = await self.read(-1, timeout=0.5)
            if chunk:
                yield chunk

    async def _consumed(self, n: int) -> None:
        """§5: replenish the bridge -> host credits once a quarter of the window was consumed."""
        if not self.credits_enabled or n <= 0 or not self.is_open:
            return
        self._consumed_since_grant += n
        if self._consumed_since_grant >= self.rx_window * P.CREDIT_REPLENISH_FRACTION:
            grant = self._consumed_since_grant
            self._consumed_since_grant = 0
            await self._grant_rx(grant)

    async def _grant_rx(self, n: int) -> None:
        while n > 0:
            g = min(n, 0xFFFF)
            await self.client.write_gatt_char(P.CREDITS_UUID, g.to_bytes(2, "little"), response=False)
            n -= g

    async def reset_rx_credits(self) -> None:
        """Write CREDITS=0 (host recreated its streams), then grant the window again."""
        if self.transport == "v1" and self.credits_enabled:
            await self.client.write_gatt_char(P.CREDITS_UUID, b"\x00\x00", response=False)
            self._consumed_since_grant = 0
            await self._grant_rx(self.rx_window)

    # ---------------------------------------------------------------- signals ---------------
    async def set_signals(self, dtr: Optional[bool] = None, rts: Optional[bool] = None,
                          brk: Optional[bool] = None, power: Optional[bool] = None) -> int:
        """Write CTRL_LINES (with response).  A no-op that resolves on the NUS transport."""
        v = self.ctrl_lines
        for flag, val in ((CtrlLines.DTR, dtr), (CtrlLines.RTS, rts), (CtrlLines.BREAK, brk), (CtrlLines.POWER, power)):
            if val is None:
                continue
            v = (v | int(flag)) if val else (v & ~int(flag))
        self.ctrl_lines = v
        if self.transport == "v1":
            await self.client.write_gatt_char(P.CTRL_LINES_UUID, bytes([v]), response=True)
        return v

    async def get_signals(self) -> dict[str, bool]:
        """LINE_STATUS as a dict (all False on NUS) plus the cached output lines."""
        out = {name.lower(): False for name in LineStatus.__members__}
        if self.transport == "v1":
            raw = await self.client.read_gatt_char(P.LINE_STATUS_UUID)
            self.line_status = raw[0]
            for name, flag in LineStatus.__members__.items():
                out[name.lower()] = bool(raw[0] & int(flag))
        for name, flag in CtrlLines.__members__.items():
            out[name.lower()] = bool(self.ctrl_lines & int(flag))
        return out

    async def read_status(self) -> Status:  # type: ignore[valid-type]
        """Read STATUS (clears the sticky bits on the bridge)."""
        if self.transport != "v1":
            return Status(0)
        raw = await self.client.read_gatt_char(P.STATUS_UUID)
        self.status = raw[0]
        return Status(raw[0])

    async def read_ctrl_lines(self) -> CtrlLines:  # type: ignore[valid-type]
        if self.transport != "v1":
            return CtrlLines(0)
        raw = await self.client.read_gatt_char(P.CTRL_LINES_UUID)
        return CtrlLines(raw[0])

    # ---------------------------------------------------------------- reset sequences ------
    async def run_sequence(self, name: str, *, check_features: bool = True) -> list[Step]:
        """Execute a reset sequence from ``profile.json`` step by step (§8)."""
        steps = P.reset_steps(name)
        if check_features and self.transport == "v1" and self.info is not None:
            missing = [f for f in P.reset_requirements(name) if not self.info.has(f)]
            if missing:
                log.warning("sequence %s: bridge lacks %s; CTRL_LINES writes will be ignored by it", name, missing)
        for step in steps:
            if isinstance(step, SetLines):
                await self.set_signals(dtr=step.dtr, rts=step.rts)
            elif isinstance(step, Wait):
                await self._sleep(step.ms / 1000.0)
            elif isinstance(step, SendTxd):
                await self.write(step.data)
            elif isinstance(step, DiscardRxd):
                await self.discard_input()
            elif isinstance(step, HostAction):
                log.info("sequence %s: host action: %s", name, step.text)
        return steps

    async def reset_classic(self) -> None:
        """EN low 100 ms, then BOOT low while EN releases: the ROM bootloader (esptool default_reset)."""
        await self.run_sequence("classic")

    async def hard_reset(self) -> None:
        """RTS pulse: EN low 100 ms with BOOT released, i.e. a normal reboot."""
        await self.run_sequence("hard_reset")

    async def enter_bootloader_cmd(self) -> None:
        """Ctrl-C, raw REPL, ``machine.bootloader()`` over TXD (§8 bootloader_cmd)."""
        await self.run_sequence("bootloader_cmd")
        if self.line_coding is None or self.line_coding.baud != 115200:
            try:
                await self.set_line_coding(baud=115200)
            except Exception:  # noqa: BLE001
                log.warning("could not switch to 115200 after bootloader_cmd")

    # ---------------------------------------------------------------- loopback -------------
    async def loopback_test(self, nbytes: int = 1 << 20, chunk: Optional[int] = None,
                            timeout: float = 30.0, pattern: Optional[bytes] = None) -> LoopbackResult:
        """Send ``nbytes`` and expect them echoed back; reports loss, mismatches and throughput."""
        if pattern is None:
            pattern = bytes((i * 7 + (i >> 8)) & 0xFF for i in range(min(nbytes, 65536)))
            pattern = (pattern * (nbytes // len(pattern) + 1))[:nbytes]
        chunk = chunk or (self.max_payload * 16)
        await self.discard_input()
        if self.transport == "v1":
            try:
                await self.read_status()  # clear stale sticky bits
            except Exception:  # noqa: BLE001
                pass
        received = bytearray()
        t0 = time.monotonic()

        async def writer() -> None:
            for off in range(0, nbytes, chunk):
                await self.write(pattern[off:off + chunk], timeout=timeout)

        wtask = asyncio.ensure_future(writer())
        try:
            deadline = time.monotonic() + timeout
            while len(received) < nbytes:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                data = await self.read(nbytes - len(received), timeout=min(remaining, 2.0))
                if not data:
                    if wtask.done():
                        # writer finished and the echo stopped: give the tail one more grace period
                        data = await self.read(nbytes - len(received), timeout=1.0)
                        if not data:
                            break
                    else:
                        continue
                received += data
        finally:
            if not wtask.done():
                wtask.cancel()
            try:
                await wtask
            except (asyncio.CancelledError, Exception):  # noqa: BLE001
                pass
        seconds = time.monotonic() - t0
        n = min(len(received), nbytes)
        mismatches = sum(1 for i in range(n) if received[i] != pattern[i])
        status = 0
        if self.transport == "v1":
            try:
                status = int(await self.read_status())
            except Exception:  # noqa: BLE001
                pass
        return LoopbackResult(
            bytes_sent=nbytes, bytes_received=len(received), lost=max(0, nbytes - len(received)),
            mismatches=mismatches, seconds=seconds, tx_status=status,
            rx_overflow=bool(status & int(Status.RX_OVERFLOW)), tx_overflow=bool(status & int(Status.TX_OVERFLOW)),
        )
