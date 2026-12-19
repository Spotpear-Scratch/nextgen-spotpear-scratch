import os
import sys

TOOL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if TOOL not in sys.path:
    sys.path.insert(0, TOOL)

FIXTURES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures")
