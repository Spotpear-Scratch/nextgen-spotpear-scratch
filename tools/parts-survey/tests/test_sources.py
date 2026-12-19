"""The source readers on small fixtures: the Adafruit bundle, its tiers and helpers, and micropython-lib."""
import os

from conftest import FIXTURES
from partsurvey import adafruit, listing, mplib

BUNDLE = os.path.join(FIXTURES, "bundle")


def test_read_bundle():
    libs = adafruit.read_bundle(BUNDLE)
    assert sorted(libs) == ["adafruit_bus_device", "adafruit_onewire", "adafruit_probe", "adafruit_screen",
                            "adafruit_ts1234"]
    ts = libs["adafruit_ts1234"]
    assert ts["addresses"] == ["0x48"]
    assert ts["bus"] == ["i2c"]
    assert ts["description"] == "CircuitPython driver for the TS1234 temperature sensor."
    assert ts["version"] == "1.2.3"
    assert ts["url"] == "https://github.com/adafruit/Adafruit_CircuitPython_TS1234"
    assert ts["licence"] == "MIT"
    assert ts["docTitle"] == "TS1234 temperature sensor"
    assert ts["imports"] == ["adafruit_bus_device", "micropython"]
    assert "displayio" in ts["optional"]  # imported inside try/except ImportError
    assert "wifi" in libs["adafruit_screen"]["optional"]  # imported under `if TYPE_CHECKING`


def test_tiers_follow_imports_and_ignore_optional_ones():
    t = adafruit.tiers(adafruit.read_bundle(BUNDLE))
    assert t["adafruit_ts1234"] == "portable"
    assert t["adafruit_screen"] == "displayio"
    assert t["adafruit_probe"] == "pulse"  # through adafruit_onewire, which needs onewireio
    assert t["adafruit_bus_device"] == "portable"


def test_bundle_needs():
    libs = adafruit.read_bundle(BUNDLE)
    assert adafruit.bundle_needs(libs, "adafruit_ts1234") == ["adafruit_bus_device"]


def test_helper_detection():
    libs = {"adafruit_bus_device": {}, "adafruit_ble_heart_rate": {}, "adafruit_ts1234": {}}
    overrides = {"adafruit": {"helpers": {"bus helper": ["adafruit_bus_device"]}}}
    helpers = listing.adafruit_helpers(libs, {}, overrides)
    assert helpers == {"adafruit_bus_device": "bus helper", "adafruit_ble_heart_rate": "Bluetooth service or helper"}


def test_helpers_are_not_entries():
    libs = adafruit.read_bundle(BUNDLE)
    overrides = {"adafruit": {"helpers": {"bus helper": ["adafruit_bus_device", "adafruit_onewire"]}}}
    records = listing.adafruit_records(libs, adafruit.tiers(libs), overrides)
    assert sorted(r["source"]["module"] for r in records) == ["adafruit_probe", "adafruit_screen", "adafruit_ts1234"]


def test_read_micropython_lib():
    drivers = mplib.read_checkout(os.path.join(FIXTURES, "micropython-lib"))
    assert list(drivers) == ["ts1234"]
    d = drivers["ts1234"]
    assert d["description"] == "TS1234 temperature sensor driver."
    assert d["path"] == "micropython/drivers/sensor/ts1234"
    assert d["addresses"] == ["0x48"]
    assert d["bus"] == ["i2c"]


def test_a_part_yaml_gives_the_lowest_supply_its_power_pins_accept():
    from partsurvey import spotpear
    text = ("id: ts1234\nname: TS1234\npins:\n  VCC: { type: power-in, needs: [4.5, 5.5], current: 80 }\n"
            "  VL: { type: power-in, needs: [4.0, 5.5] }\n  GND: { type: ground }\n")
    assert spotpear.read_part_yaml(text)["supplyMin"] == 4.0
    assert "supplyMin" not in spotpear.read_part_yaml("id: ts1\nname: TS1\npins:\n  A: { type: passive }\n")
