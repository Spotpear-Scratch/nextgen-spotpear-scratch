"""SpotPear BLE Serial profile v1, loaded from ``ble-bridge/docs/profile.json``.

Nothing in this module duplicates a UUID, a bit position or a layout: everything is read from the
frozen JSON at import time.  The JSON is found relative to this package (``../../docs/profile.json``,
which is where an editable install keeps it) or through ``SPOTPEAR_BLE_PROFILE``.
"""
from __future__ import annotations

import codecs
import json
import os
import re
import struct
from dataclasses import dataclass
from enum import IntEnum, IntFlag
from pathlib import Path
from typing import Any, Union

__all__ = [
    "PROFILE", "PROFILE_PATH", "PROTOCOL_VERSION", "NAME_PREFIX", "UUID_BASE",
    "SERVICE_UUID", "CHAR_UUID", "UUID_NAME",
    "LINE_STATUS_UUID", "CTRL_LINES_UUID", "STATUS_UUID", "LINE_CODING_UUID", "TXD_UUID",
    "RXD_UUID", "INFO_UUID", "CREDITS_UUID",
    "NUS_SERVICE_UUID", "NUS_RX_UUID", "NUS_TX_UUID",
    "LineStatus", "CtrlLines", "Status", "Feature", "LINE_STATUS", "CTRL_LINES", "STATUS", "FEATURE",
    "STATUS_STICKY_MASK", "Mode", "BoardId", "BOARD_NAMES",
    "Info", "INFO_LENGTH", "LineCoding", "LINE_CODING_LENGTH", "LINE_CODING_MAX_LENGTH",
    "BAUD_MIN", "BAUD_MAX", "STOP_BITS_CODE", "PARITY_CODE", "FLOW_CODE",
    "AttError", "ATT_ERR_READ_NOT_PERMITTED", "ATT_ERR_WRITE_NOT_PERMITTED",
    "ATT_ERR_ATTR_NOT_FOUND", "ATT_ERR_INVALID_ATTR_VALUE_LEN", "ATT_ERR_APP_UNSUPPORTED",
    "PREFERRED_MTU", "MIN_MTU", "MAX_PAYLOAD_CAP", "MIN_PAYLOAD", "RX_COALESCE_MS",
    "STATUS_NOTIFY_MIN_INTERVAL_MS", "CREDIT_REPLENISH_FRACTION", "TARGET_LINK_UP_HOLD_MS",
    "RX_RING_BYTES", "TX_RING_BYTES", "max_payload_for_mtu",
    "RESET_SEQUENCES", "SetLines", "Wait", "SendTxd", "DiscardRxd", "HostAction", "Step",
    "reset_steps", "uuid_from_slot", "normalize_uuid",
]


def _locate_profile() -> Path:
    env = os.environ.get("SPOTPEAR_BLE_PROFILE")
    if env:
        return Path(env)
    here = Path(__file__).resolve()
    candidates = [
        here.parents[2] / "docs" / "profile.json",   # ble-bridge/tools/spotpear_ble_serial -> ble-bridge/docs
        here.parent / "profile.json",                 # a copy dropped next to the package
    ]
    for c in candidates:
        if c.exists():
            return c
    raise FileNotFoundError(
        "profile.json not found; expected one of %s or SPOTPEAR_BLE_PROFILE" % ", ".join(map(str, candidates))
    )


PROFILE_PATH: Path = _locate_profile()
PROFILE: dict[str, Any] = json.loads(PROFILE_PATH.read_text())

PROTOCOL_VERSION: int = PROFILE["version"]
NAME_PREFIX: str = PROFILE["uuid"]["advertised_name_prefix"]
UUID_BASE: str = PROFILE["uuid"]["base"]


def normalize_uuid(u: str) -> str:
    return str(u).strip().lower()


def uuid_from_slot(slot: Union[int, str]) -> str:
    """Derive a full 128-bit UUID from a 16-bit slot using the vendor base."""
    if isinstance(slot, str):
        slot = int(slot, 16)
    return normalize_uuid(UUID_BASE.replace("XXXX", "%04X" % slot))


SERVICE_UUID: str = normalize_uuid(PROFILE["uuid"]["service"])
CHAR_UUID: dict[str, str] = {name: normalize_uuid(ch["uuid"]) for name, ch in PROFILE["characteristics"].items()}
UUID_NAME: dict[str, str] = {u: n for n, u in CHAR_UUID.items()}
UUID_NAME[SERVICE_UUID] = "SERVICE"

LINE_STATUS_UUID = CHAR_UUID["LINE_STATUS"]
CTRL_LINES_UUID = CHAR_UUID["CTRL_LINES"]
STATUS_UUID = CHAR_UUID["STATUS"]
LINE_CODING_UUID = CHAR_UUID["LINE_CODING"]
TXD_UUID = CHAR_UUID["TXD"]
RXD_UUID = CHAR_UUID["RXD"]
INFO_UUID = CHAR_UUID["INFO"]
CREDITS_UUID = CHAR_UUID["CREDITS"]

NUS_SERVICE_UUID = normalize_uuid(PROFILE["nus"]["service"])
NUS_RX_UUID = normalize_uuid(PROFILE["nus"]["rx"])
NUS_TX_UUID = normalize_uuid(PROFILE["nus"]["tx"])
UUID_NAME[NUS_SERVICE_UUID] = "NUS_SERVICE"
UUID_NAME[NUS_RX_UUID] = "NUS_RX"
UUID_NAME[NUS_TX_UUID] = "NUS_TX"

for _name, _ch in PROFILE["characteristics"].items():
    assert CHAR_UUID[_name] == uuid_from_slot(_ch["slot"]), _name


def _flag_enum(name: str, bits: dict[str, int]) -> type[IntFlag]:
    return IntFlag(name, {k: 1 << v for k, v in bits.items()})  # type: ignore[return-value]


LineStatus = _flag_enum("LineStatus", PROFILE["characteristics"]["LINE_STATUS"]["bits"])
CtrlLines = _flag_enum("CtrlLines", PROFILE["characteristics"]["CTRL_LINES"]["bits"])
Status = _flag_enum("Status", PROFILE["characteristics"]["STATUS"]["bits"])
Feature = _flag_enum("Feature", PROFILE["characteristics"]["INFO"]["features"])
# Upper-case aliases matching the characteristic names in the spec.
LINE_STATUS, CTRL_LINES, STATUS, FEATURE = LineStatus, CtrlLines, Status, Feature

STATUS_STICKY_MASK: int = 0
for _b in PROFILE["characteristics"]["STATUS"]["sticky_bits"]:
    STATUS_STICKY_MASK |= int(Status[_b])


class Mode(IntEnum):
    BRIDGE = int(next(k for k, v in PROFILE["characteristics"]["INFO"]["layout"][1]["values"].items() if v == "bridge"))
    DIRECT = int(next(k for k, v in PROFILE["characteristics"]["INFO"]["layout"][1]["values"].items() if v == "direct"))


def _board_ident(desc: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "_", desc).strip("_").upper()


BOARD_NAMES: dict[int, str] = {int(k): v for k, v in PROFILE["characteristics"]["INFO"]["board_ids"].items()}
BoardId = IntEnum("BoardId", {_board_ident(v): k for k, v in BOARD_NAMES.items()})  # type: ignore[misc]

# ATT error codes (Bluetooth Core, Vol 3 Part F 3.4.1.1) plus the profile's application error.
ATT_ERR_READ_NOT_PERMITTED = 0x02
ATT_ERR_WRITE_NOT_PERMITTED = 0x03
ATT_ERR_ATTR_NOT_FOUND = 0x0A
ATT_ERR_INVALID_ATTR_VALUE_LEN = 0x0D
ATT_ERR_APP_UNSUPPORTED = 0x80  # profile.json: "ATT application error 0x80 for values it cannot apply"

_ATT_ERROR_NAMES = {
    ATT_ERR_READ_NOT_PERMITTED: "read not permitted",
    ATT_ERR_WRITE_NOT_PERMITTED: "write not permitted",
    ATT_ERR_ATTR_NOT_FOUND: "attribute not found",
    ATT_ERR_INVALID_ATTR_VALUE_LEN: "invalid attribute value length",
    ATT_ERR_APP_UNSUPPORTED: "unsupported value (application error 0x80)",
}


class AttError(Exception):
    """An ATT error response, raised by the bridge model in place of the GATT status code."""

    def __init__(self, code: int, detail: str = ""):
        self.code = code
        name = _ATT_ERROR_NAMES.get(code, "ATT error")
        super().__init__(f"ATT 0x{code:02X} {name}" + (f": {detail}" if detail else ""))


# Link parameters and buffers.
_LINK = PROFILE["link"]
PREFERRED_MTU: int = _LINK["preferred_mtu"]
MIN_MTU: int = _LINK["min_mtu"]
RX_COALESCE_MS: int = _LINK["rx_coalesce_ms"]
STATUS_NOTIFY_MIN_INTERVAL_MS: int = _LINK["status_notify_min_interval_ms"]
CREDIT_REPLENISH_FRACTION: float = _LINK["credit_replenish_fraction"]
TARGET_LINK_UP_HOLD_MS: int = _LINK["target_link_up_hold_ms"]
RX_RING_BYTES: int = PROFILE["buffers"]["rx_ring_bytes"]
TX_RING_BYTES: int = PROFILE["buffers"]["tx_ring_bytes"]
# §4: max_payload = min(ATT_MTU - 3, 512); 20 until the MTU exchange has happened.  The two
# numbers are prose in the spec (gen_profile.py hard-codes them the same way).
MAX_PAYLOAD_CAP = 512
MIN_PAYLOAD = MIN_MTU - 3
assert MIN_PAYLOAD == 20


def max_payload_for_mtu(mtu: int) -> int:
    return max(MIN_PAYLOAD, min(int(mtu) - 3, MAX_PAYLOAD_CAP))


# ---------------------------------------------------------------- INFO -----------------------

_INFO = PROFILE["characteristics"]["INFO"]
INFO_LENGTH: int = _INFO["length"]
_TYPE_FMT = {"u8": "B", "u16le": "H", "u32le": "I"}
_TYPE_LEN = {"u8": 1, "u16le": 2, "u32le": 4}


def _layout_struct(layout: list[dict[str, Any]], optional: bool = False, start: int = 0) -> tuple[str, list[str]]:
    fmt = "<"
    names = []
    off = start
    for f in sorted(layout, key=lambda f: f["offset"]):
        if bool(f.get("optional")) != optional:
            continue
        assert f["offset"] == off, (f, off)
        fmt += _TYPE_FMT[f["type"]]
        names.append(f["name"])
        off += _TYPE_LEN[f["type"]]
    return fmt, names


_INFO_FMT, _INFO_FIELDS = _layout_struct(_INFO["layout"])
assert struct.calcsize(_INFO_FMT) == INFO_LENGTH


@dataclass
class Info:
    protocol_version: int = PROTOCOL_VERSION
    mode: int = int(Mode.BRIDGE)
    max_payload: int = MIN_PAYLOAD
    features: int = 0
    rx_buffer: int = RX_RING_BYTES
    tx_buffer: int = TX_RING_BYTES
    fw_major: int = 0
    fw_minor: int = 0
    fw_patch: int = 0
    board_id: int = 0
    reserved: int = 0

    def encode(self) -> bytes:
        return struct.pack(_INFO_FMT, *(getattr(self, n) for n in _INFO_FIELDS))

    @classmethod
    def decode(cls, data: bytes) -> "Info":
        if len(data) != INFO_LENGTH:
            raise ValueError(f"INFO must be {INFO_LENGTH} bytes, got {len(data)}")
        return cls(**dict(zip(_INFO_FIELDS, struct.unpack(_INFO_FMT, bytes(data)))))

    @property
    def feature_flags(self) -> Feature:  # type: ignore[valid-type]
        return Feature(self.features)

    def has(self, *names: str) -> bool:
        return all(self.features & int(Feature[n]) for n in names)

    @property
    def fw_version(self) -> str:
        return f"{self.fw_major}.{self.fw_minor}.{self.fw_patch}"

    @property
    def board_name(self) -> str:
        return BOARD_NAMES.get(self.board_id, f"board {self.board_id}")

    @property
    def mode_name(self) -> str:
        return _INFO["layout"][1]["values"].get(str(self.mode), str(self.mode))


# ---------------------------------------------------------------- LINE_CODING ----------------

_LC = PROFILE["characteristics"]["LINE_CODING"]
LINE_CODING_LENGTH: int = _LC["length"]
LINE_CODING_MAX_LENGTH: int = _LC["max_length"]
BAUD_MIN, BAUD_MAX = (int(x) for x in _LC["baud_range"])
_LC_FMT, _LC_FIELDS = _layout_struct(_LC["layout"])
_LC_OPT_FMT, _LC_OPT_FIELDS = _layout_struct(_LC["layout"], optional=True, start=LINE_CODING_LENGTH)
assert struct.calcsize(_LC_FMT) == LINE_CODING_LENGTH
assert struct.calcsize("<" + _LC_FMT[1:] + _LC_OPT_FMT[1:]) == LINE_CODING_MAX_LENGTH


def _values_of(field: str) -> dict[str, Any]:
    return next(f for f in _LC["layout"] if f["name"] == field)["values"]


STOP_BITS_CODE: dict[str, int] = {str(v): int(k) for k, v in _values_of("stop_bits").items()}   # "1"/"1.5"/"2" -> code
PARITY_CODE: dict[str, int] = {str(v): int(k) for k, v in _values_of("parity").items()}         # "none".. -> code
DATA_BITS_VALID: set[int] = {int(v) for v in _values_of("data_bits").values()}
FLOW_CODE: dict[str, int] = {str(v): int(k) for k, v in _values_of("flow_control").items()}     # "none"/"hardware"
_LC_DEFAULT = _LC["default"]


@dataclass
class LineCoding:
    baud: int = _LC_DEFAULT["baud"]
    stop_bits: int = _LC_DEFAULT["stop_bits"]        # code: 0 = 1, 1 = 1.5, 2 = 2
    parity: int = _LC_DEFAULT["parity"]              # code: 0 none, 1 odd, 2 even, 3 mark, 4 space
    data_bits: int = _LC_DEFAULT["data_bits"]        # 5..8
    # None = the 7-byte form (the profile's canonical length); 0/1 = the optional eighth byte.
    # The profile default (flow_control 0, "none") is what None means on the wire.
    flow_control: int | None = None

    @classmethod
    def from_params(cls, baud: int = _LC_DEFAULT["baud"], data_bits: int = 8,
                    parity: str = "none", stop_bits: Union[int, float, str] = 1,
                    flow: str | None = "none") -> "LineCoding":
        """``flow`` "none" (or None) gives the 7-byte form; "hardware" adds the eighth byte."""
        sb = str(stop_bits)
        if sb.endswith(".0"):
            sb = sb[:-2]
        flow_code = None if flow is None else FLOW_CODE[str(flow).lower()]
        if flow_code == _LC_DEFAULT["flow_control"]:
            flow_code = None
        return cls(
            baud=int(baud),
            stop_bits=STOP_BITS_CODE[sb],
            parity=PARITY_CODE[str(parity).lower()],
            data_bits=int(data_bits),
            flow_control=flow_code,
        )

    def encode(self, include_flow: bool | None = None) -> bytes:
        """7 bytes, or 8 when the flow byte is present (``include_flow`` forces either form)."""
        core = struct.pack(_LC_FMT, self.baud, self.stop_bits, self.parity, self.data_bits)
        if include_flow is None:
            include_flow = self.flow_control is not None
        if include_flow:
            flow = _LC_DEFAULT["flow_control"] if self.flow_control is None else self.flow_control
            return core + struct.pack(_LC_OPT_FMT, flow)
        return core

    @classmethod
    def decode(cls, data: bytes) -> "LineCoding":
        data = bytes(data)
        if len(data) not in (LINE_CODING_LENGTH, LINE_CODING_MAX_LENGTH):
            raise AttError(ATT_ERR_INVALID_ATTR_VALUE_LEN, f"LINE_CODING length {len(data)}")
        vals = dict(zip(_LC_FIELDS, struct.unpack(_LC_FMT, data[:LINE_CODING_LENGTH])))
        flow = None
        if len(data) == LINE_CODING_MAX_LENGTH:
            flow = struct.unpack(_LC_OPT_FMT, data[LINE_CODING_LENGTH:])[0]
        return cls(flow_control=flow, **vals)

    def validate(self, hw_flow_supported: bool = True) -> None:
        """Raise ``AttError(0x80)`` for values a bridge cannot apply."""
        if not (BAUD_MIN <= self.baud <= BAUD_MAX):
            raise AttError(ATT_ERR_APP_UNSUPPORTED, f"baud {self.baud}")
        if self.stop_bits not in STOP_BITS_CODE.values():
            raise AttError(ATT_ERR_APP_UNSUPPORTED, f"stop bits code {self.stop_bits}")
        if self.parity not in PARITY_CODE.values():
            raise AttError(ATT_ERR_APP_UNSUPPORTED, f"parity code {self.parity}")
        if self.data_bits not in DATA_BITS_VALID:
            raise AttError(ATT_ERR_APP_UNSUPPORTED, f"data bits {self.data_bits}")
        if self.flow_control is not None:
            if self.flow_control not in FLOW_CODE.values():
                raise AttError(ATT_ERR_APP_UNSUPPORTED, f"flow code {self.flow_control}")
            if self.flow_control == FLOW_CODE["hardware"] and not hw_flow_supported:
                raise AttError(ATT_ERR_APP_UNSUPPORTED, "hardware flow control not available")

    @property
    def stop_bits_name(self) -> str:
        return _values_of("stop_bits").get(str(self.stop_bits), "?")

    @property
    def parity_name(self) -> str:
        return _values_of("parity").get(str(self.parity), "?")

    @property
    def flow_name(self) -> str:
        code = _LC_DEFAULT["flow_control"] if self.flow_control is None else self.flow_control
        return _values_of("flow_control").get(str(code), "?")

    @property
    def hardware_flow(self) -> bool:
        return self.flow_control == FLOW_CODE["hardware"]

    def __str__(self) -> str:
        return f"{self.baud} {self.data_bits}{self.parity_name[0].upper()}{self.stop_bits_name} flow={self.flow_name}"


# ---------------------------------------------------------------- reset sequences -----------

RESET_SEQUENCES: dict[str, dict[str, Any]] = PROFILE["reset_sequences"]


@dataclass(frozen=True)
class SetLines:
    dtr: bool | None = None
    rts: bool | None = None


@dataclass(frozen=True)
class Wait:
    ms: int


@dataclass(frozen=True)
class SendTxd:
    data: bytes


@dataclass(frozen=True)
class DiscardRxd:
    pass


@dataclass(frozen=True)
class HostAction:
    """A step the host performs outside the profile (esptool call, a message to the user)."""
    text: str


Step = Union[SetLines, Wait, SendTxd, DiscardRxd, HostAction]

_LINES_RE = re.compile(r"^(?:(DTR|RTS)=([01]))(?:\s+(DTR|RTS)=([01]))?$")
_WAIT_RE = re.compile(r"^wait (\d+)(, discard RXD)?$")
_TXD_RE = re.compile(r"^TXD '((?:[^'\\]|\\.)*)'(?:\s+\(.*\))?$")


def parse_step(text: str) -> list[Step]:
    m = _LINES_RE.match(text)
    if m:
        kw: dict[str, bool] = {}
        for k, v in ((m.group(1), m.group(2)), (m.group(3), m.group(4))):
            if k:
                kw[k.lower()] = v == "1"
        return [SetLines(**kw)]
    m = _WAIT_RE.match(text)
    if m:
        steps: list[Step] = [Wait(int(m.group(1)))]
        if m.group(2):
            steps.append(DiscardRxd())
        return steps
    m = _TXD_RE.match(text)
    if m:
        data = codecs.decode(m.group(1), "unicode_escape").encode("latin-1")
        return [SendTxd(data)]
    return [HostAction(text)]


def reset_steps(name: str) -> list[Step]:
    """The parsed step list of a reset sequence from ``profile.json``."""
    seq = RESET_SEQUENCES[name]
    out: list[Step] = []
    for s in seq["steps"]:
        out.extend(parse_step(s))
    return out


def reset_requirements(name: str) -> list[str]:
    return list(RESET_SEQUENCES[name].get("requires", []))
