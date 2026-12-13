# board: SPOTPEARC3
# The Python SpotPear Blocks generates for the ten projects saved by the 2025 editor
# (openblocks/packages/scratch-gui/test/fixtures/legacy-2025/NN.expected.py, recorded by the Playwright spec
# legacy-2025-projects.spec.js) runs on the C3 with the fakes. Every public function of `spotpear` is counted
# and a program is stopped after a budget of calls, so `forever` loops end; `random` is seeded. Prints, per
# program, how it ended and which board functions it called how often. TODO 89, 100, 101.
# 10_pins_wireless stops at pin 0 on purpose: the 2025 P0 has no C3 pin, so the editor keeps it and marks the
# block (docs/design-project-upgrades.md decision 9; the upload is blocked); P1..P4 keep their numbers.
import os
import random
import spotpear

FIX = os.getenv("SPOTPEAR_BOARDS_DIR") + "/../../openblocks/packages/scratch-gui/test/fixtures/legacy-2025/"
BUDGET = 60


class Budget(Exception):
    pass


calls = {}


def counted(name, fn):
    def wrapper(*args, **kwargs):
        calls[name] = calls.get(name, 0) + 1
        if sum(calls.values()) > BUDGET:
            raise Budget()
        return fn(*args, **kwargs)
    return wrapper


originals = {}
for name in dir(spotpear):
    obj = getattr(spotpear, name)
    if not name.startswith("_") and type(obj).__name__ in ("function", "closure", "bound_method"):
        originals[name] = obj

for file in sorted(f for f in os.listdir(FIX) if f.endswith(".expected.py")):
    with open(FIX + file) as fh:
        source = fh.read()
    calls.clear()
    for name, fn in originals.items():
        setattr(spotpear, name, counted(name, fn))
    random.seed(1)
    print("---", file)
    try:
        exec(source, {"__name__": "__main__"})
        ended = "ran to the end"
    except Budget:
        ended = "stopped after %d board calls (a forever loop)" % BUDGET
    except Exception as e:
        ended = "FAILED %s: %s" % (type(e).__name__, e)
    for name, fn in originals.items():
        setattr(spotpear, name, fn)
    print(ended)
    print("calls", sorted(calls.items()))
