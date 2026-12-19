"""The text helpers: I2C addresses, chip names, generated titles, README paragraphs and categories."""
from partsurvey import common


def test_python_addresses_from_constants_and_defaults():
    source = '''
_BME280_ADDRESS = const(0x77)
_DEFAULT_ADDR: int = const(0x29)
SET_COL_ADDR = const(0x21)
_REG_ADDR = 0x20
def __init__(self, i2c, address: int = 0x76): pass
'''
    assert common.addresses_in_python(source) == ["0x29", "0x76", "0x77"]


def test_python_address_from_docstring_and_reserved_range_dropped():
    assert common.addresses_in_python('"""The default I2C address is ``0x52``."""') == ["0x52"]
    assert common.addresses_in_python("I2C_ADDR = 0x03\nOTHER_ADDR = 0x7C") == []


def test_typescript_addresses():
    source = "const OLED_ADDR = 0x3C\nfunction f(addr: number = 0x48) {}\npins.i2cWriteNumber(0x20, 1, NumberFormat.UInt8BE)"
    assert common.addresses_in_typescript(source) == ["0x20", "0x3C", "0x48"]


def test_chip_names():
    assert common.chip_key("HC-SR04") == common.chip_key("hcsr04") == "HCSR04"
    pattern = common.alias_regex("HC-SR04")
    assert pattern.search("an hc sr04 sensor") and pattern.search("hc_sr04") and not pattern.search("xhcsr045")
    assert common.looks_like_part_number("BME280") and not common.looks_like_part_number("GPS")


def test_titles_are_generated_from_category_kind_and_keywords():
    assert common.generated_title("sensors", "chip", ["humidity", "pressure", "temperature", "weather"]) == \
        "Temperature, humidity and air pressure sensor"
    assert common.generated_title("sensors", "chip", ["accelerometer", "gyroscope", "motion"]) == \
        "Accelerometer and gyroscope"
    assert common.generated_title("sensors", "module", []) == "Sensor"
    assert common.generated_title("displays", "chip", ["display", "oled"]) == "OLED display"
    assert common.generated_title("kits", "kit", ["robot"]) == "Robot kit"
    assert common.generated_title("other", "chip", ["clock"]) == "Real-time clock"


def test_first_paragraph_skips_headings_and_boilerplate():
    readme = "# pxt-thing\n\n> Open this page at https://example.github.io/pxt-thing/\n\n" \
             "![logo](logo.png)\n\nBlocks for the Thing sensor board.\nIt has two sensors.\n\n## Use\n"
    assert common.first_paragraph(readme) == "Blocks for the Thing sensor board. It has two sensors."


def test_categories():
    assert common.categorize("MAX31855 thermocouple amplifier") == "sensors"
    assert common.categorize("SSD1306 OLED display") == "displays"
    assert common.categorize("nothing to see", default="other") == "other"
