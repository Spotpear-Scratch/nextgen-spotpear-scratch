# Board identity for the SpotPear S3 LCD 1.28 BOX. The device-link probe runs
#   import spotpear_board; print(spotpear_board.info())
# and parses one JSON line; api() returns the frozen api.json and probe(request) scans buses.
import os
import sys
import json

BOARD = "spotpear-s3-lcd-128-box"
FEATURES = [
    "display-240x240", "touch", "buttons-1", "led", "audio-out", "audio-in", "battery", "sd",
    "pins-7", "gpio", "pwm", "adc", "uart",
    "wifi", "espnow", "ble", "ble-direct", "ota", "bootloader-cmd", "littlefs-vfs", "assets",
]


def version(machine=None):
    """The "(version X)" part of os.uname().machine, or "unknown"."""
    if machine is None:
        machine = _uname()[0]
    i = machine.find("(version ")
    if i < 0:
        return "unknown"
    j = machine.find(")", i)
    return machine[i + 9:j if j > 0 else len(machine)].strip()


def _build_date():
    """YYYY-MM-DD of this image's MicroPython build (os.uname().version "vX.Y.Z on <date>"), or None."""
    u = getattr(os, "uname", None)
    text = u().version if u else ""
    i = text.find(" on ")
    return text[i + 4:i + 14] if i >= 0 and len(text) >= i + 14 else None


def _uname():
    """(machine, release) from os.uname(), or from sys.implementation where uname is missing."""
    u = getattr(os, "uname", None)
    if u is not None:
        u = u()
        return u.machine, u.release
    impl = sys.implementation
    return getattr(impl, "_machine", "unknown"), ".".join(str(x) for x in impl.version[:3])


def info_dict(machine=None, release=None):
    m, r = _uname()
    if machine is None:
        machine = m
    if release is None:
        release = r
    return {
        "board": BOARD,
        "machine": machine,
        "version": version(machine),
        "micropython": release,
        "built": _build_date(),
        "api": api_version(),
        "features": list(FEATURES),
    }


def info(machine=None, release=None):
    return json.dumps(info_dict(machine, release))


def api_version():
    """API_VERSION of spotpear.py, read from the frozen api table (falls back to the module)."""
    try:
        import spotpear_api

        return spotpear_api.API_VERSION
    except ImportError:
        import spotpear

        return spotpear.API_VERSION


def api_lines():
    """The frozen api.json (tools/gen_api.py) as a tuple of string pieces of at most 120 characters,
    in order; join them for the JSON text. They are string constants in flash, so this allocates
    nothing: the editor prints them one per line while a program may be holding the heap, which
    is what made api() fail with MemoryError. Missing on builds made without `make api-<BOARD>`."""
    import spotpear_api

    return spotpear_api.API_JSON


def api():
    """The frozen api.json as one JSON line (the pieces of api_lines() joined): every public
    function, parameter, default and constant of the board modules. Needs a contiguous block the
    size of the text, so prefer api_lines() from a board that is running a program."""
    return "".join(api_lines())


# ---- live peripheral probe -----------------------------------------------------------------------
#
# probe(request) scans only what the request names (JSON string or dict), so a pack's peripheral
# entries drive it and the firmware knows nothing about chips:
#   {"i2c": [{"bus": 0, "sda": 6, "scl": 7, "freq": 100000, "soft": false,
#             "ids": [{"addr": 118, "reg": 208, "len": 1}]}],
#    "onewire": [{"pin": 1}],
#    "sd": false | {"slot": 1, "width": 1, ...machine.SDCard keywords}}
# Result (one JSON line from probe(), a dict from probe_dict()):
#   {"i2c": [{"bus": 0, "addrs": [21, 24, 118], "ids": [{"addr": 118, "reg": 208, "value": [88]}],
#             "error": null}],
#    "onewire": [{"pin": 1, "roms": ["28ff..."], "error": null}],
#    "sd": {"present": false}, "ms": 87}
# Errors are reported per bus / per id, never raised. A bus without "sda"/"scl" is opened on the
# board's default pins (the internal bus); "soft": true uses machine.SoftI2C on any pins.


def _hex(data):
    return "".join("%02x" % b for b in data)


def _probe_i2c(req):
    import machine

    bus = req.get("bus", 0)
    out = {"bus": bus, "addrs": [], "ids": [], "error": None}
    try:
        sda = req.get("sda")
        scl = req.get("scl")
        freq = int(req.get("freq", 100000))
        if req.get("soft"):
            if sda is None or scl is None:
                raise ValueError("soft i2c needs sda and scl")
            i2c = machine.SoftI2C(scl=machine.Pin(scl), sda=machine.Pin(sda), freq=freq)
        elif sda is None or scl is None:
            i2c = machine.I2C(bus, freq=freq)
        else:
            i2c = machine.I2C(bus, scl=machine.Pin(scl), sda=machine.Pin(sda), freq=freq)
        addrs = sorted(int(a) for a in i2c.scan())
        out["addrs"] = addrs
        for ident in req.get("ids", []):
            addr = int(ident.get("addr"))
            entry = {"addr": addr, "reg": ident.get("reg"), "value": None}
            if addr not in addrs:
                entry["error"] = "no device"
            else:
                try:
                    n = int(ident.get("len", 1))
                    reg = ident.get("reg")
                    if reg is None:
                        data = i2c.readfrom(addr, n)
                    else:
                        data = i2c.readfrom_mem(addr, int(reg), n)
                    entry["value"] = list(data)
                except Exception as e:
                    entry["error"] = str(e) or e.__class__.__name__
            out["ids"].append(entry)
    except Exception as e:
        out["error"] = str(e) or e.__class__.__name__
    return out


def _probe_onewire(req):
    import machine

    pin = req.get("pin")
    out = {"pin": pin, "roms": [], "error": None}
    try:
        import onewire

        ow = onewire.OneWire(machine.Pin(int(pin)))
        out["roms"] = [_hex(rom) for rom in ow.scan()]
    except Exception as e:
        out["error"] = str(e) or e.__class__.__name__
    return out


def _probe_sd(req):
    if not req:
        return {"present": False}
    import machine

    try:
        kw = dict(req) if isinstance(req, dict) else {}
        sd = machine.SDCard(**kw)
        size, block = sd.info()[:2]
        return {"present": True, "size": size, "blockSize": block}
    except AttributeError:
        return {"present": False, "error": "no SD card support in this firmware"}
    except Exception as e:
        return {"present": False, "error": str(e) or e.__class__.__name__}


def probe_dict(request):
    import time

    t0 = time.ticks_ms()
    result = {}
    try:
        if isinstance(request, (str, bytes)):
            request = json.loads(request)
        if not isinstance(request, dict):
            raise ValueError("probe request must be a JSON object")
        if "i2c" in request:
            result["i2c"] = [_probe_i2c(r) for r in request["i2c"]]
        if "onewire" in request:
            result["onewire"] = [_probe_onewire(r) for r in request["onewire"]]
        if "sd" in request:
            result["sd"] = _probe_sd(request["sd"])
    except Exception as e:
        result["error"] = str(e) or e.__class__.__name__
    result["ms"] = time.ticks_diff(time.ticks_ms(), t0)
    return result


def probe(request):
    """Scan the buses named in request (see above) and return one JSON line."""
    return json.dumps(probe_dict(request))
