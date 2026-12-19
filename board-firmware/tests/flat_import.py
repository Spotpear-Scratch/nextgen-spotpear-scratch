# board: SPOTPEARC3
# A package joined into one module by the driver importer's flattener (docs/design-driver-import-microbit.md), as a
# board without folders gets it: the joined module of the flattener's own test package
# (openblocks/packages/spotpear-driver-import/test/fixtures/flat/joined/demo_pkg.py, ours) is imported the ways a
# program and other packages import a package's submodules.
import sys

JOINED = [p for p in sys.path if p.endswith("spotpear-boards/compat")][0].replace(
    "spotpear-boards/compat", "spotpear-driver-import/test/fixtures/flat/joined"
)
sys.path.insert(0, JOINED)

import demo_pkg.sensor

print("import demo_pkg.sensor binds demo_pkg", demo_pkg.__name__, demo_pkg.sensor is demo_pkg)
s = demo_pkg.sensor.Sensor(bus=None)
print("read", s.read(), "(0xD0 * 4 + 0xF7 + 7 =", 0xD0 * 4 + 0xF7 + 7, ")")
print("the submodule from inside a method", s.core is demo_pkg)
from demo_pkg.core import helper, Thing, PUBLIC

print("from demo_pkg.core import", helper(2), Thing().name(), PUBLIC)
from demo_pkg import DemoSensor

print("__init__'s alias", DemoSensor is demo_pkg.Sensor, "version", demo_pkg.__version__)
import demo_pkg.core as core

print("import demo_pkg.core as core", core is demo_pkg)
print("private constants are not in the module", hasattr(demo_pkg, "_REG_ID"), hasattr(demo_pkg, "_DATA"))
print("registered", sorted(k for k in sys.modules if k.startswith("demo_pkg")))
