"""A pure-Python model of a conformant SpotPear BLE Serial v1 bridge.

The model implements the GATT-facing behaviour of the bridge (rings, credits, coalescing, STATUS,
control lines, line coding, INFO, NUS on the same rings, disconnect semantics) without any radio.
It exposes the surface a GATT server or a fake client adapter needs::

    model.handle_write(uuid, data)      # ATT write; raises AttError with the ATT status code
    model.handle_read(uuid) -> bytes    # ATT read
    model.subscribe(uuid, on)           # CCCD change
    model.on_notify = fn(uuid, data)    # outgoing notifications

Time is injected through a clock object (``now()`` in seconds and ``call_later(delay, cb)``
returning a handle with ``cancel()``).  ``VirtualClock`` is the deterministic one used by the
tests; ``AsyncioClock`` wraps the running event loop for the bless mock peripheral.

The UART side of the bridge is a pluggable *target*: ``LoopbackTarget`` echoes, and
``FakeMicroPythonTarget`` behaves like a MicroPython board with the SpotPear ident hook and the
``machine.bootloader()`` board hook.
"""
from __future__ import annotations

import asyncio
import heapq
import itertools
from dataclasses import dataclass, field, replace
from typing import Any, Callable, Optional, Protocol, runtime_checkable

from . import profile as P
from .profile import (
    ATT_ERR_ATTR_NOT_FOUND,
    ATT_ERR_INVALID_ATTR_VALUE_LEN,
    ATT_ERR_READ_NOT_PERMITTED,
    ATT_ERR_WRITE_NOT_PERMITTED,
    AttError,
    CtrlLines,
    Feature,
    Info,
    LineCoding,
    LineStatus,
    Status,
)

__all__ = [
    "Clock", "VirtualClock", "AsyncioClock", "Pins", "PinTransition", "Target", "LoopbackTarget",
    "FakeMicroPythonTarget", "BridgeModel", "DEFAULT_BRIDGE_FEATURES", "DEFAULT_DIRECT_FEATURES",
]

NotifyFn = Callable[[str, bytes], Any]


# ---------------------------------------------------------------- clocks --------------------


@runtime_checkable
class Clock(Protocol):
    def now(self) -> float: ...
    def call_later(self, delay: float, callback: Callable[[], Any]) -> Any: ...


class _TimerHandle:
    __slots__ = ("when", "seq", "callback", "cancelled")

    def __init__(self, when: float, seq: int, callback: Callable[[], Any]):
        self.when = when
        self.seq = seq
        self.callback = callback
        self.cancelled = False

    def cancel(self) -> None:
        self.cancelled = True

    def __lt__(self, other: "_TimerHandle") -> bool:
        return (self.when, self.seq) < (other.when, other.seq)


class VirtualClock:
    """A deterministic clock: time only moves when ``advance()`` / ``advance_to_next()`` is called.

    ``sleep()`` is an awaitable that resolves when virtual time reaches the deadline; something has
    to pump the clock for that to happen (``FakeBleakClient`` runs such a pump while connected).
    """

    def __init__(self, start: float = 0.0):
        self._now = float(start)
        self._timers: list[_TimerHandle] = []
        self._seq = itertools.count()

    def now(self) -> float:
        return self._now

    def call_later(self, delay: float, callback: Callable[[], Any]) -> _TimerHandle:
        h = _TimerHandle(self._now + max(0.0, float(delay)), next(self._seq), callback)
        heapq.heappush(self._timers, h)
        return h

    @property
    def pending(self) -> int:
        return sum(1 for t in self._timers if not t.cancelled)

    def next_deadline(self) -> Optional[float]:
        while self._timers and self._timers[0].cancelled:
            heapq.heappop(self._timers)
        return self._timers[0].when if self._timers else None

    def advance(self, dt: float) -> int:
        """Move time forward by ``dt`` seconds, firing every timer that comes due, in order."""
        target = self._now + float(dt)
        fired = 0
        while True:
            when = self.next_deadline()
            if when is None or when > target:
                break
            h = heapq.heappop(self._timers)
            self._now = when
            h.callback()
            fired += 1
        self._now = target
        return fired

    def advance_ms(self, ms: float) -> int:
        return self.advance(ms / 1000.0)

    def advance_to_next(self) -> bool:
        """Jump to the earliest pending timer and fire it.  Returns False when none is pending."""
        when = self.next_deadline()
        if when is None:
            return False
        h = heapq.heappop(self._timers)
        self._now = max(self._now, when)
        h.callback()
        return True

    async def sleep(self, delay: float) -> None:
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[None] = loop.create_future()

        def fire() -> None:
            if not fut.done():
                fut.set_result(None)

        h = self.call_later(delay, fire)
        try:
            await fut
        finally:
            h.cancel()


class AsyncioClock:
    """Real time, from the running asyncio loop (used by the bless mock peripheral)."""

    def __init__(self, loop: Optional[asyncio.AbstractEventLoop] = None):
        self._loop = loop

    @property
    def loop(self) -> asyncio.AbstractEventLoop:
        if self._loop is None:
            self._loop = asyncio.get_running_loop()
        return self._loop

    def now(self) -> float:
        return self.loop.time()

    def call_later(self, delay: float, callback: Callable[[], Any]) -> asyncio.TimerHandle:
        return self.loop.call_later(max(0.0, delay), callback)

    async def sleep(self, delay: float) -> None:
        await asyncio.sleep(delay)


# ---------------------------------------------------------------- pins & targets ------------


@dataclass(frozen=True)
class Pins:
    """Physical outputs of the bridge.  ``True`` means asserted: EN/BOOT driven low, BREAK held,
    POWER on.  ``False`` is released (open-drain high-Z) or off."""
    EN: bool = False
    BOOT: bool = False
    BREAK: bool = False
    POWER: bool = False

    def asserted(self, name: str) -> bool:
        return bool(getattr(self, name))


PIN_NAMES = ("EN", "BOOT", "BREAK", "POWER")
PIN_FEATURE = {"EN": Feature.HAS_EN, "BOOT": Feature.HAS_BOOT, "BREAK": Feature.HAS_BREAK, "POWER": Feature.HAS_POWER}


@dataclass(frozen=True)
class PinTransition:
    t: float
    pin: str
    asserted: bool


class Target(Protocol):
    """The thing on the UART side of the bridge."""

    def attach(self, model: "BridgeModel") -> None: ...
    def feed(self, data: bytes) -> None: ...
    def on_pin(self, pin: str, asserted: bool) -> None: ...


class LoopbackTarget:
    """Echoes every byte back."""

    def __init__(self) -> None:
        self.model: Optional[BridgeModel] = None
        self.received = 0
        self.pin_events: list[tuple[str, bool]] = []

    def attach(self, model: "BridgeModel") -> None:
        self.model = model

    def feed(self, data: bytes) -> None:
        self.received += len(data)
        assert self.model is not None
        self.model.target_output(data)

    def on_pin(self, pin: str, asserted: bool) -> None:
        self.pin_events.append((pin, asserted))


class FakeMicroPythonTarget:
    """A MicroPython board on the UART.

    States: ``running`` (friendly REPL), ``raw`` (raw REPL), ``reset`` (EN held low),
    ``bootloader`` (ROM download mode; silent until EN cycles with BOOT released).
    """

    IDENT_COMMAND = "import os ; print(os.uname().machine)"
    RAW_BANNER = b"\r\nraw REPL; CTRL-B to exit\r\n>"

    def __init__(self, machine: str = "Spotpear-C3-MiniTV-144 with ESP32C3",
                 version: str = "MicroPython v1.25.0 on 2026-09-01",
                 has_bootloader_hook: bool = True):
        self.machine = machine
        self.version = version
        self.has_bootloader_hook = has_bootloader_hook
        self.model: Optional[BridgeModel] = None
        self.state = "running"
        self.received = bytearray()
        self.executed: list[str] = []
        self.boot_count = 0
        self.rom_boot_count = 0
        self._line = bytearray()
        self._raw = bytearray()
        self._boot_low = False
        self._last_cr = False

    # target surface -------------------------------------------------------------------------
    def attach(self, model: "BridgeModel") -> None:
        self.model = model

    def on_pin(self, pin: str, asserted: bool) -> None:
        if pin == "BOOT":
            self._boot_low = asserted
        elif pin == "EN":
            if asserted:
                self.state = "reset"
                self._line.clear()
                self._raw.clear()
            else:
                self._boot()
        elif pin == "POWER" and not asserted:
            self.state = "reset"

    def feed(self, data: bytes) -> None:
        self.received += data
        if self.state in ("bootloader", "reset"):
            return
        for b in bytes(data):
            if self.state == "raw":
                self._raw_byte(b)
            else:
                self._friendly_byte(b)

    # helpers --------------------------------------------------------------------------------
    def reset(self) -> None:
        """A manual RESET tap (BOOT released)."""
        self.on_pin("EN", True)
        self.on_pin("EN", False)

    def _out(self, s: bytes | str) -> None:
        if isinstance(s, str):
            s = s.encode()
        assert self.model is not None
        self.model.target_output(s)

    def _banner(self) -> bytes:
        return (f"{self.version}; {self.machine}\r\n" 'Type "help()" for more information.\r\n>>> ').encode()

    def _boot(self) -> None:
        if self._boot_low:
            self.state = "bootloader"
            self.rom_boot_count += 1
            return
        self.state = "running"
        self.boot_count += 1
        self._line.clear()
        self._raw.clear()
        self._out(self._banner())

    def _friendly_byte(self, b: int) -> None:
        if b == 0x03:  # Ctrl-C
            self._line.clear()
            self._out(b"\r\nKeyboardInterrupt: \r\n>>> ")
        elif b == 0x01:  # Ctrl-A: raw REPL
            self._line.clear()
            self.state = "raw"
            self._out(self.RAW_BANNER)
        elif b == 0x04:  # Ctrl-D: soft reset
            self._line.clear()
            self.boot_count += 1
            self._out(b"MPY: soft reboot\r\n" + self._banner())
        elif b in (0x0D, 0x0A):
            if b == 0x0A and not self._line and self._last_cr:
                self._last_cr = False
                return
            self._last_cr = b == 0x0D
            line = self._line.decode(errors="replace")
            self._line.clear()
            self._out(b"\r\n")
            if line.strip():
                self._out(self._execute(line))
            self._out(b">>> ")
        elif b == 0x08 or b == 0x7F:
            if self._line:
                self._line.pop()
                self._out(b"\x08 \x08")
        else:
            self._line.append(b)
            self._out(bytes([b]))  # echo

    def _raw_byte(self, b: int) -> None:
        if b == 0x02:  # Ctrl-B: back to the friendly REPL
            self._raw.clear()
            self.state = "running"
            self._out(b"\r\n" + self._banner())
        elif b == 0x03:
            self._raw.clear()
        elif b == 0x01:
            self._raw.clear()
            self._out(self.RAW_BANNER)
        elif b == 0x04:  # execute
            code = self._raw.decode(errors="replace")
            self._raw.clear()
            self._out(b"OK")
            out = self._execute(code)
            if self.state == "bootloader":
                return
            self._out(out + b"\x04\x04>")
        else:
            self._raw.append(b)

    def _execute(self, code: str) -> bytes:
        self.executed.append(code)
        out = b""
        if "machine.bootloader()" in code:
            if self.has_bootloader_hook:
                self.state = "bootloader"
                self.rom_boot_count += 1
                return b""
            out += b"Traceback (most recent call last):\r\n  File \"<stdin>\", line 1, in <module>\r\nNotImplementedError: bootloader\r\n"
        if "os.uname().machine" in code:
            out += self.machine.encode() + b"\r\n"
        if "machine.reset()" in code:
            self.boot_count += 1
            out += self._banner()
        return out


# ---------------------------------------------------------------- the model -----------------

DEFAULT_BRIDGE_FEATURES = int(
    Feature.HAS_EN | Feature.HAS_BOOT | Feature.HAS_POWER | Feature.HAS_BREAK
    | Feature.CREDITS | Feature.LINE_CODING | Feature.NUS_COMPAT
)
DEFAULT_DIRECT_FEATURES = 0
for _f in P.PROFILE["direct_mode"]["features"]:
    DEFAULT_DIRECT_FEATURES |= int(Feature[_f])

_STICKY = P.STATUS_STICKY_MASK


class BridgeModel:
    def __init__(
        self,
        target: Optional[Target] = None,
        clock: Optional[Clock] = None,
        *,
        mtu: int = P.MIN_MTU,
        mode: int = int(P.Mode.BRIDGE),
        features: int = DEFAULT_BRIDGE_FEATURES,
        board_id: int = int(P.BoardId.FREENOVE_ESP32S3_WROOM_LITE_BRIDGE),
        fw_version: tuple[int, int, int] = (0, 1, 0),
        rx_ring_bytes: int = P.RX_RING_BYTES,
        tx_ring_bytes: int = P.TX_RING_BYTES,
        record_notifications: bool = True,
    ):
        self.clock: Clock = clock if clock is not None else VirtualClock()
        self.target: Target = target if target is not None else LoopbackTarget()
        self.target.attach(self)
        self.mode = mode
        self.features = int(features)
        self.board_id = int(board_id)
        self.fw_version = fw_version
        self.rx_ring_bytes = rx_ring_bytes
        self.tx_ring_bytes = tx_ring_bytes
        self.record_notifications = record_notifications

        self.on_notify: Optional[NotifyFn] = None
        self.notifications: list[tuple[str, bytes]] = []
        self.pin_log: list[PinTransition] = []
        self.line_coding_log: list[LineCoding] = []

        # persistent across connections
        self.pins = Pins()
        self.ctrl_lines = 0
        self.line_coding = LineCoding()  # profile default (7-byte form)
        self.input_lines = 0  # RI/CTS/DSR/DCD as seen on the bridge's inputs
        self.uart_paused = False

        self.connected = False
        self._mtu = P.MIN_MTU
        self._reset_link_state()

    # -------------------------------------------------------------- connection lifecycle ----
    def _reset_link_state(self) -> None:
        self.subscriptions: set[str] = set()
        self.rx_ring = bytearray()   # target -> host
        self.tx_ring = bytearray()   # host -> target
        self.credits_subscribed = False
        self.host_credits = 0        # bytes the host may still write to TXD (bridge -> host grants)
        self.rx_credits = 0          # bytes the bridge may still notify on RXD (host -> bridge grants)
        self._drained_since_grant = 0
        self._rx_timer: Any = None
        self._status_sticky = 0
        self._status_last_sent: Optional[int] = None
        self._status_last_t = -1e9
        self._status_timer: Any = None
        self._line_status_last: Optional[int] = None
        self._link_up = False
        self._link_timer: Any = None
        self.stats = {
            "txd_writes": 0, "txd_bytes": 0, "rxd_notifies": 0, "rxd_bytes": 0,
            "rx_dropped": 0, "tx_dropped": 0, "credit_grants": 0, "credit_bytes_granted": 0,
            "status_notifies": 0,
        }

    def connect(self, mtu: Optional[int] = None) -> None:
        """A central connected.  ``max_payload`` is 20 until ``set_mtu`` (the MTU exchange)."""
        self._cancel_timers()
        self._reset_link_state()
        self.connected = True
        self._mtu = P.MIN_MTU
        if mtu is not None:
            self.set_mtu(mtu)

    def disconnect(self) -> None:
        """BLE link dropped: release DTR/RTS/BREAK, keep POWER, forget subscriptions and credits."""
        self._cancel_timers()
        keep = self.ctrl_lines & int(CtrlLines.POWER)
        self._apply_ctrl_lines(keep)
        self._reset_link_state()
        self.connected = False
        self._mtu = P.MIN_MTU

    def _cancel_timers(self) -> None:
        for name in ("_rx_timer", "_status_timer", "_link_timer"):
            h = getattr(self, name, None)
            if h is not None:
                h.cancel()
                setattr(self, name, None)

    def set_mtu(self, mtu: int) -> None:
        """The ATT MTU exchange happened."""
        self._mtu = max(P.MIN_MTU, int(mtu))
        self._pump_rx()

    @property
    def mtu(self) -> int:
        return self._mtu

    @property
    def max_payload(self) -> int:
        return P.max_payload_for_mtu(self._mtu)

    def has_feature(self, f: Feature) -> bool:  # type: ignore[valid-type]
        return bool(self.features & int(f))

    # -------------------------------------------------------------- INFO --------------------
    def info(self) -> Info:
        return Info(
            protocol_version=P.PROTOCOL_VERSION,
            mode=self.mode,
            max_payload=self.max_payload,
            features=self.features,
            rx_buffer=self.rx_ring_bytes,
            tx_buffer=self.tx_ring_bytes,
            fw_major=self.fw_version[0], fw_minor=self.fw_version[1], fw_patch=self.fw_version[2],
            board_id=self.board_id,
        )

    # -------------------------------------------------------------- GATT surface ------------
    def handle_read(self, uuid: str) -> bytes:
        uuid = P.normalize_uuid(uuid)
        if uuid == P.INFO_UUID:
            return self.info().encode()
        if uuid == P.LINE_STATUS_UUID:
            return bytes([self.line_status_value()])
        if uuid == P.CTRL_LINES_UUID:
            return bytes([self.ctrl_lines])
        if uuid == P.STATUS_UUID:
            v = self.status_value()
            self._status_sticky = 0
            self._status_last_sent = self.status_value()  # do not re-notify the cleared value
            return bytes([v])
        if uuid == P.LINE_CODING_UUID:
            return self.line_coding.encode(include_flow=self.has_feature(Feature.HW_FLOW))
        if uuid == P.CREDITS_UUID:
            return self.host_credits.to_bytes(2, "little")
        if uuid in (P.TXD_UUID, P.RXD_UUID, P.NUS_RX_UUID, P.NUS_TX_UUID):
            raise AttError(ATT_ERR_READ_NOT_PERMITTED, P.UUID_NAME.get(uuid, uuid))
        raise AttError(ATT_ERR_ATTR_NOT_FOUND, uuid)

    def handle_write(self, uuid: str, data: bytes, with_response: Optional[bool] = None) -> None:
        """An ATT write.  Errors are raised as ``AttError`` even for write-without-response
        (a real server would silently drop the command; the fake surfaces the fault instead)."""
        uuid = P.normalize_uuid(uuid)
        data = bytes(data)
        if uuid in (P.TXD_UUID, P.NUS_RX_UUID):
            self._write_txd(data)
        elif uuid == P.CREDITS_UUID:
            if len(data) != P.PROFILE["characteristics"]["CREDITS"]["length"]:
                raise AttError(ATT_ERR_INVALID_ATTR_VALUE_LEN, f"CREDITS length {len(data)}")
            n = int.from_bytes(data, "little")
            if n == 0:
                self.rx_credits = 0
            else:
                self.rx_credits += n
                self._pump_rx()
        elif uuid == P.CTRL_LINES_UUID:
            if len(data) != P.PROFILE["characteristics"]["CTRL_LINES"]["length"]:
                raise AttError(ATT_ERR_INVALID_ATTR_VALUE_LEN, f"CTRL_LINES length {len(data)}")
            self._apply_ctrl_lines(data[0])
        elif uuid == P.LINE_CODING_UUID:
            lc = LineCoding.decode(data)  # raises 0x0D on a bad length
            lc.validate(hw_flow_supported=self.has_feature(Feature.HW_FLOW))  # raises 0x80
            self.line_coding = lc
            self.line_coding_log.append(lc)
        elif uuid in (P.INFO_UUID, P.LINE_STATUS_UUID, P.STATUS_UUID, P.RXD_UUID, P.NUS_TX_UUID):
            raise AttError(ATT_ERR_WRITE_NOT_PERMITTED, P.UUID_NAME.get(uuid, uuid))
        else:
            raise AttError(ATT_ERR_ATTR_NOT_FOUND, uuid)

    def subscribe(self, uuid: str, on: bool) -> None:
        uuid = P.normalize_uuid(uuid)
        if on:
            self.subscriptions.add(uuid)
        else:
            self.subscriptions.discard(uuid)
        if uuid == P.CREDITS_UUID:
            # §5: both counters restart at 0 on (re)subscribe, then the initial grant follows.
            self.host_credits = 0
            self.rx_credits = 0
            self._drained_since_grant = 0
            self.credits_subscribed = on
            if on:
                self._grant(self.tx_ring_bytes - len(self.tx_ring))
        elif uuid in (P.RXD_UUID, P.NUS_TX_UUID):
            if on:
                self._pump_rx()
        elif uuid == P.STATUS_UUID:
            if on:
                self._status_last_sent = None
        elif uuid == P.LINE_STATUS_UUID:
            if on:
                self._line_status_last = None

    def _notify(self, uuid: str, data: bytes) -> None:
        if uuid not in self.subscriptions:
            return
        data = bytes(data)
        if self.record_notifications:
            self.notifications.append((uuid, data))
        if self.on_notify is not None:
            self.on_notify(uuid, data)

    # -------------------------------------------------------------- host -> target ----------
    def _write_txd(self, data: bytes) -> None:
        if len(data) == 0:
            return
        if len(data) > self.max_payload:
            raise AttError(ATT_ERR_INVALID_ATTR_VALUE_LEN, f"TXD {len(data)} > max_payload {self.max_payload}")
        self.stats["txd_writes"] += 1
        dropped = 0
        if self.credits_subscribed:
            allowed = min(len(data), self.host_credits)
            dropped += len(data) - allowed
            data = data[:allowed]
            self.host_credits -= allowed
        space = self.tx_ring_bytes - len(self.tx_ring)
        if len(data) > space:
            dropped += len(data) - space
            data = data[:space]
        if dropped:
            self.stats["tx_dropped"] += dropped
            self._set_sticky(Status.TX_OVERFLOW)
        if data:
            self.stats["txd_bytes"] += len(data)
            self.tx_ring += data
            self._status_changed()
            if not self.uart_paused:
                self.drain_tx()

    def pause_uart(self) -> None:
        """Hold host -> target bytes in the ring (a slow UART / a target asserting CTS)."""
        self.uart_paused = True

    def resume_uart(self) -> None:
        self.uart_paused = False
        self.drain_tx()

    def drain_tx(self, n: Optional[int] = None) -> int:
        """Move up to ``n`` bytes (all by default) from the host -> target ring to the target."""
        if not self.tx_ring:
            return 0
        n = len(self.tx_ring) if n is None else min(int(n), len(self.tx_ring))
        chunk = bytes(self.tx_ring[:n])
        del self.tx_ring[:n]
        self._drained_since_grant += n
        if self.credits_subscribed and self._drained_since_grant >= self.tx_ring_bytes * P.CREDIT_REPLENISH_FRACTION:
            grant = self._drained_since_grant
            self._drained_since_grant = 0
            self._grant(grant)
        if not self.tx_ring:
            self._status_changed()
        if self.pins.BREAK:
            pass  # the UART TX line is held low: bytes are lost on the wire
        else:
            self.target.feed(chunk)
        return n

    def _grant(self, n: int) -> None:
        if n <= 0:
            return
        n = min(n, 0xFFFF)
        self.host_credits += n
        self.stats["credit_grants"] += 1
        self.stats["credit_bytes_granted"] += n
        self._notify(P.CREDITS_UUID, n.to_bytes(2, "little"))

    # -------------------------------------------------------------- target -> host ----------
    def target_output(self, data: bytes) -> None:
        """Bytes arrived from the target's UART."""
        data = bytes(data)
        if not data:
            return
        self._mark_link_up()
        space = self.rx_ring_bytes - len(self.rx_ring)
        if len(data) > space:
            self.stats["rx_dropped"] += len(data) - space
            data = data[:space]
            self._set_sticky(Status.RX_OVERFLOW)
        if data:
            was_empty = not self.rx_ring
            self.rx_ring += data
            if was_empty:
                self._status_changed()
            self._pump_rx()

    @property
    def _rx_targets(self) -> list[str]:
        return [u for u in (P.RXD_UUID, P.NUS_TX_UUID) if u in self.subscriptions]

    def _pump_rx(self, flush: bool = False) -> None:
        targets = self._rx_targets
        while self.rx_ring and targets:
            limit = self.max_payload
            if self.credits_subscribed:
                limit = min(limit, self.rx_credits)
            if limit <= 0:
                self._cancel_rx_timer()
                return
            if len(self.rx_ring) >= limit or flush:
                n = min(limit, len(self.rx_ring))
                chunk = bytes(self.rx_ring[:n])
                del self.rx_ring[:n]
                self._cancel_rx_timer()
                if self.credits_subscribed:
                    self.rx_credits -= n
                self.stats["rxd_notifies"] += 1
                self.stats["rxd_bytes"] += n
                for u in targets:
                    self._notify(u, chunk)
                if not self.rx_ring:
                    self._status_changed()
                continue
            # fewer than a full payload queued: coalesce for up to rx_coalesce_ms
            if self._rx_timer is None:
                self._rx_timer = self.clock.call_later(P.RX_COALESCE_MS / 1000.0, self._rx_timer_fired)
            return

    def _rx_timer_fired(self) -> None:
        self._rx_timer = None
        self._pump_rx(flush=True)

    def _cancel_rx_timer(self) -> None:
        if self._rx_timer is not None:
            self._rx_timer.cancel()
            self._rx_timer = None

    # -------------------------------------------------------------- STATUS ------------------
    def status_value(self) -> int:
        v = self._status_sticky
        if self.rx_ring:
            v |= int(Status.DATA_READY)
        if not self.tx_ring:
            v |= int(Status.TX_DONE)
        return v

    def set_sticky(self, bit: Status) -> None:  # type: ignore[valid-type]
        """Raise a sticky STATUS bit (ERROR / UART_ERROR from the UART driver, for tests)."""
        self._set_sticky(bit)

    def _set_sticky(self, bit: Any) -> None:
        self._status_sticky |= int(bit) & _STICKY
        self._status_changed()

    def _status_changed(self) -> None:
        if P.STATUS_UUID not in self.subscriptions:
            return
        v = self.status_value()
        if v == self._status_last_sent:
            return
        if self._status_timer is not None:
            return  # a rate-limited notification is pending; it will carry the latest value
        elapsed = self.clock.now() - self._status_last_t
        min_iv = P.STATUS_NOTIFY_MIN_INTERVAL_MS / 1000.0
        if elapsed >= min_iv:
            self._send_status()
        else:
            self._status_timer = self.clock.call_later(min_iv - elapsed, self._status_timer_fired)

    def _status_timer_fired(self) -> None:
        self._status_timer = None
        if self.status_value() != self._status_last_sent:
            self._send_status()

    def _send_status(self) -> None:
        v = self.status_value()
        self._status_last_sent = v
        self._status_last_t = self.clock.now()
        self.stats["status_notifies"] += 1
        self._notify(P.STATUS_UUID, bytes([v]))

    # -------------------------------------------------------------- LINE_STATUS -------------
    def line_status_value(self) -> int:
        v = self.input_lines & int(LineStatus.RI | LineStatus.CTS | LineStatus.DSR | LineStatus.DCD)
        if self.pins.POWER:
            v |= int(LineStatus.TARGET_POWERED)
        if self._link_up:
            v |= int(LineStatus.TARGET_LINK_UP)
        return v

    def set_input_lines(self, **lines: bool) -> None:
        """Drive the bridge's RS-232 inputs (``ri=``, ``cts=``, ``dsr=``, ``dcd=``)."""
        for k, val in lines.items():
            bit = int(LineStatus[k.upper()])
            self.input_lines = (self.input_lines | bit) if val else (self.input_lines & ~bit)
        self._line_status_changed()

    def _line_status_changed(self) -> None:
        if P.LINE_STATUS_UUID not in self.subscriptions:
            return
        v = self.line_status_value()
        if v != self._line_status_last:
            self._line_status_last = v
            self._notify(P.LINE_STATUS_UUID, bytes([v]))

    def _mark_link_up(self) -> None:
        if self._link_timer is not None:
            self._link_timer.cancel()
        self._link_timer = self.clock.call_later(P.TARGET_LINK_UP_HOLD_MS / 1000.0, self._link_down)
        if not self._link_up:
            self._link_up = True
            self._line_status_changed()

    def _link_down(self) -> None:
        self._link_timer = None
        self._link_up = False
        self._line_status_changed()

    # -------------------------------------------------------------- CTRL_LINES --------------
    def _apply_ctrl_lines(self, value: int) -> None:
        value &= 0xFF
        self.ctrl_lines = value
        dtr = bool(value & int(CtrlLines.DTR))
        rts = bool(value & int(CtrlLines.RTS))
        new = Pins(
            EN=(rts and not dtr) and self.has_feature(Feature.HAS_EN),
            BOOT=(dtr and not rts) and self.has_feature(Feature.HAS_BOOT),
            BREAK=bool(value & int(CtrlLines.BREAK)) and self.has_feature(Feature.HAS_BREAK),
            POWER=bool(value & int(CtrlLines.POWER)) and self.has_feature(Feature.HAS_POWER),
        )
        old = self.pins
        self.pins = new
        now = self.clock.now()
        # One CTRL_LINES write changes the pins together.  A target samples BOOT when EN rises,
        # so assertions (a pin driven low) are delivered before releases within the same write.
        changed = [pin for pin in PIN_NAMES if old.asserted(pin) != new.asserted(pin)]
        for pin in sorted(changed, key=lambda pin: not new.asserted(pin)):
            self.pin_log.append(PinTransition(now, pin, new.asserted(pin)))
            self.target.on_pin(pin, new.asserted(pin))
        if old.POWER != new.POWER:
            self._line_status_changed()

    def pin_transitions(self, since: int = 0) -> list[tuple[str, bool]]:
        return [(t.pin, t.asserted) for t in self.pin_log[since:]]
