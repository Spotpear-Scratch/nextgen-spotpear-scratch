"""tools/check_api_compat.py: the append-only rules."""
import copy
import json
import os
import subprocess
import sys

import check_api_compat as cac


def fn(params, required=None, varargs=False, kwargs=False):
    ps = []
    for p in params:
        if isinstance(p, tuple):
            ps.append({"name": p[0], "default": p[1]})
        else:
            ps.append({"name": p})
    if required is None:
        required = sum(1 for p in ps if "default" not in p)
    return {"params": ps, "required": required, "varargs": varargs, "kwargs": kwargs}


def base():
    return {"apiVersion": "1.0.0", "board": "b", "generatedFrom": "B", "modules": {
        "spotpear": {"functions": {"set_pin": fn(["n", "level"]), "set_pwm": fn(["n", "duty", ("freq", "1000")]),
                                   "draw": fn(["x"], varargs=True, kwargs=True)},
                     "classes": {"Widget": {"functions": {"__init__": fn(["self", "i2c", ("addr", "0x15")]),
                                                          "read": fn(["self"]), "write": fn(["self", "v", ("n", "1")])},
                                            "constants": ["KIND"]}},
                     "constants": ["API_VERSION", "PIN_MAP"]},
        "power": {"functions": {"reset": fn([])}, "classes": {}, "constants": []}}}


def run(old, new):
    fails, lines = cac.compare(old, new)
    return fails, "\n".join(lines)


def test_identical_is_compatible():
    fails, report = run(base(), base())
    assert fails == 0 and report.endswith("compatible")


def test_additions_are_fine_but_want_a_bump():
    new = base()
    new["modules"]["spotpear"]["functions"]["read_pin"] = fn(["n"])
    new["modules"]["spotpear"]["functions"]["set_pin"]["params"].append({"name": "slow", "default": "False"})
    new["modules"]["spotpear"]["classes"]["Widget"]["functions"]["close"] = fn(["self"])
    new["modules"]["spotpear"]["classes"]["Widget"]["constants"].append("MODE")
    new["modules"]["spotpear"]["constants"].append("NEW")
    new["modules"]["extra"] = {"functions": {}, "classes": {}, "constants": []}
    fails, report = run(base(), new)
    assert fails == 0
    assert "warn 5 addition(s) but apiVersion still 1.0.0" in report  # function, method, 2 constants, module
    new["apiVersion"] = "1.1.0"
    fails, report = run(base(), new)
    assert fails == 0 and "warn" not in report


def test_removed_function_method_class_constant_module():
    new = base()
    del new["modules"]["spotpear"]["functions"]["set_pwm"]
    del new["modules"]["spotpear"]["classes"]["Widget"]["functions"]["read"]
    new["modules"]["spotpear"]["constants"].remove("PIN_MAP")
    del new["modules"]["power"]
    fails, report = run(base(), new)
    assert fails == 4
    assert "FAIL spotpear.set_pwm removed" in report
    assert "FAIL spotpear.Widget.read removed" in report
    assert "FAIL spotpear.PIN_MAP (constant) removed" in report
    assert "FAIL module power removed" in report
    new = base()
    del new["modules"]["spotpear"]["classes"]["Widget"]
    fails, report = run(base(), new)
    assert fails == 1 and "FAIL spotpear.Widget removed" in report


def test_parameter_removed_or_reordered():
    new = base()
    new["modules"]["spotpear"]["functions"]["set_pin"] = fn(["level", "n"])
    fails, report = run(base(), new)
    assert fails == 1 and "FAIL spotpear.set_pin: parameters changed from (n, level) to (level, n)" in report
    new = base()
    new["modules"]["spotpear"]["functions"]["set_pwm"] = fn(["n", "duty"])
    fails, report = run(base(), new)
    assert fails == 1 and "parameters changed from (n, duty, freq) to (n, duty)" in report


def test_default_removed_or_changed():
    new = base()
    new["modules"]["spotpear"]["functions"]["set_pwm"] = fn(["n", "duty", "freq"])
    fails, report = run(base(), new)
    assert "FAIL spotpear.set_pwm: parameter freq lost its default 1000" in report
    assert "required arguments 2 -> 3" in report
    assert fails == 2
    new = base()
    new["modules"]["spotpear"]["functions"]["set_pwm"] = fn(["n", "duty", ("freq", "2000")])
    fails, report = run(base(), new)
    assert fails == 0 and "warn spotpear.set_pwm: default of freq changed 1000 -> 2000" in report


def test_new_parameter_needs_default():
    new = base()
    new["modules"]["spotpear"]["functions"]["set_pin"] = fn(["n", "level", "slow"])
    fails, report = run(base(), new)
    assert "FAIL spotpear.set_pin: new parameter slow has no default" in report
    assert "required arguments 2 -> 3" in report
    new = base()
    new["modules"]["spotpear"]["classes"]["Widget"]["functions"]["write"] = fn(["self", "v", ("n", "1"), "mode"])
    fails, report = run(base(), new)
    assert fails == 2 and "FAIL spotpear.Widget.write: new parameter mode has no default" in report
    new = base()
    new["modules"]["spotpear"]["classes"]["Widget"]["functions"]["__init__"] = fn(["self", "i2c", ("addr", "0x15"), "bus"])
    fails, report = run(base(), new)
    assert fails == 2 and "FAIL spotpear.Widget.__init__: new parameter bus has no default" in report
    new = base()
    new["modules"]["spotpear"]["classes"]["Widget"]["constants"] = []
    fails, report = run(base(), new)
    assert fails == 1 and "FAIL spotpear.Widget.KIND (constant) removed" in report


def test_varargs_kwargs_removed():
    new = base()
    new["modules"]["spotpear"]["functions"]["draw"] = fn(["x"])
    fails, report = run(base(), new)
    assert fails == 2
    assert "FAIL spotpear.draw: varargs removed" in report and "FAIL spotpear.draw: kwargs removed" in report


def test_version_rules():
    new = base()
    new["apiVersion"] = "0.9.0"
    fails, report = run(base(), new)
    assert fails == 1 and "FAIL apiVersion went backwards: 1.0.0 -> 0.9.0" in report
    new["apiVersion"] = "2.0.0"
    fails, report = run(base(), new)
    assert fails == 1 and "FAIL apiVersion major changed: 1.0.0 -> 2.0.0" in report
    new["apiVersion"] = "1.0.1"
    new["board"] = "other"
    fails, report = run(base(), new)
    assert fails == 1 and "FAIL board changed: b -> other" in report


def test_cli_exit_codes(tmp_path):
    old = tmp_path / "old.json"
    new = tmp_path / "new.json"
    old.write_text(json.dumps(base()))
    new.write_text(json.dumps(base()))
    script = os.path.join(os.path.dirname(cac.__file__), "check_api_compat.py")
    r = subprocess.run([sys.executable, script, str(old), str(new)], capture_output=True, text=True)
    assert r.returncode == 0 and "compatible" in r.stdout
    broken = base()
    del broken["modules"]["spotpear"]["functions"]["set_pin"]
    new.write_text(json.dumps(broken))
    r = subprocess.run([sys.executable, script, str(old), str(new)], capture_output=True, text=True)
    assert r.returncode == 1 and "1 violation(s)" in r.stdout and "set_pin removed" in r.stdout
    r = subprocess.run([sys.executable, script], capture_output=True, text=True)
    assert r.returncode == 2
