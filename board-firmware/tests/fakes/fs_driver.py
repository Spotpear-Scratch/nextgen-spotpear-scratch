# Fake lv_binding_micropython fs_driver: records registrations, never touches LVGL.
registered = []


def fs_register(fs_drv, letter, cache_size=500):
    fs_drv.letter = letter
    fs_drv.cache_size = cache_size
    registered.append((letter, cache_size))
