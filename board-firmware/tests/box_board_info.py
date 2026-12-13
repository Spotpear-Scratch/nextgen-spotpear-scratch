# board: SPOTPEARS3LCD128BOX
# spotpear_board.info() JSON for the S3 LCD 1.28 BOX board.
import json
import spotpear_board as sb

print(sb.BOARD, sb.FEATURES)
m = "Spotpear S3-1.28 LCD BOX (version 275f29f5c6) with ESP32S3"
print("version", sb.version(m), sb.version("unversioned"))
d = sb.info_dict(m, "1.24.1")
print(sorted(d.keys()))
print(d["board"], d["version"], d["micropython"], d["machine"])
s = sb.info(m, "1.24.1")
print(json.loads(s) == d, s.startswith("{"), s.count("\n"))
live = json.loads(sb.info())
print("live board", live["board"], "features", len(live["features"]), "sd" in live["features"])
