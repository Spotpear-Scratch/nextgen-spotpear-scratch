# INFO / LINE_CODING / CREDITS encoding, MTU math, advertising payloads and names.
import ble_serial as bs

info = bs.encode_info(bs.MODE_DIRECT, 244, bs.DIRECT_FEATURES, 4096, 4096, (0, 1, 2), bs.BOARD_ID_C3_DIRECT)
print("info", len(info), info.hex())
print(bs.decode_info(info))
print("features", hex(bs.DIRECT_FEATURES), "mode", bs.MODE_DIRECT)
try:
    bs.decode_info(b"\x00" * 15)
except ValueError as e:
    print("ValueError:", e)

lc = bs.encode_line_coding(115200, 0, 0, 8)
print("line coding", len(lc), lc.hex(), bs.decode_line_coding(lc))
lc8 = bs.encode_line_coding(9600, 2, 1, 7, 0)
print("line coding 8", len(lc8), lc8.hex(), bs.decode_line_coding(lc8))
for bad in (b"\x00" * 6, b"\x00" * 9):
    try:
        bs.decode_line_coding(bad)
    except ValueError as e:
        print("ValueError:", e)
for cand in ((115200, 0, 0, 8, None), (100, 0, 0, 8, None), (115200, 3, 0, 8, None), (115200, 0, 5, 8, None),
             (115200, 0, 0, 9, None), (115200, 0, 0, 8, 1), (115200, 0, 0, 8, 7), (3000000, 2, 4, 5, 0)):
    try:
        print("valid", bs.validate_line_coding(cand))
    except ValueError as e:
        print("invalid", cand, "->", e)

print("credits", bs.encode_credits(4096).hex(), bs.decode_credits(b"\x00\x10"), bs.encode_credits(70000).hex())
try:
    bs.decode_credits(b"\x01")
except ValueError as e:
    print("ValueError:", e)
print("max_payload", [bs.max_payload_for_mtu(m) for m in (23, 22, 100, 247, 517, 1000)])

print("uuid bytes", bs.uuid128_bytes(bs.SERVICE_UUID).hex())
adv, resp = bs.adv_payloads("SpotPear-AMOLED143-1A2B")
print("adv", len(adv), adv.hex())
print("resp", len(resp), resp.hex())
print("name", bs.device_name("AMOLED143", b"\xaa\xbb\xcc\xdd\x1a\x2b"), bs.device_name("MiniTV"))
