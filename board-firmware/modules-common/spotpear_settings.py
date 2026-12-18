# spotpear_settings: the board settings a project stores on the board (the editor's Board settings, a manifest's
# "settings"): every upload runs the option's Python, which calls set(); the firmware reads them back with get().
# They live in the ESP32's NVS (namespace "spotpear"), so they stay from one upload to the next and survive a
# reformatted file system. Keys are the settings' ids (at most 15 characters), values short strings.
import esp32

NAMESPACE = "spotpear"


def set(key, value):
    """Store value (a str) under key."""
    nvs = esp32.NVS(NAMESPACE)
    nvs.set_blob(key, str(value).encode())
    nvs.commit()


def get(key, default=None):
    """The value stored under key, or default when there is none."""
    buf = bytearray(32)
    try:
        n = esp32.NVS(NAMESPACE).get_blob(key, buf)
    except OSError:
        return default
    return bytes(buf[:n]).decode()


def reset(key):
    """Forget key (the setting's default applies again)."""
    nvs = esp32.NVS(NAMESPACE)
    try:
        nvs.erase_key(key)
        nvs.commit()
    except OSError:
        pass
