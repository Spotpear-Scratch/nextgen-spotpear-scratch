# spotpear_board.api(): JSON round-trip of the frozen table, every public function of spotpear.py
# listed (compared with dir()), info() carries the API version.
import json
import spotpear_api
import spotpear_board as sb
import spotpear as sp

text = sb.api()
print("one line", text.count("\n") == 0, "starts", text[:1])
api = json.loads(text)
lines = sb.api_lines()
print("pieces", len(lines) > 1, "every piece under 128", all(len(p) < 128 for p in lines),
      "joined is api()", "".join(lines) == text, "frozen as strings", all(type(p) is str for p in lines))
print("round trip", api == json.loads("".join(spotpear_api.API_JSON)),
      "version constant", spotpear_api.API_VERSION == api["apiVersion"], spotpear_api.BOARD == api["board"])
print("keys", sorted(api.keys()), "apiVersion", api["apiVersion"], "board", api["board"])
print("version match", api["apiVersion"] == sp.API_VERSION == sb.api_version() == json.loads(sb.info())["api"])
mods = api["modules"]
print("modules", list(mods.keys()))


def kind(obj):
    t = type(obj).__name__
    if t in ("function", "closure", "generator"):
        return "function"
    if t == "type":
        return "class"
    if t == "module":
        return "module"
    return "constant"


for name, mod in (("spotpear", sp), ("spotpear_board", sb)):
    listed = mods[name]
    live_fn = sorted(n for n in dir(mod) if not n.startswith("_") and kind(getattr(mod, n)) == "function")
    live_const = sorted(n for n in dir(mod) if not n.startswith("_") and kind(getattr(mod, n)) == "constant")
    live_cls = sorted(n for n in dir(mod) if not n.startswith("_") and kind(getattr(mod, n)) == "class")
    print(name, "functions", len(live_fn), "listed", len(listed["functions"]),
          "missing", sorted(set(live_fn) - set(listed["functions"])),
          "extra", sorted(set(listed["functions"]) - set(live_fn)))
    print(name, "constants missing", sorted(set(live_const) - set(listed["constants"])),
          "extra", sorted(set(listed["constants"]) - set(live_const)))
    print(name, "classes", live_cls, sorted(listed["classes"].keys()))

f = mods["spotpear"]["functions"]
print("set_pwm", f["set_pwm"])
print("require_api", f["require_api"])
print("radio_config", f["radio_config"], "radio_on", f["radio_on"]["params"])
print("draw_line", [p["name"] for p in f["draw_line"]["params"]], f["draw_line"]["required"], f["draw_line"]["params"][4]["default"])
print("board probe", mods["spotpear_board"]["functions"]["probe"], "api", mods["spotpear_board"]["functions"]["api"])
print("constants start", mods["spotpear"]["constants"][:3], "API_VERSION listed", "API_VERSION" in mods["spotpear"]["constants"])
# S3 driver modules: classes with their methods
cst = mods["cst820"]["classes"]["CST820"]
print("cst820", sorted(cst["functions"].keys()), [p["name"] for p in cst["functions"]["__init__"]["params"]][:2], cst["functions"]["__init__"]["required"], cst["constants"])
print("button", mods["button"]["classes"]["Button"]["functions"]["start"], "power", sorted(mods["power"]["functions"]))
print("ota", sorted(mods["ota"]["functions"]), "led", sorted(mods["led"]["functions"]))
