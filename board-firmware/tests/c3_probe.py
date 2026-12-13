# board: SPOTPEARC3
# spotpear_board.probe(): I2C scan + id registers, OneWire search, SD, per-bus errors, timing.
import json
import machine
import onewire
import spotpear_board as sb

# a BMP280 (0x76, id 0xD0 -> 0x58), an AHT20 (0x38) and something at 0x15 on bus 0 pins 6/7
machine.I2C.presets[0] = {"regs": {0x76: {0xD0: 0x58}, 0x38: {}, 0x15: {0xA7: 0xB7}},
                          "script": {(0x15, 0xA7): b"\xb7"}}
machine.I2C.presets[1] = {"error": OSError(22, "invalid pins")}
onewire.OneWire.roms[1] = [bytes.fromhex("28ff640e7c1c0327"), bytes.fromhex("2800000a1b2c3d4e")]
onewire.OneWire.errors[9] = OSError("pin 9 busy")

req = {"i2c": [{"bus": 0, "sda": 6, "scl": 7, "freq": 100000,
                "ids": [{"addr": 118, "reg": 208, "len": 1}, {"addr": 21, "reg": 167, "len": 1},
                        {"addr": 56, "reg": 0, "len": 2}, {"addr": 99, "reg": 0, "len": 1}]},
               {"bus": 1, "sda": 8, "scl": 9, "ids": [{"addr": 118, "reg": 208}]}],
       "onewire": [{"pin": 1}, {"pin": 9}, {"pin": 2}],
       "sd": False}
text = sb.probe(json.dumps(req))
print("one line", text.count("\n") == 0)
r = json.loads(text)
print("keys", sorted(r.keys()), "ms int", isinstance(r["ms"], int))
b0 = r["i2c"][0]
print("bus0", b0["bus"], b0["addrs"], b0["error"])
for ident in b0["ids"]:
    print("  id", ident)
i2c = [i for i in machine.I2C.instances if i.id == 0][0]
print("bus0 pins", i2c.scl, i2c.sda, i2c.freq, "reads", [x for x in i2c.log if x[0] == "r"])
print("bus1", r["i2c"][1])
print("onewire", r["onewire"])
print("sd", r["sd"])

# dict request, internal bus without pins, soft i2c, empty request, garbage request, SD present/absent
machine.I2C.presets["soft"] = {"regs": {0x3C: {}}}
r2 = sb.probe_dict({"i2c": [{"bus": 0}, {"soft": True, "sda": 4, "scl": 5}, {"soft": True}], "sd": {"slot": 1}})
print("internal bus", r2["i2c"][0]["addrs"], machine.I2C.instances[-2].scl, "soft", r2["i2c"][1]["addrs"], type(machine.I2C.instances[-1]).__name__)
print("soft without pins", r2["i2c"][2]["error"])
print("sd absent", r2["sd"], machine.SDCard.instances[-1].kw)
machine.SDCard.present = True
print("sd present", sb.probe_dict({"sd": {"slot": 1, "width": 1}})["sd"])
machine.SDCard.present = False
print("empty", sorted(sb.probe_dict({}).keys()), sb.probe_dict({"onewire": []})["onewire"])
print("garbage", sb.probe_dict("not json")["error"][:20] != "", sorted(sb.probe_dict("[1]").keys()))
del machine.SDCard  # firmware built without SD support
print("no SDCard", sb.probe_dict({"sd": True})["sd"])
