"""From the source records to listing.json: classify each record (helper or hardware; id, name, chips, kind,
category), merge records that are the same chip or product into one entry, decide the entry's status, support
per target and the routes that work today, and write the file sorted and stably formatted
(docs/design-parts-catalogue.md).

Order of the sources, best first: SpotPear's parts, micropython-lib, the Adafruit bundle, MakeCode. A record joins
an entry when it names a chip the entry already has (or an alias the overrides give it), or when the overrides
say so; else it starts an entry of its own. A record that names several separate chips (overrides "attach")
joins or starts one entry per chip.
"""
import json
import re

from . import adafruit as ada
from . import common

SOURCE_ORDER = ("spotpear", "micropython-lib", "adafruit", "makecode")
STATUS_RANK = {s: i for i, s in enumerate(common.STATUSES)}
SUPPORT_RANK = {"yes": 0, "maybe": 1, "no": 2, "unknown": 3}
IMPORT_SUPPORT = {"all": "yes", "some": "maybe", "none": "no"}
# The routes that work today, by source kind: a bundled part is added to the parts list, a MakeCode extension is
# imported. Drivers are no route yet: they need the driver importer.
ROUTE_KINDS = {"spotpear": "part", "makecode": "makecode"}

# A kit (robot, car, set of modules) and an expansion board (the micro:bit plugs into it), from the words of an
# extension's name and description once its owner's and brands' names are taken out ("DFRobot" is no robot).
_KIT = re.compile(r"\b(?:robots?|rover|car|buggy|kits?|humanoid|drone|dog|mousebot|robotic arm)\b|"
                  r"[a-z]bot\b|\bbot[a-z]", re.I)
_EXPANSION = re.compile(r"\b(?:expansion|shield|hat|board|carrier)\b|(?<!micro):bit\b|"
                        r"\bmotor (?:driver|controller)|\bservo (?:driver|controller)", re.I)
# Words that say an extension is about a thing you wire or plug in.
_HARDWARE_WORDS = re.compile(r"\b(?:sensors?|modules?|display|lcd|oled|tft|robot|car|motors?|servos?|board|kit|"
                             r"leds?|neopixels?|shield|camera|rfid|nfc|wi-?fi|mp3|keypad|joystick|gamepad|"
                             r"controller|printer|scale|relay|lora|infrared|ir)\b", re.I)


class Entry:
    def __init__(self, entry_id, curated=None):
        self.id = entry_id
        self.curated = curated or {}
        self.records = []

    def add(self, record):
        if not any(r["source"] == record["source"] for r in self.records):
            self.records.append(record)


class Registry:
    """Entries by id, and the entry each chip key (common.chip_key) and alias belongs to."""

    def __init__(self):
        self.entries = {}
        self.keys = {}
        self.aliases = []  # (compiled pattern, entry id, is a part number), for matching text

    def entry(self, entry_id, curated=None):
        if entry_id not in self.entries:
            self.entries[entry_id] = Entry(entry_id, curated)
        return self.entries[entry_id]

    def register(self, entry_id, names):
        for name in names:
            key = common.chip_key(name)
            if key and key not in self.keys:
                self.keys[key] = entry_id
                if common.looks_like_part_number(key) or name in self.entries[entry_id].curated.get("aliases", []):
                    self.aliases.append((common.alias_regex(name), entry_id, common.looks_like_part_number(key)))

    def place(self, record, names, proposed_id):
        """Puts a record into the entry of the first of its chips already known, else into the entry with its
        proposed id (the same name is the same product), else into a new entry; its chips then belong to that
        entry."""
        matched = [self.keys[k] for k in map(common.chip_key, names) if k in self.keys]
        target = matched[0] if matched else proposed_id
        self.entry(target).add(record)
        self.register(target, names)
        return target

    def find_in_text(self, text, part_numbers_only=False):
        """The ids of the entries whose chip names or aliases appear in text, in order of first appearance; with
        part_numbers_only, only names such as "BME280" count, not words such as "servo"."""
        low = text.lower()
        hits = []
        for pattern, entry_id, part_number in self.aliases:
            if part_numbers_only and not part_number:
                continue
            m = pattern.search(low)
            if m:
                hits.append((m.start(), entry_id))
        out = []
        for _, entry_id in sorted(hits):
            if entry_id not in out:
                out.append(entry_id)
        return out


def _family_chips(stem, keywords):
    """The chips of a library whose name is a family ("ads1x15", "bmp3xx"): the part numbers among its keywords
    that start like the name before its first "x"."""
    m = re.match(r"^([a-z]+[0-9]*[a-z]*?[0-9]*)x", stem)
    if not m or len(m.group(1)) < 3:
        return []
    prefix = common.chip_key(m.group(1))
    out = []
    for word in keywords:
        for token in re.split(r"[\s,/]+", word):
            key = common.chip_key(token)
            if key.startswith(prefix) and key != common.chip_key(stem) and common.looks_like_part_number(token) \
                    and len(key) > len(prefix):
                out.append(token.upper())
    return sorted(set(out))


def _stem_name(stem, family):
    """A library's name for people: BME280, ADS1x15 (the family's "x" kept small)."""
    if not family:
        return stem.upper()
    m = re.match(r"^([a-z]+[0-9]*[a-z]*?[0-9]*)(x.*)$", stem)
    return m.group(1).upper() + m.group(2).replace("X", "x") if m else stem.upper()


def raw_url(repo_url, ref, path):
    """The address of one file of a GitHub repository at a tag or commit, as raw text: what an editor would fetch
    to show a description live. `ref` "HEAD" when the source names no version."""
    repo = re.sub(r"^https://github\.com/", "", repo_url.rstrip("/"))
    return f"https://raw.githubusercontent.com/{repo}/{ref or 'HEAD'}/{path}"


OURS = {"field": "ours"}  # a description written by us (overrides.json): no third-party text


def _support(best, worst):
    return best if SUPPORT_RANK[best] <= SUPPORT_RANK[worst] else worst


# --- the records of each source --------------------------------------------------------------------------------


SPOTPEAR_REPO = "https://github.com/Spotpear-Scratch/nextgen-spotpear-scratch"
SPOTPEAR_PARTS = "openblocks/packages/spotpear-boards/parts"


def spotpear_records(parts, overrides):
    """One record per bundled part: status ready."""
    out = []
    conf = overrides.get("spotpear", {})
    for part_id, part in sorted(parts.items()):
        o = conf.get(part_id, {})
        boards = set(part["boards"])
        esp = any(b == "*" or b.startswith("spotpear-") for b in boards) or not part["packs"]
        mb = "*" in boards or "bbc-microbit" in boards or not part["packs"]
        reasons = []
        if not esp or not mb:
            reasons.append("Its blocks are for the " + ("micro:bit" if mb else "SpotPear ESP32 boards") + " only.")
        # A part none of whose power pins takes 3.3 V needs a supply of its own on the micro:bit (its pins give
        # 3.3 V; the ESP32 boards have a 5 V pin).
        needs_5v = part.get("supplyMin", 0) > 3.6
        if needs_5v and mb:
            reasons.append(f"It needs about {part['supplyMin']:g} V or more: the micro:bit's pins give 3.3 V, so "
                           "it needs a 5 V supply of its own there.")
        fetched = [f"{s['repo']} at {s['version'][:7] if re.fullmatch('[0-9a-f]{40}', s['version']) else s['version']}"
                   f" ({s['licence']})" for s in part.get("fetch", [])]
        if fetched:
            reasons.append("Its driver is fetched from " + " and ".join(fetched) + " when the part is added.")
        reason = " ".join(reasons)
        kind = o.get("kind") or {"passive": "part", "module": "module"}.get(part.get("kind"), "part")
        out.append({
            "id": part_id,
            "names": o.get("chips", []),
            "name": part["name"],
            "chips": o.get("chips", []),
            "kind": kind,
            "category": o.get("category") or part.get("category") or "other",
            "description": part.get("description", ""),
            "descriptionFrom": {"field": "part.yaml",
                                "url": raw_url(SPOTPEAR_REPO, "main", f"{SPOTPEAR_PARTS}/{part_id}/part.yaml")},
            "title": o.get("title", ""),
            "bus": part["bus"] or o.get("bus", []),
            "i2cAddresses": part["i2cAddresses"],
            "status": "ready",
            "part": part_id,
            "pinLevel": bool(o.get("pinLevel")),
            "boards": {"bbc-microbit": ("maybe" if needs_5v else "yes") if mb else "no",
                       "esp32": "yes" if esp else "no"},
            "reason": reason,
            "text": f"{part['name']} {part.get('description', '')}",
            "source": {"kind": "spotpear", "part": part_id, "licence": "Apache-2.0",
                       "url": f"{SPOTPEAR_REPO}/tree/main/{SPOTPEAR_PARTS}/{part_id}"},
        })
    return out


def mplib_records(drivers, commit, overrides):
    """One record per micropython-lib driver that is a part (not a bus helper): status driver."""
    out = []
    conf = overrides.get("micropython-lib", {})
    for module, d in sorted(drivers.items()):
        o = conf.get(module, {})
        if o.get("exclude"):
            continue
        chips = o.get("chips") or ([module.upper()] if common.looks_like_part_number(module) else [])
        text = f"{module} {d['description']}"
        out.append({
            "id": o.get("id") or common.slug(module.removeprefix("lora-")),
            "names": chips + o.get("aliases", []),
            "name": o.get("name") or (chips[0] if chips else module),
            "chips": chips,
            "kind": o.get("kind") or ("chip" if chips else "module"),
            "category": o.get("category") or common.categorize(text),
            "description": o.get("description") or d["description"],
            "descriptionFrom": OURS if o.get("description") else {
                "field": "manifest.description",
                "url": raw_url("https://github.com/micropython/micropython-lib", commit, f"{d['path']}/manifest.py")},
            "title": o.get("title", ""),
            "bus": o.get("bus") or d["bus"],
            "i2cAddresses": d["addresses"] if "i2c" in (o.get("bus") or d["bus"]) else [],
            "status": "driver",
            "boards": {"bbc-microbit": "maybe", "esp32": "yes"},
            "reason": f"The MicroPython driver {module} (micropython-lib) runs on the ESP32 boards; the micro:bit's "
                      "MicroPython has no machine.I2C/SPI, so it needs adapting there. No part or blocks yet.",
            "text": text,
            "source": {"kind": "micropython-lib", "module": module, "licence": "MIT",
                       "url": f"https://github.com/micropython/micropython-lib/tree/{commit}/{d['path']}",
                       "lines": d["lines"], **({"needs": d["requires"]} if d["requires"] else {})},
        })
    return out


def adafruit_helpers(libs, tiers, overrides):
    """{module: why} for the bundle libraries that are not parts: the overrides' helper lists, Bluetooth services
    and libraries for Adafruit's own boards."""
    out = {}
    for why, modules in overrides.get("adafruit", {}).get("helpers", {}).items():
        for m in modules:
            out[m] = why
    for module in libs:
        if module.startswith("adafruit_ble") and module not in out:
            out[module] = "Bluetooth service or helper"
    return out


def adafruit_records(libs, tiers, overrides):
    """One record per bundle library that drives a part (or one per chip for the "attach" libraries): status
    driver for the portable tier, else unsupported with the tier's reason."""
    conf = overrides.get("adafruit", {}).get("libraries", {})
    helpers = adafruit_helpers(libs, tiers, overrides)
    out = []
    for module, lib in sorted(libs.items()):
        o = conf.get(module, {})
        if module in helpers and "attach" not in o:  # a helper that drives plain parts may still attach to them
            continue
        stem = re.sub(r"^(?:adafruit_|cedargrove_)", "", module)
        stem = re.sub(r"^displayio_", "", stem)
        family = _family_chips(stem, lib["pyKeywords"] + [lib["description"]])
        if "chips" in o:
            chips = o["chips"]
        elif family:
            chips = family
        elif common.looks_like_part_number(stem):
            chips = [stem.upper()]
        else:
            chips = []
        tier = tiers[module]
        portable = tier == "portable"
        text = " ".join([module, lib["description"], lib["docTitle"], lib["docSummary"], " ".join(lib["pyKeywords"])])
        source = {"kind": "adafruit", "module": module, "licence": lib["licence"] or "MIT", "url": lib["url"],
                  "tier": tier, "needs": ada.bundle_needs(libs, module), "lines": lib["lines"]}
        if lib["version"]:
            source["version"] = lib["version"]
        size_note = " It is large for the micro:bit's memory." if lib["lines"] > 1200 else ""
        reason = (f"The CircuitPython driver {module} uses only buses MicroPython has; it needs the driver importer "
                  f"(a busio/adafruit_bus_device layer) before it is a part.{size_note}") if portable else \
            f"The CircuitPython driver {module} {ada.TIER_REASONS[tier]}."
        description = lib["description"]
        pyproject = {"field": "pyproject.description", "url": raw_url(lib["url"], lib["version"], "pyproject.toml")}
        docstring = {"field": "docstring", "url": raw_url(lib["url"], lib["version"], lib["docFile"])}
        origin = pyproject
        if lib["docSummary"] and common.chip_key(lib["docSummary"][:40]) not in common.chip_key(description):
            summary = common.sentences(lib["docSummary"], 2, 240)
            if summary and summary.lower().rstrip(".") not in description.lower():
                if description:
                    description = f"{description.rstrip('.')}. {summary}"
                    origin = {**pyproject, "also": [docstring]}
                else:
                    description, origin = summary, docstring
        base = {
            "kind": o.get("kind") or ("chip" if chips else "module"),
            "category": o.get("category") or common.categorize(text),
            "description": description,
            "descriptionFrom": origin,
            "title": o.get("title", ""),
            "bus": o.get("bus") or lib["bus"],
            "status": "driver" if portable else "unsupported",
            "boards": {"bbc-microbit": "maybe", "esp32": "maybe"} if portable else {"bbc-microbit": "no", "esp32": "no"},
            "reason": reason,
            "text": text,
            "source": source,
        }
        base["i2cAddresses"] = lib["addresses"] if "i2c" in base["bus"] else []
        if "attach" in o:
            for chip in o["attach"]:
                out.append({**base, "id": common.slug(chip), "names": [chip], "name": chip, "chips": [chip],
                            "kind": "chip", "title": o.get("title", ""), "i2cAddresses": []})
            continue
        out.append({**base, "id": o.get("id") or common.slug(stem), "names": chips + o.get("aliases", []),
                    "name": o.get("name") or (chips[0] if len(chips) == 1 else _stem_name(stem, len(chips) > 1)),
                    "chips": chips})
    return out


def _brand(owner, overrides):
    return overrides.get("makecode", {}).get("brands", {}).get(owner.lower(), owner)


def _product_name(ext, overrides):
    owner = ext["repo"].split("/")[0]
    brand = _brand(owner, overrides)
    name = re.sub(r"^(?:pxt|makecode|microbit)[-_ ]+|[-_ ]+(?:pxt|makecode|microbit)$", "", ext["name"], flags=re.I)
    name = re.sub(r"[-_]+", " ", name).strip()
    if name.islower():
        name = " ".join(w[:1].upper() + w[1:] for w in name.split())
    if common.chip_key(brand) and common.chip_key(brand) in common.chip_key(name):
        return name
    return f"{brand} {name}".strip()


def makecode_dedupe(extensions, brands=()):
    """Forks: extensions with the same pxt.json name and description as another are folded into one, keeping the
    approved one, then the one whose import went best, then the first by name. Returns (kept, {fork: kept})."""
    groups = {}
    for repo, ext in extensions.items():
        key = (ext["name"].lower().strip(), ext["description"].lower().strip())
        groups.setdefault(key, []).append(ext)
    rank = {"valid": 0, "no blocks": 1, "invalid": 2, "not imported": 3, "crash": 4, "missing": 5}
    kept, forks = {}, {}
    for members in groups.values():
        members.sort(key=lambda e: (not e["approved"], e["repo"].split("/")[0].lower() not in brands,
                                    rank.get(e["outcome"], 9), -e["blocks"], e["repo"].lower()))
        kept[members[0]["repo"]] = members[0]
        for other in members[1:]:
            forks[other["repo"]] = members[0]["repo"]
    return kept, forks


def _without_brands(text, ext, overrides):
    """An extension's text without its owner's name and the brand names (so "DFRobot" or "ALSRobot" do not read
    as robots)."""
    names = {ext["repo"].split("/")[0]} | {b for b in overrides.get("makecode", {}).get("brands", {}).values() if b}
    for name in sorted(names, key=len, reverse=True):
        text = re.sub(re.escape(name), " ", text, flags=re.I)
    return text


def makecode_classify(ext, registry, overrides):
    """What a MakeCode extension is: ("software", why), ("join", entry id) for an extension that drives one
    chip we know, or ("own", kind) for a product of its own (kit, expansion board or module).

    Approved extensions are products unless Microsoft tags them Software, the overrides exclude them or they show
    no sign of hardware. The others (found by code search) join a chip they name, or are listed only when the
    overrides include them ("makecode.include"): many are forks, tests and copies."""
    mc = overrides.get("makecode", {})
    repo = ext["repo"].lower()
    conf = mc.get("extensions", {}).get(repo, {})
    for why, repos in mc.get("exclude", {}).items():
        if repo in (r.lower() for r in repos):
            return "software", why
    if conf.get("join"):
        return "join", conf["join"]
    if conf.get("kind"):
        return "own", conf["kind"]
    if "Software" in ext["tags"]:
        return "software", "tagged Software by Microsoft"
    included = repo in (r.lower() for r in mc.get("include", []))
    plain = f"{ext['repo'].split('/')[1]} {ext['name']} {ext['description']}"
    text = _without_brands(plain, ext, overrides)
    if not ext["hardware"] and not ext["tags"] and not _HARDWARE_WORDS.search(text):
        return "software", "no sign of hardware (no pins, buses, serial or LED strips)"
    kit = bool(_KIT.search(text))
    expansion = bool(_EXPANSION.search(text))
    found = registry.find_in_text(plain)
    own_name = f"{ext['repo'].split('/')[1]} {ext['name']}"
    named = registry.find_in_text(own_name, part_numbers_only=True)
    if len(found) == 1 and (not kit and not expansion or named == found):
        return "join", found[0]
    if not ext["approved"] and not included:
        return "software", "not approved by Microsoft and not confirmed as a product (fork, test or copy)"
    if kit:
        return "own", "kit"
    if expansion:
        return "own", "expansion"
    if ext["tags"] == ["Robotics"]:
        return "own", "kit"
    return "own", "module"


def makecode_records(extensions, registry, overrides, readme_used=()):
    """One record per MakeCode extension that drives hardware; software extensions are counted, not listed.
    Returns (records, {"software": {repo: why}})."""
    conf_all = overrides.get("makecode", {}).get("extensions", {})
    tag_category = {"Science": "sensors", "Robotics": "kits", "Lights and Display": "displays", "Gaming": "input",
                    "Networking": "communication"}
    records, software = [], {}
    for repo, ext in sorted(extensions.items(), key=lambda kv: kv[0].lower()):
        what, detail = makecode_classify(ext, registry, overrides)
        if what == "software":
            software[repo] = detail
            continue
        o = conf_all.get(repo.lower(), {})
        targets = ext["targets"]
        cpp = {}
        boards = {t: IMPORT_SUPPORT[targets[t]] for t in common.TARGETS}
        notes = []
        if ext["native"] and ext["cpp"].get("bbc-microbit") not in (None, "linked") and boards["bbc-microbit"] == "yes":
            boards["bbc-microbit"] = "maybe"
            notes.append("its C++ did not build for the micro:bit in the C++ coverage snapshot")
        if ext["native"] and boards["esp32"] == "no" and ext["esp32OnlyNative"] and ext["cpp"].get("esp32") == "linked":
            boards["esp32"] = "maybe"
            notes.append("its C++ builds for the ESP32 (C++ coverage snapshot), so its blocks work once "
                         "the native module is built on import")
        if ext["native"]:
            cpp = {t: ext["cpp"].get(t) or "unknown" for t in common.TARGETS}
        if what == "own" and detail in ("kit", "expansion") and boards["esp32"] == "yes":
            boards["esp32"] = "maybe"
            notes.append("it is made for the micro:bit's edge connector, so an ESP32 board has to be wired to it")
        valid = ext["outcome"] == "valid"
        if valid:
            reason = f"Import the MakeCode extension {repo}: {ext['blocks']} blocks"
            parts = []
            for t, label in (("bbc-microbit", "micro:bit"), ("esp32", "ESP32")):
                parts.append(f"{label}: {targets[t]}")
            reason += " (" + ", ".join(parts) + " work)."
        elif ext["outcome"] == "no blocks":
            reason = f"The MakeCode extension {repo} imports without any blocks."
        else:
            reason = f"The MakeCode extension {repo} could not be imported: {ext['error'] or ext['outcome']}"
        if notes:
            reason += " Note: " + "; ".join(notes) + "."
        source = {"kind": "makecode", "repo": repo, "licence": ext["licence"] or "unstated",
                  "approved": ext["approved"], "url": f"https://github.com/{repo}"}
        if ext["tags"]:
            source["tags"] = ext["tags"]
        if ext["commit"]:
            source["commit"] = ext["commit"]
        source["import"] = {"outcome": ext["outcome"], "blocks": ext["blocks"],
                            "bbc-microbit": targets["bbc-microbit"], "esp32": targets["esp32"]}
        if cpp:
            source["cpp"] = cpp
        text = f"{repo} {ext['name']} {ext['description']}"
        record = {
            "description": o.get("description") or ext["description"],
            "descriptionFrom": OURS if o.get("description") else {
                "field": ext["descriptionField"] or "pxt.description",
                "url": raw_url(f"https://github.com/{repo}", ext["commit"],
                               "README.md" if ext["descriptionField"] == "readme" else "pxt.json")},
            "status": "makecode" if valid else "unsupported",
            "boards": boards if valid else {"bbc-microbit": "no", "esp32": "no"},
            "reason": reason,
            "text": text,
            "bus": [],
            "i2cAddresses": ext["addresses"],
            "source": source,
        }
        if what == "join":
            record.update({"join": detail, "names": [], "id": detail, "name": "", "chips": [], "kind": "",
                           "category": "", "title": ""})
        else:
            kind = detail
            if kind == "kit":
                category = "kits"
            elif kind == "expansion":
                category = "expansion"
            else:
                category = common.categorize(text, tag_category.get((ext["tags"] or [""])[0], "other"))
            name = o.get("name") or _product_name(ext, overrides)
            record.update({
                "id": o.get("id") or common.slug(name),
                "names": o.get("aliases", []),
                "name": name,
                "chips": o.get("chips", []),
                "kind": kind,
                "category": o.get("category") or category,
                "title": o.get("title", ""),
            })
        records.append(record)
    return records, {"software": software}


# --- merging and output ----------------------------------------------------------------------------------------


def _best(values, rank):
    return min(values, key=lambda v: rank[v]) if values else None


def routes_of(records):
    """The routes that work today among an entry's sources (in the entry's source order): a bundled part on the
    targets it is for, and each MakeCode extension that imports with blocks working on a target (its record's
    answer there is yes or maybe). Whatever the entry's status: a driver entry may have a MakeCode route."""
    out = []
    for i, r in enumerate(records):
        kind = ROUTE_KINDS.get(r["source"]["kind"])
        if not kind or r["status"] not in ("ready", "makecode"):
            continue
        targets = [t for t in common.TARGETS if r["boards"][t] in ("yes", "maybe")]
        if targets:
            out.append({"kind": kind, "source": i, "targets": targets})
    return out


def _capped(record, cap):
    """A bundled part's record with its answer per target capped by the curated one (a part that needs 5 V on a
    board without a 5 V pin)."""
    if record["source"]["kind"] != "spotpear" or not cap:
        return record
    boards = {t: max(record["boards"][t], cap.get(t, record["boards"][t]), key=SUPPORT_RANK.get)
              for t in common.TARGETS}
    return {**record, "boards": boards}


def finish_entry(entry, overrides):
    """The listing's entry for an Entry: fields from its best record (by source order), curated fields on top.

    A curated entry that no source covers is listed as unsupported, with no sources, when the overrides give its
    reason, and as pins when they also say the board's own pin blocks drive it (`pinLevel`); `boards` is then its
    answer per target. A pin-level entry ranks pins above driver, makecode and unsupported whatever its sources,
    and is ready once a bundled part exists, its curated `boards` capping that part's answer."""
    cur = entry.curated
    records = sorted((_capped(r, cur.get("boards")) for r in entry.records),
                     key=lambda r: (SOURCE_ORDER.index(r["source"]["kind"]),
                                    r["source"].get("module") or r["source"].get("repo") or
                                    r["source"].get("part") or ""))
    if not records and not cur.get("reason"):
        raise ValueError(f"entry {entry.id}: no source covers it and the overrides give no reason")
    own = [r for r in records if r.get("name")]  # records that describe the entry (not only "join" it)
    lead = own[0] if own else (records[0] if records else {})
    status = _best([r["status"] for r in records], STATUS_RANK) or "unsupported"
    pin_level = bool(cur.get("pinLevel")) or any(r.get("pinLevel") for r in records if r["status"] == "ready")
    if pin_level and STATUS_RANK[status] > STATUS_RANK["pins"]:
        status = "pins"
    if status == "pins" and not cur.get("reason"):
        raise ValueError(f"entry {entry.id}: a pins entry needs a reason in the overrides")
    boards = {}
    for t in common.TARGETS:
        boards[t] = _best([r["boards"][t] for r in records], SUPPORT_RANK) or cur.get("boards", {}).get(t, "no")
    chips = []
    for r in records:
        for c in r.get("chips", []):
            if common.chip_key(c) not in map(common.chip_key, chips):
                chips.append(c)
    if "chips" in cur:
        chips = cur["chips"]
    bus = sorted({b for r in records for b in r.get("bus", [])} | set(cur.get("bus", [])), key=common.BUSES.index)
    addresses = set()
    for kind in SOURCE_ORDER:
        found = {a for r in records if r["source"]["kind"] == kind for a in r.get("i2cAddresses", [])}
        if found and not addresses:
            addresses = found
    if "i2cAddresses" in cur:
        addresses = set(cur["i2cAddresses"])
    if addresses and "i2c" not in bus:
        bus = sorted(set(bus) | {"i2c"}, key=common.BUSES.index)
    origin = None
    if cur.get("description"):
        description, origin = cur["description"], dict(OURS)
    else:
        told = next((r for r in own if r.get("description")), None) or \
            next((r for r in records if r.get("description")), None)
        description = told["description"] if told else ""
        if told:
            origin = dict(told["descriptionFrom"])
            if origin["field"] != "ours":
                origin = {"source": records.index(told), **origin}
    description = common.sentences(description, 3, 400)
    name = cur.get("name") or lead.get("name") or entry.id
    text = " ".join([name, description] + [r["text"] for r in records])
    keywords = sorted(set(common.keywords_of(text)) | set(cur.get("keywords", [])))
    category = cur.get("category") or lead.get("category") or common.categorize(text)
    kind = cur.get("kind") or lead.get("kind") or "module"
    # Titles are ours: written in the overrides, or made from the category, kind and search words.
    title = cur.get("title") or next((r["title"] for r in own if r.get("title")), "") or \
        common.generated_title(category, kind, keywords)
    reasons = []
    for r in records:
        if r["status"] == status and r["reason"] and r["reason"] not in reasons:
            reasons.append(r["reason"])
    out = {
        "id": entry.id,
        "name": name,
        "title": title,
        "description": description,
        **({"descriptionFrom": origin} if description and origin else {}),
        "category": category,
        "kind": kind,
        "chips": chips,
        "bus": bus,
        "i2cAddresses": ["0x%02X" % v for v in sorted(int(a, 16) for a in addresses)],
        "keywords": keywords,
        "status": status,
    }
    if status == "ready":
        out["part"] = next(r["part"] for r in records if r["status"] == "ready")
    if pin_level:
        out["pinLevel"] = True
    out["boards"] = boards
    reason = cur.get("reason") or " ".join(reasons[:3])
    if reason:
        out["reason"] = reason
    out["sources"] = [r["source"] for r in records]
    out["routes"] = routes_of(records)
    return out


def build(spotpear_parts, mplib_drivers, mplib_commit, adafruit_libs, adafruit_tiers, makecode_extensions,
          overrides):
    """All entries, sorted by id, and statistics about what was read and left out."""
    registry = Registry()
    for entry_id, cur in sorted(overrides.get("entries", {}).items()):
        registry.entry(entry_id, cur)
        registry.register(entry_id, cur.get("aliases") or cur.get("chips", []))
    families = overrides.get("chipFamilies", {})

    def names_with_families(names):
        out = list(names)
        for n in names:
            out += families.get(common.chip_key(n), [])
        return out

    stats = {}
    groups = [
        ("spotpear", spotpear_records(spotpear_parts, overrides)),
        ("micropython-lib", mplib_records(mplib_drivers, mplib_commit, overrides)),
        ("adafruit", adafruit_records(adafruit_libs, adafruit_tiers, overrides)),
    ]
    for kind, records in groups:
        for r in records:
            if r["id"] in registry.entries and registry.entries[r["id"]].curated:
                registry.entry(r["id"]).add(r)
                registry.register(r["id"], names_with_families(r["names"]))
            else:
                registry.place(r, names_with_families(r["names"]), r["id"])
        stats[kind] = len(records)
    stats["adafruit helpers"] = len(adafruit_helpers(adafruit_libs, adafruit_tiers, overrides))
    kept, forks = makecode_dedupe(makecode_extensions, set(overrides.get("makecode", {}).get("brands", {})))
    mc_records, mc_left = makecode_records(kept, registry, overrides)
    for r in mc_records:  # products first, so that an extension may join another extension's product
        if r.get("join"):
            continue
        if r["id"] in registry.entries and registry.entries[r["id"]].curated:
            registry.entry(r["id"]).add(r)
        else:
            registry.place(r, names_with_families(r["names"] + r["chips"]), r["id"])
    for r in mc_records:
        if r.get("join"):
            if r["join"] not in registry.entries:
                raise ValueError(f"makecode {r['source']['repo']}: joins unknown entry {r['join']}")
            registry.entry(r["join"]).add(r)
    stats["makecode"] = len(mc_records)
    stats["makecode software"] = mc_left["software"]
    stats["makecode forks"] = forks
    entries = [finish_entry(e, overrides) for e in registry.entries.values() if e.records or e.curated]
    entries.sort(key=lambda e: e["id"])
    return entries, stats


def write_listing(path, entries, sources, generated):
    """listing.json: two-space indented JSON with the keys in the design's order and a final newline, so the same
    inputs give the same bytes."""
    doc = {"listing": 1, "generated": generated, "sources": sources, "entries": entries}
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")
