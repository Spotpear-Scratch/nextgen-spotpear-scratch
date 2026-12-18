"""spotpear_codal.c keeps its own copies of CODAL's numbers (it is C, and codal_constants.h reaches C++ only through
MicroBit.h): the copies are the values extensions use, from codal_constants.h and MicroBit.h."""
import os
import re

CODAL = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "cmodules",
                     "spotpear_codal")
# spotpear_codal.c's name -> CODAL's, where they differ
NAMES = {
    "PIN_EVENT_NONE": "DEVICE_PIN_EVENT_NONE",
    "PIN_EVENT_ON_EDGE": "DEVICE_PIN_EVENT_ON_EDGE",
    "PIN_EVENT_ON_PULSE": "DEVICE_PIN_EVENT_ON_PULSE",
    "PIN_EVT_RISE": "DEVICE_PIN_EVT_RISE",
    "PIN_EVT_FALL": "DEVICE_PIN_EVT_FALL",
    "PIN_EVT_PULSE_HI": "DEVICE_PIN_EVT_PULSE_HI",
    "PIN_EVT_PULSE_LO": "DEVICE_PIN_EVT_PULSE_LO",
    "SERIAL_ASYNC": "ASYNC",
}


def read(*path):
    with open(os.path.join(CODAL, *path)) as f:
        return f.read()


def codal_values():
    """Every #define and enum constant of codal_constants.h and MicroBit.h's SerialMode, as an integer."""
    text = read("include", "codal_constants.h")
    exprs = dict(re.findall(r"^#define (\w+) (.+)$", text, re.M))
    exprs.update(re.findall(r"^\s+(\w+) = (-?\d+),$", text, re.M))
    modes = re.search(r"enum SerialMode \{([^}]*)\}", read("include", "MicroBit.h")).group(1)
    exprs.update((name.strip(), str(i)) for i, name in enumerate(modes.split(",")))

    def value(name):
        expr = re.sub(r"[A-Za-z_]\w*", lambda m: str(value(m.group(0))), exprs[name])
        assert re.fullmatch(r"[\d\s()+\-*]+", expr), (name, expr)
        return eval(expr)

    return value


def firmware_values():
    """The #defines after the comment "CODAL's numbers" in spotpear_codal.c, up to the first blank line."""
    block = read("spotpear_codal.c").split("// CODAL's numbers", 1)[1].split("\n\n", 1)[0]
    return {name: int(value) for name, value in re.findall(r"^#define (\w+) \((-?\d+)\)$", block, re.M)}


def test_the_firmware_copies_codal_numbers():
    codal = codal_values()
    firmware = firmware_values()
    assert len(firmware) >= 10
    wrong = {name: (value, codal(NAMES.get(name, name))) for name, value in firmware.items()
             if value != codal(NAMES.get(name, name))}
    assert wrong == {}, "spotpear_codal.c's value, CODAL's"
