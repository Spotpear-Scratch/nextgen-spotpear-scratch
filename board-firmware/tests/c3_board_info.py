# board: SPOTPEARC3
# spotpear_board.info() JSON for the C3.
import json
import spotpear_board as sb

print(sb.BOARD, sb.FEATURES)
m = "Spotpear C3-1.44 MiniTV (version 51c793e3bd) with ESP32C3"
print("version", sb.version(m), sb.version("no version here"), sb.version("x (version abc"))
d = sb.info_dict(m, "1.24.1")
print(sorted(d.keys()))
print("built", d["built"] is None or (len(d["built"]) == 10 and d["built"][4] == "-"), sb._build_date() == d["built"])
print(d["board"], d["version"], d["micropython"], d["machine"])
s = sb.info(m, "1.24.1")
print(json.loads(s) == d, s.startswith("{"), s.count("\n"))
live = json.loads(sb.info())
print("live keys", sorted(live.keys()), "board", live["board"], "version str", isinstance(live["version"], str))
