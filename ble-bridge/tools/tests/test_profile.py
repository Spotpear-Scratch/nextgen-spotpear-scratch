"""profile.py: codecs, UUID derivation, enum bits against profile.json."""
import json

import pytest

from spotpear_ble_serial import profile as P
from spotpear_ble_serial.profile import (
    AttError, CtrlLines, Feature, Info, LineCoding, LineStatus, Status,
    DiscardRxd, HostAction, SendTxd, SetLines, Wait,
)

RAW = json.loads(P.PROFILE_PATH.read_text())


def test_profile_is_the_frozen_v1():
    assert P.PROTOCOL_VERSION == 1 == RAW["version"]
    assert P.NAME_PREFIX == "SpotPear"
    assert P.UUID_BASE.endswith("5350-4541-5242-4C4553455249")  # SPEARBLESERI


def test_uuids_derive_from_the_base():
    assert P.SERVICE_UUID == P.uuid_from_slot("FFF0") == P.uuid_from_slot(0xFFF0)
    for name, ch in RAW["characteristics"].items():
        assert P.CHAR_UUID[name] == ch["uuid"].lower() == P.uuid_from_slot(ch["slot"])
        assert P.UUID_NAME[P.CHAR_UUID[name]] == name
    assert P.uuid_from_slot("FFF5") not in P.UUID_NAME  # reserved slot
    assert P.NUS_SERVICE_UUID == RAW["nus"]["service"].lower()
    assert P.NUS_RX_UUID.endswith("0002-b5a3-f393-e0a9-e50e24dcca9e")
    assert P.NUS_TX_UUID.endswith("0003-b5a3-f393-e0a9-e50e24dcca9e")


@pytest.mark.parametrize("enum,key", [
    (LineStatus, ("characteristics", "LINE_STATUS", "bits")),
    (CtrlLines, ("characteristics", "CTRL_LINES", "bits")),
    (Status, ("characteristics", "STATUS", "bits")),
    (Feature, ("characteristics", "INFO", "features")),
])
def test_enum_bits_match_profile(enum, key):
    table = RAW
    for k in key:
        table = table[k]
    assert set(enum.__members__) == set(table)
    for name, bit in table.items():
        assert int(enum[name]) == 1 << bit, name


def test_spec_bit_values_spot_check():
    assert LineStatus.TARGET_LINK_UP == 0x80 and LineStatus.TARGET_POWERED == 0x40
    assert CtrlLines.DTR == 1 and CtrlLines.RTS == 2 and CtrlLines.BREAK == 4 and CtrlLines.POWER == 8
    assert Status.RX_OVERFLOW == 0x10 and Status.TX_OVERFLOW == 0x20 and Status.UART_ERROR == 0x40
    assert Feature.BOOTLOADER_CMD == 0x100 and Feature.USB_CDC == 0x200
    assert P.STATUS_STICKY_MASK == Status.ERROR | Status.RX_OVERFLOW | Status.TX_OVERFLOW | Status.UART_ERROR
    assert P.STATUS == Status and P.FEATURE == Feature and P.LINE_STATUS == LineStatus and P.CTRL_LINES == CtrlLines


def test_board_ids_and_modes():
    assert P.BoardId.UNKNOWN == 0
    assert P.BoardId.FREENOVE_ESP32S3_WROOM_LITE_BRIDGE == 1
    assert P.BoardId.SPOTPEAR_C3_MINITV_144_DIRECT == 16
    assert P.BoardId.SPOTPEAR_S3_BOX_128_DIRECT == 17
    assert P.Mode.BRIDGE == 0 and P.Mode.DIRECT == 1
    assert P.BOARD_NAMES[2] == "spotpear kit dongle"


def test_info_round_trip_and_layout():
    info = Info(mode=1, max_payload=244, features=int(Feature.CREDITS | Feature.LINE_CODING),
                rx_buffer=16384, tx_buffer=16384, fw_major=1, fw_minor=2, fw_patch=3, board_id=16)
    raw = info.encode()
    assert len(raw) == P.INFO_LENGTH == 16
    assert raw[0] == 1 and raw[1] == 1
    assert int.from_bytes(raw[2:4], "little") == 244
    assert int.from_bytes(raw[4:6], "little") == info.features
    assert raw[10:13] == bytes([1, 2, 3]) and raw[13] == 16 and raw[14:16] == b"\x00\x00"
    back = Info.decode(raw)
    assert back == info
    assert back.has("CREDITS", "LINE_CODING") and not back.has("HAS_EN")
    assert back.fw_version == "1.2.3" and back.mode_name == "direct"
    assert "minitv" in back.board_name
    with pytest.raises(ValueError):
        Info.decode(raw[:15])


def test_line_coding_round_trips():
    lc = LineCoding.from_params(baud=921600, data_bits=8, parity="none", stop_bits=1)
    raw = lc.encode()
    assert len(raw) == P.LINE_CODING_LENGTH == 7
    assert raw == (921600).to_bytes(4, "little") + bytes([0, 0, 8])
    assert LineCoding.decode(raw) == LineCoding(921600, 0, 0, 8, None)
    lc8 = LineCoding.from_params(baud=115200, parity="even", stop_bits=2, flow="hardware")
    raw8 = lc8.encode()
    assert len(raw8) == P.LINE_CODING_MAX_LENGTH == 8
    assert raw8[4:] == bytes([2, 2, 8, 1])
    assert LineCoding.decode(raw8) == lc8
    assert LineCoding.decode(raw8).flow_name == "hardware"
    assert lc8.encode(include_flow=False) == raw8[:7]
    assert LineCoding.from_params(stop_bits=1.5).stop_bits == 1
    assert LineCoding().encode() == (115200).to_bytes(4, "little") + bytes([0, 0, 8])  # profile default
    assert str(lc) == "921600 8N1 flow=none"


def test_line_coding_validation_errors():
    with pytest.raises(AttError) as e:
        LineCoding.decode(b"\x00" * 6)
    assert e.value.code == P.ATT_ERR_INVALID_ATTR_VALUE_LEN == 0x0D
    for bad in (LineCoding(baud=299), LineCoding(baud=3_000_001), LineCoding(stop_bits=3),
                LineCoding(parity=5), LineCoding(data_bits=9), LineCoding(flow_control=2)):
        with pytest.raises(AttError) as e:
            bad.validate()
        assert e.value.code == P.ATT_ERR_APP_UNSUPPORTED == 0x80
    LineCoding(baud=300).validate()
    LineCoding(baud=3_000_000, flow_control=1).validate(hw_flow_supported=True)
    with pytest.raises(AttError):
        LineCoding(flow_control=1).validate(hw_flow_supported=False)


def test_max_payload_follows_mtu():
    assert P.max_payload_for_mtu(23) == 20
    assert P.max_payload_for_mtu(247) == 244
    assert P.max_payload_for_mtu(517) == 512
    assert P.max_payload_for_mtu(1000) == 512
    assert P.PREFERRED_MTU == 517 and P.MIN_MTU == 23
    assert P.RX_RING_BYTES == P.TX_RING_BYTES == 16384
    assert P.RX_COALESCE_MS == 5 and P.STATUS_NOTIFY_MIN_INTERVAL_MS == 50
    assert P.CREDIT_REPLENISH_FRACTION == 0.25 and P.TARGET_LINK_UP_HOLD_MS == 2000


def test_reset_sequence_table():
    assert set(P.RESET_SEQUENCES) == {"classic", "hard_reset", "bootloader_cmd", "manual_recovery", "after_flash_no_en"}
    assert P.reset_steps("classic") == [
        SetLines(dtr=False, rts=True), Wait(100), SetLines(dtr=True, rts=False), Wait(50), SetLines(dtr=False),
    ]
    assert P.reset_steps("hard_reset") == [SetLines(dtr=False, rts=True), Wait(100), SetLines(rts=False)]
    steps = P.reset_steps("bootloader_cmd")
    assert steps[:6] == [
        SendTxd(b"\r\x03\x03"), Wait(100), SendTxd(b"\r\x01"), Wait(50),
        SendTxd(b"import machine\r\nmachine.bootloader()\r\n\x04"), Wait(500),
    ]
    assert steps[6] == DiscardRxd()
    assert isinstance(steps[7], HostAction) and "no_reset" in steps[7].text
    assert P.reset_requirements("classic") == ["HAS_EN", "HAS_BOOT"]
    assert P.reset_requirements("hard_reset") == ["HAS_EN"]
    assert P.reset_requirements("bootloader_cmd") == []
    assert all(isinstance(s, HostAction) for s in P.reset_steps("manual_recovery"))
