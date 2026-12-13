# Fake `onewire`: scan() returns the ROMs scripted per pin, or raises the scripted error.
class OneWireError(Exception):
    pass


class OneWire:
    roms = {}  # pin id -> [bytes(8)]
    errors = {}  # pin id -> exception raised by scan()
    instances = []

    def __init__(self, pin):
        self.pin = pin
        OneWire.instances.append(self)

    def scan(self):
        err = OneWire.errors.get(self.pin.id)
        if err is not None:
            raise err
        return [bytearray(r) for r in OneWire.roms.get(self.pin.id, [])]

    def reset(self, required=False):
        return bool(OneWire.roms.get(self.pin.id))
