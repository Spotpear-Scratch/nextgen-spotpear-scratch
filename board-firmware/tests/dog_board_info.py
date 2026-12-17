# board: SPOTPEARS3AIDOG
# spotpear_board.info() JSON for the SpotPear ESP32-S3 AI Dog (WORK IN PROGRESS board).
import json
import spotpear_board as sb

print(sb.BOARD, sb.FEATURES)
m = "Spotpear S3 AI Dog (version 275f29f5c6) with ESP32S3 (SpotPear ESP ABI 1)"
print("version", sb.version(m), sb.version("unversioned"))
d = sb.info_dict(m, "1.30.0")
print(sorted(d.keys()))
print(d["board"], d["version"], d["micropython"], d["api"])
s = sb.info(m, "1.30.0")
print(json.loads(s) == d, s.startswith("{"), s.count("\n"))
