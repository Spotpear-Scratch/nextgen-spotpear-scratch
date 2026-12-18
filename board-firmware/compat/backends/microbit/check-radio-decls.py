"""Checks that the shared MicroBitRadio.h (board-firmware/compat/include) declares CODAL's radio classes as CODAL does.

On the micro:bit the header bundle's MicroBitRadio.h is the shared one, and uBit.radio is the firmware's CODAL object,
so the classes must have CODAL's members in CODAL's order. Compares FrameBuffer, MicroBitRadioDatagram,
MicroBitRadioEvent and MicroBitRadio, comments and spacing aside, with CODAL's headers.

    python3 -I check-radio-decls.py <codal-microbit-v2/inc> <compat/include/MicroBitRadio.h>
"""
import re
import sys

NAMES = ["FrameBuffer", "MicroBitRadioDatagram", "MicroBitRadioEvent", "MicroBitRadio"]


def body(text, name):
    """The tokens of `class|struct <name> ... { ... };`, comments and spacing aside."""
    text = re.sub(r"/\*.*?\*/", " ", text, flags=re.S)
    text = re.sub(r"//[^\n]*", " ", text)
    m = re.search(r"\b(class|struct)\s+%s\b[^;{]*\{" % name, text)
    if not m:
        return None
    depth, i = 1, m.end()
    while depth:
        depth += {"{": 1, "}": -1}.get(text[i], 0)
        i += 1
    return " ".join(re.findall(r"\w+|[^\s\w]", text[m.start():i]))


def main():
    codal, shared = sys.argv[1], open(sys.argv[2]).read()
    codal_text = "".join(open("%s/%s" % (codal, f)).read()
                         for f in ("MicroBitRadio.h", "MicroBitRadioDatagram.h", "MicroBitRadioEvent.h"))
    bad = [n for n in NAMES if body(shared, n) is None or body(shared, n) != body(codal_text, n)]
    if bad:
        print("MicroBitRadio.h: not CODAL's declaration of " + ", ".join(bad))
        return 1
    print("MicroBitRadio.h: CODAL's declarations of " + ", ".join(NAMES))
    return 0


if __name__ == "__main__":
    sys.exit(main())
