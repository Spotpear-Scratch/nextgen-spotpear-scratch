"""Text helpers shared by the source readers: ids, chip names, I2C addresses, titles, categories, keywords.

Everything here works on text that was read from downloaded sources; nothing is imported or run.
"""
import re

CATEGORIES = ("basics", "power", "sensors", "motors", "sound", "lights", "displays", "input", "communication",
              "prototyping", "kits", "expansion", "other")
KINDS = ("chip", "module", "kit", "expansion", "part")
BUSES = ("gpio", "pwm", "adc", "i2c", "spi", "uart", "onewire", "i2s")
# Best first. pins: the editor's own pin blocks drive it today, but there is no part to wire yet.
STATUSES = ("ready", "pins", "driver", "makecode", "unsupported")
SUPPORT = ("yes", "maybe", "no", "unknown")
TARGETS = ("bbc-microbit", "esp32")


def slug(text):
    """A kebab-case id: lower case, runs of anything but letters and digits become one dash."""
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def chip_key(name):
    """The form two spellings of a chip name share: "HC-SR04", "hcsr04" and "HC SR04" are all "HCSR04"."""
    return re.sub(r"[^A-Z0-9]", "", name.upper())


def alias_regex(alias):
    """A pattern that finds `alias` as a word in lower-cased text, with or without separators between its letter
    and digit groups ("hc-sr04" finds "hc-sr04", "hc sr04", "hcsr04" and "hc_sr04")."""
    groups = re.findall(r"[a-z]+|[0-9]+", alias.lower())
    body = r"[\s_\-.]?".join(re.escape(g) for g in groups)
    return re.compile(r"(?<![a-z0-9])" + body + r"(?![a-z0-9])")


def looks_like_part_number(token):
    """Whether a token reads like a chip's part number (letters and digits, at least four characters): BME280,
    SSD1306, TM1637 are; GPS, IR, LCD are not."""
    return len(token) >= 4 and bool(re.search(r"[A-Za-z]", token)) and bool(re.search(r"[0-9]", token))


# --- I2C addresses -------------------------------------------------------------------------------------------

_HEX = r"0x[0-9A-Fa-f]{1,2}\b"
_PY_ADDRESS_PATTERNS = (
    # _BME280_ADDRESS = const(0x77), I2C_ADDR = 0x3C, ADDR = 0x48, _DEFAULT_ADDR: int = const(0x29)
    re.compile(r"^\s*((?:[A-Z_][A-Z0-9_]*)?ADDR[A-Z0-9_]*)\s*(?::\s*\w+\s*)?=\s*(?:const\()?\s*(" + _HEX + r")", re.M),
    # def __init__(self, i2c, address: int = 0x77), addr=0x3C, address: Union[int, List[int]] = 0x70
    re.compile(r"\b()(?:i2c_)?addr(?:ess)?\s*(?::[^=\n]{1,60})?=\s*(?:const\()?\s*(" + _HEX + r")"),
    # "the default I2C address is ``0x29``" in a docstring
    re.compile(r"(?i)\b()default\s+(?:i2c\s+)?address\s+(?:is|of)\s+`*(" + _HEX + r")"),
)
# Constants with ADDR in their name that are registers or commands, not the device's address.
_NOT_AN_ADDRESS = re.compile(r"REG|SET_|COL|PAGE|MEM|_[XY]_|ST_|END|CMD|BROADCAST|GENERAL_CALL|ARA|REUSE|WRAM|^_?BL_|"
                             r"PTR|POINTER|LSB|MSB|START|EEPROM|OFFSET|MASK|BIT|SPI|_LOW$|_HIGH$")
_TS_ADDRESS_PATTERNS = (
    # const SSD1306_ADDR = 0x3C, let addr = 0x77, export const I2C_ADDRESS = 0x48
    re.compile(r"\b(?:const|let|var)\s+\w*addr\w*\s*(?::\s*\w+\s*)?=\s*(" + _HEX + r")", re.I),
    # addr: number = 0x3C (a parameter default)
    re.compile(r"\baddr(?:ess)?\s*:\s*number\s*=\s*(" + _HEX + r")", re.I),
    # pins.i2cWriteNumber(0x3C, ...), pins.i2cReadBuffer(0x48, ...)
    re.compile(r"\bpins\.i2c(?:Write|Read)\w*\(\s*(" + _HEX + r")"),
)


def _valid_addresses(found):
    out = set()
    for text in found:
        value = int(text, 16)
        if 0x08 <= value <= 0x77:  # 7-bit addresses outside the reserved ranges
            out.add(value)
    return ["0x%02X" % v for v in sorted(out)]


def addresses_in_python(source):
    """The 7-bit I2C addresses a Python driver names as its defaults: constants whose name contains ADDR and the
    default values of `address` / `addr` parameters."""
    found = []
    for pattern in _PY_ADDRESS_PATTERNS:
        found += [value for name, value in pattern.findall(source) if not _NOT_AN_ADDRESS.search(name)]
    return _valid_addresses(found)


def addresses_in_typescript(source):
    """The 7-bit I2C addresses a MakeCode extension names: address constants, `addr` parameter defaults and the
    literal first argument of `pins.i2cWrite*` / `pins.i2cRead*` calls."""
    found = []
    for pattern in _TS_ADDRESS_PATTERNS:
        found += pattern.findall(source)
    return _valid_addresses(found)


def format_address(value):
    """An address as the listing writes it: "0x3C"."""
    return "0x%02X" % (int(value, 16) if isinstance(value, str) else int(value))


# --- titles and descriptions ---------------------------------------------------------------------------------

def generated_title(category, kind, keywords):
    """A short plain label in our own words, built from the entry's category, kind and search words (KEYWORDS),
    never copied from a source: "Temperature, humidity and air pressure sensor", "OLED display", "Robot kit"."""
    kw = set(keywords)

    def first(*pairs, default):
        return next((label for word, label in pairs if word in kw), default)

    if category == "sensors":
        nouns = [label for word, label in (("accelerometer", "accelerometer"), ("gyroscope", "gyroscope"),
                                           ("compass", "magnetometer"), ("gps", "GPS receiver"),
                                           ("camera", "camera"), ("line follower", "line-follower sensor"),
                                           ("touch", "touch sensor")) if word in kw]
        if nouns:
            return _sentence_case(_join(nouns[:3]))
        measures = [label for word, label in TITLE_MEASURES if word in kw]
        if not measures and "motion" in kw:
            measures = ["motion"]
        return _sentence_case(_join(measures[:4]) + " sensor") if measures else "Sensor"
    if category == "displays":
        return first(("oled", "OLED display"), ("e-paper", "E-paper display"), ("lcd", "LCD display"),
                     ("segment", "7-segment display"), ("matrix", "LED matrix display"), default="Display")
    if category == "lights":
        return first(("neopixel", "Addressable RGB LEDs"), ("matrix", "LED matrix"),
                     default="LED driver" if kind == "chip" else "LED lights")
    if category == "motors":
        return first(("stepper", "Stepper motor driver"), ("haptic", "Vibration motor driver"),
                     ("servo", "Servo driver"), ("relay", "Relay"), ("motor", "Motor driver"),
                     default="Motor or actuator driver")
    if category == "sound":
        return first(("mp3", "MP3 player"), ("microphone", "Microphone"), ("amplifier", "Audio amplifier"),
                     ("buzzer", "Buzzer"), default="Audio chip" if kind == "chip" else "Sound module")
    if category == "power":
        return first(("battery", "Battery monitor"), ("current", "Current and power monitor"),
                     default="Power module")
    if category == "communication":
        return first(("rfid", "RFID and NFC reader"), ("lora", "LoRa radio"), ("wifi", "Wi-Fi module"),
                     ("bluetooth", "Bluetooth module"), ("gps", "GPS receiver"), ("radio", "Radio module"),
                     ("infrared", "Infrared transmitter or receiver"), default="Communication module")
    if category == "input":
        return first(("joystick", "Joystick or gamepad"), ("keypad", "Keypad"), ("encoder", "Rotary encoder"),
                     ("touch", "Touch sensor"), ("button", "Buttons"), default="Input device")
    if category == "kits":
        return "Robot kit" if "robot" in kw else "Electronics kit"
    if category == "expansion":
        return first(("motor", "Motor driver expansion board"), ("servo", "Servo expansion board"),
                     ("display", "Display expansion board"), default="Expansion board")
    if category == "other":
        return first(("clock", "Real-time clock"), ("adc", "Analog-to-digital converter"),
                     ("dac", "Digital-to-analog converter"), ("gpio expander", "GPIO expander"),
                     ("multiplexer", "I2C multiplexer"), ("shift register", "Shift register"),
                     ("storage", "Memory"), default="Helper chip" if kind == "chip" else "Module")
    return {"part": "Electronic part", "chip": "Chip", "kit": "Kit", "expansion": "Expansion board"}.get(kind, "Module")


# What a sensor measures, in title order: (search word, words in a title).
TITLE_MEASURES = (("temperature", "temperature"), ("humidity", "humidity"), ("pressure", "air pressure"),
                  ("gas", "air quality"), ("co2", "CO2"), ("light", "light"), ("colour", "colour"),
                  ("uv", "UV light"), ("distance", "distance"), ("proximity", "proximity"), ("gesture", "gesture"),
                  ("heart rate", "heart rate"), ("moisture", "moisture"), ("weight", "weight"),
                  ("current", "current"), ("sound", "sound"))


def _join(words):
    return words[0] if len(words) == 1 else ", ".join(words[:-1]) + " and " + words[-1]


def _sentence_case(text):
    return text[0].upper() + text[1:] if text else text


def sentences(text, count=3, limit=400):
    """The first `count` sentences of plain text, at most about `limit` characters, whitespace collapsed."""
    t = " ".join(text.split())
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z])", t)
    out = ""
    for part in parts[:count]:
        if out and len(out) + len(part) + 1 > limit:
            break
        out = f"{out} {part}".strip()
    if len(out) > limit:
        out = out[: limit - 1].rsplit(" ", 1)[0] + "…"
    return out


_README_BOILERPLATE = re.compile(r"open this page at|このページを開く|在 https?://|read more at https?://|"
                                 r"can be added as an extension|project url:|^mit$|^license|^copyright", re.I)


def first_paragraph(markdown):
    """The first paragraph of prose in a README: headings, quotes, badges, images, HTML, code, tables, lists and
    the "Open this page at ..." lines MakeCode's template puts at the top are skipped; Markdown links keep their
    text."""
    paragraphs, para, in_code = [], [], False
    for line in markdown.splitlines() + [""]:
        s = line.strip()
        if s.startswith("```"):
            in_code = not in_code
            continue
        if in_code:
            continue
        if not s or s.startswith(("#", "!", "<", "|", ">", "---", "===", "*", "- ", "+ ")) or re.match(r"^\d+\.", s):
            if para:
                paragraphs.append(" ".join(para))
                para = []
            continue
        para.append(s)
    for text in paragraphs:
        text = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", text)
        text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
        text = re.sub(r"[*_`]{1,3}([^*_`]+)[*_`]{1,3}", r"\1", text)
        text = " ".join(text.split())
        if len(text) >= 12 and not _README_BOILERPLATE.search(text):
            return text
    return ""


# --- categories and keywords ---------------------------------------------------------------------------------

# (category, pattern) in order: the first that matches the text wins.
CATEGORY_RULES = (
    ("sensors", r"\b(?:thermocouple|thermometer|time[- ]of[- ]flight|light sensor|lux sensor|uv sensor|"
                r"gas sensor|co2 sensor|distance sensor|colou?r sensor)\b"),
    ("displays", r"\b(?:display|displays|oled|lcd|tft|e-?paper|e-?ink|epd|7-?segment|seven-segment|segment|"
                 r"digit|digits|alphanumeric|character lcd|screen)\b"),
    ("lights", r"\b(?:neopixels?|dotstar|ws28\d\d|apa102|leds?|rgb led|pixels?|lamp|light strip|led matrix|"
               r"matrix led|charlieplex)\b"),
    ("motors", r"\b(?:motors?|servos?|stepper|haptic|vibration|actuator)\b"),
    ("sound", r"\b(?:audio|amplifier|codec|speaker|mp3|buzzer|music|melod\w*|synth\w*|fm|radio transmitter|"
              r"sound|microphone|i2s)\b"),
    ("power", r"\b(?:battery|fuel gauge|power monitor|power delivery|usb pd|current sensor|current and power|"
              r"voltage monitor|charger|solar)\b"),
    ("communication", r"\b(?:radio|lora|lorawan|wi-?fi|ethernet|bluetooth|ble|can ?bus|canbus|cellular|"
                      r"satellite|modem|rfid|nfc|infrared|ir receiver|ir transmitter|iot|mqtt|uart to|"
                      r"transceiver|zigbee|nrf24)\b"),
    ("input", r"\b(?:touch|button|buttons|keypad|keyboard|joystick|gamepad|controller|nunchu?ck|rotary|encoder|"
              r"potentiometer|switch|trellis|key)\b"),
    ("sensors", r"\b(?:sensor|sensors|temperature|humidity|pressure|barometric|accelerometer|gyro\w*|"
                r"magnetometer|imu|light|lux|colou?r|distance|proximity|gas|co2|tvoc|uv|thermocouple|"
                r"thermometer|gps|camera|vision|gesture|ultrasonic|sonar|time of flight|tof|weight|load cell|"
                r"heart|pulse|moisture|dust|particle|air quality|compass|orientation|motion|hall|thermal)\b"),
    ("other", r"\b(?:adc|dac|analog|eeprom|fram|memory|rtc|real[- ]time clock|clock|gpio expander|expander|"
              r"multiplexer|mux|shift register|sd ?card|potentiometer)\b"),
)
_CATEGORY_RULES = tuple((c, re.compile(p, re.I)) for c, p in CATEGORY_RULES)


def categorize(text, default="other"):
    """The category of a part from what its sources say about it (CATEGORY_RULES, first match)."""
    for category, pattern in _CATEGORY_RULES:
        if pattern.search(text):
            return category
    return default


# Words worth searching for, and the words of the text that stand for them.
KEYWORDS = {
    "temperature": r"temperature|temp\b|thermometer|thermistor|thermocouple",
    "humidity": r"humidity|hygrometer|\brh\b",
    "pressure": r"pressure|barometric|barometer|altimeter",
    "weather": r"weather|environment(?:al)?",
    "light": r"\blight sensor|ambient light|\blux\b|light level",
    "colour": r"colou?r sensor|\brgb sensor|colou?r\b",
    "uv": r"\buv[ab]?\b|ultraviolet",
    "distance": r"distance|\branger?\b|time[- ]of[- ]flight|\btof\b|ultrasonic|sonar|lidar",
    "proximity": r"proximity",
    "gesture": r"gesture",
    "motion": r"accelerometer|gyro|\bimu\b|motion|orientation|\bdof\b",
    "accelerometer": r"accelerometer",
    "gyroscope": r"gyro",
    "compass": r"magnetometer|compass",
    "gas": r"\bgas\b|\bt?vocs?\b|\beco2\b|\bco2\b|air quality|\baqi\b|particulate|pm2\.?5|\bdust\b",
    "co2": r"\bco2\b",
    "sound": r"microphone|sound|audio",
    "music": r"\bmp3\b|music|melod|speaker|amplifier",
    "display": r"display|screen|oled|lcd|tft|e-?paper|e-?ink",
    "oled": r"\boled\b",
    "lcd": r"\blcd\b",
    "e-paper": r"e-?paper|e-?ink|\bepd\b",
    "segment": r"segment|digit display",
    "matrix": r"matrix",
    "led": r"\bleds?\b|neopixel|dotstar|ws281",
    "neopixel": r"neopixel|ws281\d",
    "motor": r"\bmotors?\b",
    "servo": r"servo",
    "stepper": r"stepper",
    "robot": r"\brobot|\brover|\bcar\b|buggy",
    "touch": r"touch",
    "button": r"button",
    "joystick": r"joystick|gamepad|game controller",
    "keypad": r"keypad|keyboard",
    "encoder": r"encoder|rotary",
    "infrared": r"infrared|\bir\b",
    "rfid": r"rfid|nfc",
    "wifi": r"wi-?fi|esp8266|esp32",
    "bluetooth": r"bluetooth|\bble\b",
    "radio": r"\bradio\b|lora|nrf24|rfm\d",
    "gps": r"\bgps\b|gnss",
    "camera": r"camera|\bvision\b",
    "clock": r"real[- ]time clock|\brtc\b",
    "adc": r"\badc\b|analog[- ]to[- ]digital",
    "dac": r"\bdac\b|digital[- ]to[- ]analog",
    "gpio expander": r"gpio expander|i/?o expander",
    "battery": r"battery|fuel gauge|lipo",
    "current": r"current sensor|power monitor|current and power",
    "weight": r"load cell|weigh|\bscales?\b|strain gauge",
    "heart rate": r"heart|pulse oximeter|spo2",
    "moisture": r"moisture|soil",
    "storage": r"sd ?card|eeprom|\bfram\b|flash memory",
    "relay": r"relay",
    "haptic": r"haptic|vibration motor",
    "mp3": r"\bmp3\b",
    "microphone": r"microphone",
    "amplifier": r"amplifier",
    "buzzer": r"buzzer",
    "lora": r"\blora",
    "multiplexer": r"multiplexer|\bmux\b",
    "shift register": r"shift register",
    "line follower": r"line[- ](?:follow|track|sensor)",
}
_KEYWORDS = {k: re.compile(p, re.I) for k, p in KEYWORDS.items()}


def keywords_of(text):
    """The search words (KEYWORDS) that `text` speaks of, sorted."""
    return sorted(k for k, pattern in _KEYWORDS.items() if pattern.search(text))
