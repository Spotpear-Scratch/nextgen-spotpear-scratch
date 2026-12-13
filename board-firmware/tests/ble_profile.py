# The constants frozen into ble_serial.py must equal ble-bridge/docs/profile.json.
import os
import json
import ble_serial as bs

path = os.getenv("SPOTPEAR_PROFILE_JSON")
with open(path) as f:
    p = json.load(f)

ok = True

def check(name, a, b):
    global ok
    if a != b:
        ok = False
    print("%-28s %s" % (name, "ok" if a == b else "MISMATCH %r != %r" % (a, b)))

check("version", bs.PROTOCOL_VERSION, p["version"])
check("uuid base", bs.UUID_BASE, p["uuid"]["base"])
check("service uuid", bs.SERVICE_UUID, p["uuid"]["service"].lower())
check("name prefix", bs.NAME_PREFIX, p["uuid"]["advertised_name_prefix"])
for name, ch in sorted(p["characteristics"].items()):
    check("uuid " + name, bs.CHAR_UUIDS[name], ch["uuid"].lower())
check("feature bits", bs.FEATURE_BITS, p["characteristics"]["INFO"]["features"])
check("line status bits", bs.LINE_STATUS_BITS, p["characteristics"]["LINE_STATUS"]["bits"])
check("ctrl lines bits", bs.CTRL_LINES_BITS, p["characteristics"]["CTRL_LINES"]["bits"])
check("status bits", bs.STATUS_BITS, p["characteristics"]["STATUS"]["bits"])
sticky = 0
for b in p["characteristics"]["STATUS"]["sticky_bits"]:
    sticky |= 1 << p["characteristics"]["STATUS"]["bits"][b]
check("status sticky mask", bs.ST_STICKY, sticky)
check("info length", bs.INFO_LENGTH, p["characteristics"]["INFO"]["length"])
check("line coding length", bs.LINE_CODING_LENGTH, p["characteristics"]["LINE_CODING"]["length"])
check("line coding max", bs.LINE_CODING_MAX_LENGTH, p["characteristics"]["LINE_CODING"]["max_length"])
check("baud range", (bs.BAUD_MIN, bs.BAUD_MAX), tuple(p["characteristics"]["LINE_CODING"]["baud_range"]))
d = p["characteristics"]["LINE_CODING"]["default"]
check("line coding default", bs.DEFAULT_LINE_CODING, (d["baud"], d["stop_bits"], d["parity"], d["data_bits"]))
check("direct mode", bs.MODE_DIRECT, p["direct_mode"]["mode"])
feat = 0
for n in p["direct_mode"]["features"]:
    feat |= 1 << p["characteristics"]["INFO"]["features"][n]
check("direct features", bs.DIRECT_FEATURES, feat)
modes = p["characteristics"]["INFO"]["layout"][1]["values"]
check("mode values", (modes[str(bs.MODE_BRIDGE)], modes[str(bs.MODE_DIRECT)]), ("bridge", "direct"))
ids = p["characteristics"]["INFO"]["board_ids"]
check("board id c3", ids[str(bs.BOARD_ID_C3_DIRECT)], "spotpear-c3-minitv-144 (direct)")
check("board id s3 box", ids[str(bs.BOARD_ID_S3BOX_DIRECT)], "spotpear-s3-box-128 (direct)")
check("min mtu", bs.MIN_MTU, p["link"]["min_mtu"])
check("preferred mtu", bs.PREFERRED_MTU, p["link"]["preferred_mtu"])
check("replenish fraction", 1 / bs.CREDIT_REPLENISH_FRACTION, p["link"]["credit_replenish_fraction"])
print("info encode matches layout:", len(bs.encode_info()) == p["characteristics"]["INFO"]["length"])
print("ALL OK" if ok else "FAILED")
