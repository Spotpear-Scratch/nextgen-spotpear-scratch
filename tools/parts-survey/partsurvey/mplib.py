"""micropython-lib (a pinned checkout): the hardware drivers under micropython/drivers and the LoRa radio drivers.

Each driver folder has a `manifest.py` whose `metadata(description=..., version=...)` and `module(...)` /
`package(...)` calls are read with `ast.parse` (never run); the driver's own files are read for addresses and
buses.
"""
import ast
import os
import re

from . import common

# The folders that hold hardware drivers. lora/lora is the modem-independent base, lora-sync and lora-async are
# the programming interfaces: helpers, not parts.
DRIVER_ROOTS = ("micropython/drivers", "micropython/lora")
LORA_HELPERS = {"lora", "lora-sync", "lora-async"}


def _manifest(path):
    """(description, version, files) from a manifest.py: the metadata() keywords and the module() / package()
    names."""
    tree = ast.parse(open(path, encoding="utf-8").read())
    description, version, files = "", "", []
    for node in ast.walk(tree):
        if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Name)):
            continue
        if node.func.id == "metadata":
            for kw in node.keywords:
                if isinstance(kw.value, ast.Constant):
                    if kw.arg == "description":
                        description = kw.value.value
                    elif kw.arg == "version":
                        version = kw.value.value
        elif node.func.id in ("module", "package") and node.args and isinstance(node.args[0], ast.Constant):
            files.append(node.args[0].value)
    return description, version, files


def _bus_of(source):
    bus = set()
    if re.search(r"\bI2C\b|\bi2c\b", source):
        bus.add("i2c")
    if re.search(r"\bSPI\b|\bspi\b", source):
        bus.add("spi")
    if re.search(r"\bUART\b|\buart\b", source):
        bus.add("uart")
    if re.search(r"\bonewire\b|\bOneWire\b", source):
        bus.add("onewire")
    if re.search(r"\bI2S\b", source):
        bus.add("i2s")
    if re.search(r"\bbitstream\b|\bdht_readinto\b|\bPin\(", source):
        bus.add("gpio")
    return sorted(bus, key=common.BUSES.index)


def read_checkout(root):
    """Every driver of a micropython-lib checkout, by module name.

    Returns {module: {"module", "path", "description", "version", "lines", "addresses", "bus", "requires"}};
    `path` is the driver's folder relative to the checkout.
    """
    drivers = {}
    for base in DRIVER_ROOTS:
        top = os.path.join(root, base)
        for folder, _, names in sorted(os.walk(top)):
            inner = "/" + os.path.relpath(folder, top)  # only the folders below the driver root count
            if "manifest.py" not in names or "/examples" in inner or "/tests" in inner:
                continue
            name = os.path.basename(folder)
            if base.endswith("lora") and (name in LORA_HELPERS or not name.startswith("lora-")):
                continue
            description, version, files = _manifest(os.path.join(folder, "manifest.py"))
            sources = []
            for d, _, fs in os.walk(folder):
                inner = "/" + os.path.relpath(d, top)
                if "/examples" in inner or "/tests" in inner:
                    continue
                for f in sorted(fs):
                    if f.endswith(".py") and f != "manifest.py":
                        sources.append(open(os.path.join(d, f), encoding="utf-8", errors="replace").read())
            source = "\n".join(sources)
            requires = re.findall(r'require\("([^"]+)"\)', open(os.path.join(folder, "manifest.py")).read())
            module = name if name.startswith("lora-") else (files[0].removesuffix(".py") if files else name)
            drivers[module] = {
                "module": module,
                "path": os.path.relpath(folder, root),
                "description": description,
                "version": version,
                "lines": source.count("\n"),
                "addresses": common.addresses_in_python(source),
                "bus": _bus_of(source),
                "requires": requires,
            }
    return drivers
