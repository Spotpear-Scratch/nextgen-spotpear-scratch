#!/usr/bin/env python3
"""Append-only check between two api.json files: exit 1 when the new API drops anything.

    tools/check_api_compat.py old.json new.json

Violations (each printed as "FAIL ..."): a module, function, class, method (a class's
`functions`, `__init__` included) or constant that disappeared; a parameter removed or reordered; a default removed; a new parameter without a
default (including a raised `required` count); *args / **kwargs removed; apiVersion that went
backwards or changed major. Warnings ("warn ..."): a changed default, additions without a
minor bump. The report ends with "compatible" or "N violation(s)".
"""
import json
import sys


def _ver(text):
    parts = [int(p) for p in str(text).split(".")]
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts[:3])


def _names(params):
    return [p["name"] for p in params]


def check_signature(where, old, new, out):
    fails = 0
    op, np_ = old.get("params", []), new.get("params", [])
    on, nn = _names(op), _names(np_)
    if nn[:len(on)] != on:
        out.append(f"FAIL {where}: parameters changed from ({', '.join(on)}) to ({', '.join(nn)})")
        return 1
    for o, n in zip(op, np_):
        if "default" in o and "default" not in n:
            out.append(f"FAIL {where}: parameter {o['name']} lost its default {o['default']}")
            fails += 1
        elif "default" in o and o["default"] != n["default"]:
            out.append(f"warn {where}: default of {o['name']} changed {o['default']} -> {n['default']}")
    for n in np_[len(op):]:
        if "default" not in n and not n.get("keywordOnly"):
            out.append(f"FAIL {where}: new parameter {n['name']} has no default")
            fails += 1
    if new.get("required", 0) > old.get("required", 0):
        out.append(f"FAIL {where}: required arguments {old.get('required', 0)} -> {new.get('required', 0)}")
        fails += 1
    for flag in ("varargs", "kwargs"):
        if old.get(flag) and not new.get(flag):
            out.append(f"FAIL {where}: {flag} removed")
            fails += 1
    return fails


def compare(old, new):
    out = []
    fails = 0
    added = 0
    ov, nv = _ver(old.get("apiVersion", "0.0.0")), _ver(new.get("apiVersion", "0.0.0"))
    if nv < ov:
        out.append(f"FAIL apiVersion went backwards: {old.get('apiVersion')} -> {new.get('apiVersion')}")
        fails += 1
    elif nv[0] != ov[0]:
        out.append(f"FAIL apiVersion major changed: {old.get('apiVersion')} -> {new.get('apiVersion')}")
        fails += 1
    if old.get("board") != new.get("board"):
        out.append(f"FAIL board changed: {old.get('board')} -> {new.get('board')}")
        fails += 1
    om, nm = old.get("modules", {}), new.get("modules", {})
    for mod in om:
        if mod not in nm:
            out.append(f"FAIL module {mod} removed")
            fails += 1
            continue
        o, n = om[mod], nm[mod]
        for fn, sig in o.get("functions", {}).items():
            nf = n.get("functions", {}).get(fn)
            if nf is None:
                out.append(f"FAIL {mod}.{fn} removed")
                fails += 1
            else:
                fails += check_signature(f"{mod}.{fn}", sig, nf, out)
        added += len(set(n.get("functions", {})) - set(o.get("functions", {})))
        for cls, oc in o.get("classes", {}).items():
            nc = n.get("classes", {}).get(cls)
            if nc is None:
                out.append(f"FAIL {mod}.{cls} removed")
                fails += 1
                continue
            for m, sig in oc.get("functions", {}).items():
                nmeth = nc.get("functions", {}).get(m)
                if nmeth is None:
                    out.append(f"FAIL {mod}.{cls}.{m} removed")
                    fails += 1
                else:
                    fails += check_signature(f"{mod}.{cls}.{m}", sig, nmeth, out)
            added += len(set(nc.get("functions", {})) - set(oc.get("functions", {})))
            for c in oc.get("constants", []):
                if c not in nc.get("constants", []):
                    out.append(f"FAIL {mod}.{cls}.{c} (constant) removed")
                    fails += 1
            added += len(set(nc.get("constants", [])) - set(oc.get("constants", [])))
        added += len(set(n.get("classes", {})) - set(o.get("classes", {})))
        for c in o.get("constants", []):
            if c not in n.get("constants", []):
                out.append(f"FAIL {mod}.{c} (constant) removed")
                fails += 1
        added += len(set(n.get("constants", [])) - set(o.get("constants", [])))
    added += len(set(nm) - set(om))
    if added and nv == ov:
        out.append(f"warn {added} addition(s) but apiVersion still {new.get('apiVersion')}: bump the minor version")
    out.append("compatible" if fails == 0 else f"{fails} violation(s)")
    return fails, out


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 2:
        print(__doc__)
        return 2
    with open(argv[0]) as f:
        old = json.load(f)
    with open(argv[1]) as f:
        new = json.load(f)
    fails, lines = compare(old, new)
    print(f"check_api_compat: {argv[0]} ({old.get('apiVersion')}) -> {argv[1]} ({new.get('apiVersion')})")
    for line in lines:
        print("  " + line)
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
