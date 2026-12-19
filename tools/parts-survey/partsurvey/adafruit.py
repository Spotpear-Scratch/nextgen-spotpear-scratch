"""The Adafruit CircuitPython bundle (the "py" source release, unpacked): one record per library.

Reads files only: `ast.parse` for the imports and the module docstring, regular expressions for addresses and
buses, `tomllib` for each library's `pyproject.toml`. Nothing of the bundle is imported or run.

A library's tier says what it needs beyond the buses MicroPython also has, following its imports through the
other bundle libraries (an import inside `try: ... except ImportError` or `if TYPE_CHECKING:` is optional and
does not count):
  portable                 busio / digitalio / time / struct and pure-Python bundle helpers only
  displayio                CircuitPython's display stack (displayio, fourwire, terminalio, ...)
  ble                      CircuitPython's Bluetooth (_bleio)
  audio                    CircuitPython's audio modules
  chip-specific            one microcontroller's hardware (rp2pio, espcamera, usb_host, ...)
  network                  sockets, wifi, ssl
  pulse                    pulseio / rotaryio / countio / touchio / neopixel_write / ... (other APIs in MicroPython)
  linux                    desktop Python (PIL, numpy, serial)
"""
import ast
import os
import re
import tomllib
import warnings

from . import common

TIER_GROUPS = (
    ("displayio", {"displayio", "fourwire", "busdisplay", "terminalio", "epaperdisplay", "i2cdisplaybus", "fontio",
                   "vectorio", "bitmaptools", "framebufferio", "tilepalettemapper", "mipidsi", "bitmapfilter",
                   "paralleldisplaybus", "dotclockframebuffer", "picodvi", "rgbmatrix"}),
    ("audio", {"audiocore", "audioio", "audiobusio", "audiopwmio", "audiomixer", "audiomp3", "synthio",
               "audiofilters", "audiodelays"}),
    ("chip-specific", {"rp2pio", "espcamera", "imagecapture", "floppyio", "canio", "alarm", "espidf", "mipicsi",
                       "_pixelmap", "jpegio", "is31fl3741", "usb", "usb_hid", "usb_midi", "aesio", "memorymap",
                       "espnow", "espulp", "nvm", "watchdog", "sdioio", "frequencyio", "_eve"}),
    ("linux", {"PIL", "numpy", "serial", "termios", "platform", "pyasn1", "rsa", "calendar", "secrets",
               "subprocess", "threading", "fcntl", "smbus", "smbus2", "spidev", "RPi"}),
    ("ble", {"_bleio"}),
    ("network", {"wifi", "socketpool", "ssl", "socket", "_airlift", "select", "ipaddress", "mdns"}),
    ("pulse", {"pulseio", "rotaryio", "countio", "touchio", "onewireio", "keypad", "neopixel_write", "rtc",
               "sdcardio", "storage", "supervisor", "ulab", "pwmio_counter"}),
)
TIER_ORDER = ("portable",) + tuple(name for name, _ in TIER_GROUPS)
# What a tier means for MicroPython, as a reason in the listing.
TIER_REASONS = {
    "displayio": "needs CircuitPython's displayio display stack, which MicroPython does not have",
    "ble": "needs CircuitPython's Bluetooth (_bleio)",
    "audio": "needs CircuitPython's audio modules",
    "chip-specific": "needs one microcontroller's own hardware (PIO, camera, USB host or similar)",
    "network": "needs CircuitPython's network stack (sockets, wifi)",
    "pulse": "needs CircuitPython's pulse, counter or pixel modules (pulseio, rotaryio, neopixel_write, ...), "
             "which MicroPython offers differently",
    "linux": "runs on Linux or desktop Python only",
}

_OPTIONAL_HANDLERS = {"ImportError", "ModuleNotFoundError", "Exception", "NotImplementedError", "AttributeError"}


def _handler_names(handler):
    t = handler.type
    if t is None:
        return {"Exception"}
    if isinstance(t, ast.Tuple):
        return {getattr(e, "id", "") for e in t.elts}
    return {getattr(t, "id", "")}


def _imports_of(tree):
    """(required, optional) top-level module names imported by a module."""
    required, optional = set(), set()

    def visit(node, is_optional):
        if isinstance(node, ast.Import):
            (optional if is_optional else required).update(a.name.split(".")[0] for a in node.names)
            return
        if isinstance(node, ast.ImportFrom):
            if node.module and node.level == 0:
                (optional if is_optional else required).add(node.module.split(".")[0])
            return
        if isinstance(node, ast.Try) or type(node).__name__ == "TryStar":
            catches = set().union(*(_handler_names(h) for h in node.handlers)) if node.handlers else set()
            body_optional = is_optional or bool(catches & _OPTIONAL_HANDLERS)
            for child in node.body:
                visit(child, body_optional)
            for child in node.handlers + node.orelse + node.finalbody:
                visit(child, is_optional)
            return
        if isinstance(node, ast.If):
            test = ast.unparse(node.test)
            for child in node.body:
                visit(child, is_optional or "TYPE_CHECKING" in test)
            for child in node.orelse:
                visit(child, is_optional)
            return
        for child in ast.iter_child_nodes(node):
            visit(child, is_optional)

    visit(tree, False)
    return required, optional - required


def _bus_of(source, imports):
    bus = set()
    if re.search(r"\bI2CDevice\b|i2c_device|busio\.I2C\b|\bself\.i2c\b|\bi2c_bus\b|\bi2c\s*[:,)]", source):
        bus.add("i2c")
    if re.search(r"\bSPIDevice\b|spi_device|busio\.SPI\b|\bspi\s*[:,)]", source):
        bus.add("spi")
    if re.search(r"busio\.UART\b|\buart\s*[:,)]|\bself\._?uart\b", source):
        bus.add("uart")
    if "adafruit_onewire" in imports or re.search(r"\bOneWire\b", source):
        bus.add("onewire")
    if "digitalio" in imports:
        bus.add("gpio")
    if "pwmio" in imports:
        bus.add("pwm")
    if "analogio" in imports:
        bus.add("adc")
    if "audiobusio" in imports or re.search(r"\bI2SOut\b", source):
        bus.add("i2s")
    return sorted(bus, key=common.BUSES.index)


def _docstring_parts(tree, module):
    """(title, summary) from a module docstring. The title is what follows the module name on its first line
    ("`adafruit_bme280` - Adafruit BME280 - Temperature, Humidity & Barometic Pressure Sensor" gives "Temperature,
    Humidity & Barometic Pressure Sensor"); the summary is the first paragraph after the title and its underline."""
    doc = ast.get_docstring(tree) or ""
    lines = doc.strip().splitlines()
    first = lines[0] if lines else ""
    first = re.sub(r"^(?::mod:)?`?\s*[\w.]+`?\s*[-–=:]*\s*", "", first) if module.split(".")[0] in first or \
        first.startswith((":mod:", "`")) else first
    parts = [p.strip() for p in re.split(r"\s+[-–]\s+", first) if p.strip()]
    title = parts[-1] if parts else ""
    rest = lines[1:]
    while rest and (not rest[0].strip() or set(rest[0].strip()) <= set("=-~*")):
        rest = rest[1:]
    summary = []
    for line in rest:
        s = line.strip()
        if not s or s.startswith(("*", ":", "..", "Author", "Implementation")):
            break
        summary.append(s)
    return title, " ".join(summary)


def _versions(bundle):
    """Library repository URL and release tag by lower-case repository name, from VERSIONS.txt."""
    out = {}
    path = os.path.join(bundle, "VERSIONS.txt")
    if not os.path.exists(path):
        return out
    for line in open(path, encoding="utf-8"):
        m = re.match(r"(https://github\.com/[^/]+/([^/\s]+))/releases/tag/(\S+)", line.strip())
        if m:
            out[m.group(2).lower()] = (m.group(1), m.group(3))
    return out


def _requirement_names(path):
    """The package names of a requirements.txt (comments, versions and markers dropped)."""
    names = []
    if not os.path.exists(path):
        return names
    for line in open(path, encoding="utf-8"):
        line = line.split("#")[0].strip()
        if line:
            names.append(re.split(r"[<>=!~;\[\s]", line)[0].lower())
    return names


def read_bundle(bundle):
    """Every library of an unpacked bundle source release, by module name.

    Returns {module: {"module", "url", "version", "pypi", "description", "pyKeywords", "docTitle", "docSummary",
    "docFile", "licence", "lines", "imports", "optional", "requires", "addresses", "bus"}} with `requires` the
    PyPI names of its requirements and `docFile` the file (below lib/, as in the library's repository) whose
    module docstring gave docTitle and docSummary.
    """
    lib = os.path.join(bundle, "lib")
    versions = _versions(bundle)
    libs = {}
    for name in sorted(os.listdir(lib)):
        path = os.path.join(lib, name)
        module = name[:-3] if name.endswith(".py") else name
        if name.startswith((".", "_")) or not (name.endswith(".py") or os.path.isdir(path)):
            continue
        files = [path] if name.endswith(".py") else sorted(
            os.path.join(d, f) for d, _, fs in os.walk(path) for f in fs if f.endswith(".py"))
        required, optional, lines, sources, title, summary, doc_file = set(), set(), 0, [], "", "", ""
        for f in files:
            text = open(f, encoding="utf-8", errors="replace").read()
            lines += text.count("\n")
            sources.append(text)
            try:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")  # invalid escapes in the libraries' own strings
                    tree = ast.parse(text)
            except SyntaxError:
                continue
            req, opt = _imports_of(tree)
            required |= req
            optional |= opt
            if not (title or summary):
                title, summary = _docstring_parts(tree, module)
                if title or summary:
                    doc_file = os.path.relpath(f, lib)
        source = "\n".join(sources)
        meta = {}
        pyproject = os.path.join(bundle, "requirements", module, "pyproject.toml")
        if os.path.exists(pyproject):
            with open(pyproject, "rb") as fh:
                meta = tomllib.load(fh).get("project", {})
        homepage = (meta.get("urls") or {}).get("Homepage", "").rstrip("/").removesuffix(".git")
        repo_name = homepage.rstrip("/").rsplit("/", 1)[-1] if homepage else ""
        url, version = versions.get(repo_name.lower(), (homepage, ""))
        if not url:
            url = f"https://github.com/adafruit/Adafruit_CircuitPython_{module.removeprefix('adafruit_').upper()}"
        licence = meta.get("license") or ""
        if isinstance(licence, dict):
            licence = licence.get("text", "")
        spdx = re.search(r"SPDX-License-Identifier:\s*([\w.\-+]+)", source)
        libs[module] = {
            "module": module,
            "url": url,
            "version": version,
            "pypi": (meta.get("name") or "").lower(),
            "description": " ".join((meta.get("description") or "").split()),
            "pyKeywords": [k for k in meta.get("keywords", []) if isinstance(k, str)],
            "docTitle": title,
            "docSummary": summary,
            "docFile": doc_file,
            "licence": licence or (spdx.group(1) if spdx else "MIT"),
            "lines": lines,
            "imports": sorted(required - {module}),
            "optional": sorted(optional - {module}),
            "requires": _requirement_names(os.path.join(bundle, "requirements", module, "requirements.txt")),
            "addresses": common.addresses_in_python(source),
            "bus": _bus_of(source, required | optional),
        }
    return libs


def tiers(libs):
    """The tier of every library (module docstring): the first group any of its required imports, followed through
    the other bundle libraries, falls in; "portable" when none does."""
    memo = {}

    def closure(module, seen):
        if module in memo:
            return memo[module]
        seen = seen | {module}
        out = set()
        for m in libs[module]["imports"]:
            if m in libs:
                if m not in seen:
                    out |= closure(m, seen)
            else:
                out.add(m)
        memo[module] = out
        return out

    result = {}
    for module in libs:
        needs = closure(module, frozenset())
        hit = [name for name, group in TIER_GROUPS if needs & group]
        result[module] = hit[0] if hit else "portable"
    return result


def bundle_needs(libs, module):
    """The other bundle libraries a library needs: its requirements that are bundle libraries (by PyPI name) and
    the bundle libraries it imports, sorted."""
    by_pypi = {v["pypi"]: k for k, v in libs.items() if v["pypi"]}
    needs = {by_pypi[r] for r in libs[module]["requires"] if r in by_pypi}
    needs |= {m for m in libs[module]["imports"] if m in libs}
    needs.discard(module)
    return sorted(needs)
