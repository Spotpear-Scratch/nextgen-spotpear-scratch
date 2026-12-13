# DS18B20 temperature sensors on a header pin (pack c3-header-ds18b20), over the frozen `onewire` and
# `ds18x20` modules. Pins are the header's logical ids or silk names (spotpear.pin_gpio). Uploaded to /lib/ds18b20.py.
import machine
import time
import onewire
import ds18x20
from spotpear import pin_gpio

_buses = {}


def _gpio(pin):
    return pin_gpio(pin)


def _bus(pin):
    gpio = _gpio(pin)
    bus = _buses.get(gpio)
    if bus is None:
        sensor = ds18x20.DS18X20(onewire.OneWire(machine.Pin(gpio)))
        bus = [sensor, sensor.scan()]
        _buses[gpio] = bus
    return bus


def ds_scan(pin):
    """Search the pin again; returns the number of DS18B20 found."""
    bus = _bus(pin)
    bus[1] = bus[0].scan()
    return len(bus[1])


def ds_count(pin):
    return len(_bus(pin)[1])


def ds_temperature(pin, index=0):
    """Temperature in °C of the index-th sensor on the pin (a 750 ms conversion); None when absent."""
    sensor, roms = _bus(pin)
    if not roms:
        roms = sensor.scan()
        _bus(pin)[1] = roms
    index = int(index)
    if index < 0 or index >= len(roms):
        return None
    sensor.convert_temp()
    time.sleep_ms(750)
    return sensor.read_temp(roms[index])


def ds_temperature_f(pin, index=0):
    c = ds_temperature(pin, index)
    return None if c is None else c * 9 / 5 + 32
