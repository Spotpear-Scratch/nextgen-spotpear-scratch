"""SpotPear Blocks' own parts: `parts/<id>/part.yaml`, the packs they name (`packs/<id>/pack.json`) and the kits
that use them (`kits/<id>/kit.yaml`), all in openblocks/packages/spotpear-boards.

The YAML files are read for their top-level scalar keys and the `i2c` addresses with regular expressions (the
tool needs no YAML library); @spotpear/boards' own validators check the files themselves.
"""
import json
import os
import re

_TOP = re.compile(r"^([a-zA-Z][a-zA-Z0-9]*):\s*(.*?)\s*$")


def _scalar(value):
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
        return value[1:-1]
    return value


def _flow_list(value):
    value = value.strip()
    if value.startswith("[") and value.endswith("]"):
        return [_scalar(v) for v in value[1:-1].split(",") if v.strip()]
    return []


def read_part_yaml(text):
    """The top-level `id`, `name`, `kind`, `category`, `description` and `pack` of a part.yaml, the
    addresses of its `i2c` block (`addresses` and `fixed`), and `supplyMin`: the lowest voltage any of its
    `power-in` pins accepts (the first value of its `needs`), absent when no power pin states one."""
    out, addresses, supplies = {}, [], []
    in_i2c = False
    for line in text.splitlines():
        if line.startswith("#") or not line.strip():
            continue
        m = re.search(r"type:\s*power-in\b[^}]*\bneeds:\s*\[\s*([0-9.]+)", line)
        if m:
            supplies.append(float(m.group(1)))
        if not line.startswith((" ", "\t")):
            in_i2c = False
            m = _TOP.match(line)
            if not m:
                continue
            key, value = m.groups()
            if key == "i2c":
                in_i2c = True
                continue
            if key in ("id", "name", "kind", "category", "description", "pack") and value:
                out[key] = _scalar(value)
        elif in_i2c:
            m = re.match(r"\s+(addresses|fixed):\s*(\[.*\])", line)
            if m:
                addresses += _flow_list(m.group(2))
    out["i2cAddresses"] = ["0x%02X" % int(a, 16) for a in addresses]
    if supplies:
        out["supplyMin"] = min(supplies)
    return out


def read_parts(boards_package):
    """Every bundled part with the boards its packs are for.

    Returns {id: {"id", "name", "kind", "category", "description", "packs", "boards", "i2cAddresses", "bus"}}:
    `packs` are the packs the part names or that a kit using the part brings; `boards` the board ids those
    packs are for ("*" for any); `bus` the buses of the packs' peripherals.
    """
    root = boards_package
    packs = {}
    for name in sorted(os.listdir(os.path.join(root, "packs"))):
        path = os.path.join(root, "packs", name, "pack.json")
        if os.path.exists(path):
            packs[name] = json.load(open(path, encoding="utf-8"))
    kit_packs = {}
    kits_dir = os.path.join(root, "kits")
    for name in sorted(os.listdir(kits_dir)) if os.path.isdir(kits_dir) else []:
        path = os.path.join(kits_dir, name, "kit.yaml")
        if not os.path.exists(path):
            continue
        text = open(path, encoding="utf-8").read()
        kit_pack_ids = []
        for line in text.splitlines():
            m = re.match(r"packs:\s*(\[.*\])", line)
            if m:
                kit_pack_ids = _flow_list(m.group(1))
        for part_id in re.findall(r"^\s+part:\s*([a-z0-9-]+)\s*$", text, re.M):
            kit_packs.setdefault(part_id, []).extend(kit_pack_ids)
    parts = {}
    for name in sorted(os.listdir(os.path.join(root, "parts"))):
        path = os.path.join(root, "parts", name, "part.yaml")
        if not os.path.exists(path):
            continue
        part = read_part_yaml(open(path, encoding="utf-8").read())
        pack_ids = sorted(set(([part["pack"]] if part.get("pack") else []) + kit_packs.get(part["id"], [])))
        boards, bus, fetch = set(), set(), []
        for pack_id in pack_ids:
            pack = packs.get(pack_id, {})
            boards.update(pack.get("boards", []))
            bus.update(p.get("bus") for p in pack.get("peripherals", []) if p.get("bus"))
            for source in (pack.get("fetch") or {}).get("sources", []):
                fetch.append({k: source[k] for k in ("name", "repo", "version", "licence") if k in source})
        part["packs"] = pack_ids
        part["boards"] = sorted(boards)
        part["bus"] = sorted(bus)
        part["fetch"] = fetch
        parts[part["id"]] = part
    return parts
