"""Merging records into entries and the status rules, on small in-memory sources."""
import json
import os
import re

import pytest

from conftest import FIXTURES
from partsurvey import adafruit, listing, mplib

BUNDLE = os.path.join(FIXTURES, "bundle")
OVERRIDES = {"adafruit": {"helpers": {"bus helper": ["adafruit_bus_device", "adafruit_onewire"]}}}


def ext(repo, **kw):
    """A MakeCode extension as makecode.read_survey gives it."""
    out = {"repo": repo, "folder": repo.replace("/", "_"), "approved": True, "tags": ["Science"],
           "name": repo.split("/")[1], "description": "", "descriptionField": "pxt.description", "licence": "MIT", "dependencies": [], "hardware": True,
           "addresses": [], "commit": "0" * 40, "outcome": "valid", "error": "", "blocks": 5, "native": 0,
           "targets": {"bbc-microbit": "all", "esp32": "all"}, "esp32OnlyNative": False, "cpp": {}}
    out.update(kw)
    return out


def part(part_id, **kw):
    out = {"id": part_id, "name": part_id.upper(), "kind": "module", "category": "sensors", "description": "",
           "packs": [], "boards": [], "i2cAddresses": [], "bus": []}
    out.update(kw)
    return out


def run(parts=None, extensions=None, overrides=OVERRIDES, with_sources=True):
    libs = adafruit.read_bundle(BUNDLE) if with_sources else {}
    drivers = mplib.read_checkout(os.path.join(FIXTURES, "micropython-lib")) if with_sources else {}
    entries, stats = listing.build(parts or {}, drivers, "c0ffee", libs, adafruit.tiers(libs),
                                   extensions or {}, overrides)
    return {e["id"]: e for e in entries}, stats


def test_one_entry_per_chip_across_sources():
    entries, _ = run(extensions={"acme/pxt-ts1234": ext("acme/pxt-ts1234", description="Blocks for the TS1234")})
    ts = entries["ts1234"]
    assert [s["kind"] for s in ts["sources"]] == ["micropython-lib", "adafruit", "makecode"]
    assert ts["chips"] == ["TS1234"]
    assert ts["i2cAddresses"] == ["0x48"]
    assert "acme-ts1234" not in entries and "pxt-ts1234" not in entries


def test_titles_are_ours_and_descriptions_say_where_they_come_from():
    exts = {"acme/pxt-ts1234": ext("acme/pxt-ts1234", description="Blocks for the TS1234"),
            "acme/pxt-board": ext("acme/pxt-board", description="", descriptionField="")}
    exts["acme/pxt-board"].update(description="Expansion board with motor ports", descriptionField="readme")
    entries, _ = run(extensions=exts)
    ts = entries["ts1234"]
    assert ts["title"] == "Temperature sensor"
    assert ts["description"].startswith("TS1234 temperature sensor driver")
    assert ts["descriptionFrom"] == {
        "source": 0, "field": "manifest.description",
        "url": "https://raw.githubusercontent.com/micropython/micropython-lib/c0ffee/"
               "micropython/drivers/sensor/ts1234/manifest.py"}
    board = entries["acme-board"]
    assert board["descriptionFrom"]["field"] == "readme"
    assert board["descriptionFrom"]["url"] == f"https://raw.githubusercontent.com/acme/pxt-board/{'0' * 40}/README.md"


def test_adafruit_description_points_at_the_library_release():
    entries, _ = run(overrides=dict(OVERRIDES, **{"micropython-lib": {"ts1234": {"exclude": "test"}}}))
    origin = entries["ts1234"]["descriptionFrom"]
    base = "https://raw.githubusercontent.com/adafruit/Adafruit_CircuitPython_TS1234/1.2.3/"
    assert origin == {"source": 0, "field": "pyproject.description", "url": base + "pyproject.toml",
                      "also": [{"field": "docstring", "url": base + "adafruit_ts1234.py"}]}


def test_a_description_from_the_overrides_is_ours():
    overrides = dict(OVERRIDES, entries={"thermo": {"name": "Thermometer", "aliases": ["TS1234"],
                                                    "description": "Our words."}})
    entries, _ = run(overrides=overrides)
    assert entries["thermo"]["descriptionFrom"] == {"field": "ours"}


def test_status_driver_beats_makecode_and_boards_take_the_best_answer():
    entries, _ = run(extensions={"acme/pxt-ts1234": ext("acme/pxt-ts1234", description="Blocks for the TS1234")})
    ts = entries["ts1234"]
    assert ts["status"] == "driver"
    assert ts["boards"] == {"bbc-microbit": "yes", "esp32": "yes"}  # the MakeCode import works on both
    assert "part" not in ts


def test_ready_needs_a_bundled_part():
    entries, _ = run(parts={"ts1234": part("ts1234", packs=["p"], boards=["bbc-microbit"])})
    ts = entries["ts1234"]
    assert ts["status"] == "ready" and ts["part"] == "ts1234"
    assert ts["boards"]["bbc-microbit"] == "yes"


def test_non_portable_adafruit_library_is_unsupported_with_its_reason():
    entries, _ = run()
    screen = entries["screen"]
    assert screen["status"] == "unsupported"
    assert screen["boards"] == {"bbc-microbit": "no", "esp32": "no"}
    assert "displayio" in screen["reason"]
    assert entries["probe"]["status"] == "unsupported"


def test_makecode_status_follows_the_import():
    exts = {
        "acme/pxt-good-board": ext("acme/pxt-good-board", description="Expansion board with motor ports"),
        "acme/pxt-bad-board": ext("acme/pxt-bad-board", description="Expansion board for servos",
                                  outcome="not imported", error="unsupported syntax", blocks=0),
    }
    entries, _ = run(extensions=exts, with_sources=False)
    good = entries["acme-good-board"]
    bad = entries["acme-bad-board"]
    assert good["status"] == "makecode" and good["kind"] == "expansion"
    assert good["boards"] == {"bbc-microbit": "yes", "esp32": "maybe"}  # made for the edge connector
    assert bad["status"] == "unsupported" and "could not be imported" in bad["reason"]
    assert bad["boards"] == {"bbc-microbit": "no", "esp32": "no"}


def test_kits_get_their_own_entry_even_when_they_name_a_chip():
    exts = {"acme/pxt-robot": ext("acme/pxt-robot", tags=["Robotics"],
                                  description="Robot car kit with a TS1234 sensor")}
    entries, _ = run(extensions=exts)
    assert entries["acme-robot"]["kind"] == "kit" and entries["acme-robot"]["category"] == "kits"
    assert [s["kind"] for s in entries["ts1234"]["sources"]] == ["micropython-lib", "adafruit"]


def test_software_and_unapproved_extensions_are_left_out():
    exts = {
        "acme/pxt-maths": ext("acme/pxt-maths", tags=["Software"], description="More maths blocks"),
        "someone/pxt-copy": ext("someone/pxt-copy", approved=False, tags=[], description="My robot kit"),
    }
    entries, stats = run(extensions=exts, with_sources=False)
    assert entries == {}
    assert set(stats["makecode software"]) == {"acme/pxt-maths", "someone/pxt-copy"}


def test_forks_keep_the_approved_extension():
    exts = {
        "aaa/pxt-thing": ext("aaa/pxt-thing", approved=False, name="thing", description="Thing board"),
        "zzz/pxt-thing": ext("zzz/pxt-thing", approved=True, name="thing", description="Thing board", blocks=1),
    }
    kept, forks = listing.makecode_dedupe(exts)
    assert list(kept) == ["zzz/pxt-thing"] and forks == {"aaa/pxt-thing": "zzz/pxt-thing"}


def test_overrides_join_and_curate():
    overrides = dict(OVERRIDES, entries={"thermo": {"name": "Thermometer", "title": "Temperature sensor",
                                                    "aliases": ["TS1234"], "category": "sensors"}},
                     makecode={"extensions": {"acme/pxt-temp": {"join": "thermo"}}})
    entries, _ = run(extensions={"acme/pxt-temp": ext("acme/pxt-temp", description="Temperature")},
                     overrides=overrides)
    thermo = entries["thermo"]
    assert thermo["name"] == "Thermometer" and thermo["title"] == "Temperature sensor"
    assert [s["kind"] for s in thermo["sources"]] == ["micropython-lib", "adafruit", "makecode"]


def test_same_inputs_give_the_same_entries():
    first = json.dumps(sorted(run()[0].items()), indent=2)
    assert json.dumps(sorted(run()[0].items()), indent=2) == first


def test_generated_is_a_date():
    import survey  # importing the command runs nothing: main() runs only as a script

    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", survey.GENERATED)


def test_a_curated_entry_no_source_covers_is_unsupported_with_its_reason():
    overrides = dict(OVERRIDES, entries={"gx1234": {
        "name": "GX1234", "title": "Gesture sensor", "chips": ["GX1234"], "category": "sensors", "kind": "chip",
        "bus": ["i2c"], "i2cAddresses": ["0x73"], "description": "Our words.", "reason": "No driver yet."}})
    entries, _ = run(overrides=overrides, with_sources=False)
    gx = entries["gx1234"]
    assert gx["status"] == "unsupported" and gx["sources"] == [] and gx["routes"] == []
    assert gx["reason"] == "No driver yet."
    assert gx["boards"] == {"bbc-microbit": "no", "esp32": "no"}
    assert gx["descriptionFrom"] == {"field": "ours"}
    assert gx["i2cAddresses"] == ["0x73"] and gx["bus"] == ["i2c"]


RELAY = {"name": "Relay module", "title": "Relay", "category": "motors", "kind": "module", "bus": ["gpio"],
         "description": "Our words.", "reason": "Needs 5 V.", "pinLevel": True,
         "boards": {"bbc-microbit": "maybe", "esp32": "yes"}}


def test_a_pin_level_part_no_source_covers_is_pins_with_its_curated_boards():
    entries, _ = run(overrides=dict(OVERRIDES, entries={"relay": RELAY}), with_sources=False)
    relay = entries["relay"]
    assert relay["status"] == "pins" and relay["pinLevel"] is True
    assert relay["boards"] == {"bbc-microbit": "maybe", "esp32": "yes"}
    assert relay["sources"] == [] and relay["routes"] == [] and relay["reason"] == "Needs 5 V."
    assert list(relay).index("pinLevel") == list(relay).index("status") + 1


def test_a_pins_entry_needs_a_reason():
    curated = {k: v for k, v in RELAY.items() if k != "reason"}
    with pytest.raises(ValueError, match="relay"):
        run(overrides=dict(OVERRIDES, entries={"relay": curated}), with_sources=False)


def test_pins_beats_driver_and_makecode_and_keeps_the_extension_as_a_route():
    exts = {"acme/pxt-relay": ext("acme/pxt-relay", description="Blocks for a relay module")}
    overrides = dict(OVERRIDES, entries={"relay": dict(RELAY, aliases=["relay"])},
                     makecode={"extensions": {"acme/pxt-relay": {"join": "relay"}}})
    entries, _ = run(extensions=exts, overrides=overrides, with_sources=False)
    relay = entries["relay"]
    assert relay["status"] == "pins" and relay["pinLevel"] is True
    assert relay["routes"] == [{"kind": "makecode", "source": 0, "targets": ["bbc-microbit", "esp32"]}]


def test_a_pin_level_entry_with_a_bundled_part_is_ready_and_its_curated_boards_cap_the_part():
    hc05 = dict(RELAY, boards={"bbc-microbit": "no", "esp32": "yes"})
    entries, _ = run(parts={"relay": part("relay")}, overrides=dict(OVERRIDES, entries={"relay": hc05}),
                     with_sources=False)
    relay = entries["relay"]
    assert relay["status"] == "ready" and relay["part"] == "relay" and relay["pinLevel"] is True
    assert relay["boards"] == {"bbc-microbit": "no", "esp32": "yes"}
    assert relay["routes"] == [{"kind": "part", "source": 0, "targets": ["esp32"]}]
    assert relay["reason"] == "Needs 5 V."


def test_a_bundled_part_uses_the_pin_blocks_when_the_overrides_say_so():
    overrides = dict(OVERRIDES, spotpear={"led-module": {"pinLevel": True}})
    entries, _ = run(parts={"led-module": part("led-module"), "ts1234": part("ts1234", packs=["p"])},
                     overrides=overrides, with_sources=False)
    assert entries["led-module"]["status"] == "ready" and entries["led-module"]["pinLevel"] is True
    assert "pinLevel" not in entries["ts1234"]


def test_a_curated_entry_without_a_source_or_a_reason_is_an_error():
    overrides = dict(OVERRIDES, entries={"gx1234": {"name": "GX1234", "title": "Gesture sensor"}})
    with pytest.raises(ValueError, match="gx1234"):
        run(overrides=overrides, with_sources=False)


def test_routes_name_the_sources_that_work_today_whatever_the_status():
    exts = {"acme/pxt-ts1234": ext("acme/pxt-ts1234", description="Blocks for the TS1234",
                                   targets={"bbc-microbit": "all", "esp32": "none"})}
    entries, _ = run(extensions=exts)
    ts = entries["ts1234"]
    assert ts["status"] == "driver"  # the status rules are unchanged
    assert [s["kind"] for s in ts["sources"]] == ["micropython-lib", "adafruit", "makecode"]
    assert ts["routes"] == [{"kind": "makecode", "source": 2, "targets": ["bbc-microbit"]}]


def test_a_bundled_part_is_a_route_on_its_boards():
    entries, _ = run(parts={"ts1234": part("ts1234", packs=["p"], boards=["bbc-microbit"])})
    assert entries["ts1234"]["routes"][0] == {"kind": "part", "source": 0, "targets": ["bbc-microbit"]}


def test_an_extension_that_does_not_import_is_no_route():
    exts = {"acme/pxt-bad-board": ext("acme/pxt-bad-board", description="Expansion board for servos",
                                      outcome="not imported", error="unsupported syntax", blocks=0,
                                      targets={"bbc-microbit": "none", "esp32": "none"})}
    entries, _ = run(extensions=exts, with_sources=False)
    assert entries["acme-bad-board"]["routes"] == []


def test_a_part_that_needs_5_v_is_maybe_on_the_micro_bit_whose_pins_give_3_3_v():
    entries, _ = run(parts={"ts1234": part("ts1234", supplyMin=4.5), "ts5678": part("ts5678", supplyMin=2.7)},
                     with_sources=False)
    ts = entries["ts1234"]
    assert ts["status"] == "ready"
    assert ts["boards"] == {"bbc-microbit": "maybe", "esp32": "yes"}
    assert "5 V" in ts["reason"] and "3.3 V" in ts["reason"]
    assert entries["ts5678"]["boards"] == {"bbc-microbit": "yes", "esp32": "yes"}


def test_a_part_whose_pack_fetches_its_driver_says_from_where():
    fetched = [{"name": "Acme TS1234", "repo": "https://github.com/acme/ts1234", "version": "1.2.3",
                "licence": "MIT"}]
    entries, _ = run(parts={"ts1234": part("ts1234", packs=["drv-ts1234"], boards=["spotpear-c3-minitv-144"],
                                           fetch=fetched)}, with_sources=False)
    reason = entries["ts1234"]["reason"]
    assert "https://github.com/acme/ts1234" in reason and "1.2.3" in reason and "MIT" in reason
    two = fetched + [{"name": "Bus", "repo": "https://github.com/acme/bus", "version": "5.0", "licence": "MIT"}]
    entries, _ = run(parts={"ts1234": part("ts1234", packs=["drv-ts1234"], boards=["spotpear-c3-minitv-144"],
                                           fetch=two)}, with_sources=False)
    assert entries["ts1234"]["reason"].count("fetched") == 1
    assert "https://github.com/acme/ts1234 at 1.2.3 (MIT) and https://github.com/acme/bus at 5.0" in \
        entries["ts1234"]["reason"]
