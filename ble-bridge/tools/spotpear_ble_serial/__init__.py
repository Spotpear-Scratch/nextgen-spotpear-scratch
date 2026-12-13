"""SpotPear BLE Serial profile v1: host tools (bleak central, in-process bridge model, bless mock)."""
from . import profile
from .bridge_model import (
    AsyncioClock, BridgeModel, FakeMicroPythonTarget, LoopbackTarget, Pins, PinTransition, VirtualClock,
)
from .central import BleSerialCentral, LoopbackResult, ScanResult, SerialError
from .profile import (
    AttError, CtrlLines, Feature, Info, LineCoding, LineStatus, Status,
    SERVICE_UUID, NUS_SERVICE_UUID, PROTOCOL_VERSION,
)

__version__ = "1.0.0"
__all__ = [
    "profile", "AsyncioClock", "BridgeModel", "FakeMicroPythonTarget", "LoopbackTarget", "Pins",
    "PinTransition", "VirtualClock", "BleSerialCentral", "LoopbackResult", "ScanResult", "SerialError",
    "AttError", "CtrlLines", "Feature", "Info", "LineCoding", "LineStatus", "Status",
    "SERVICE_UUID", "NUS_SERVICE_UUID", "PROTOCOL_VERSION",
]
