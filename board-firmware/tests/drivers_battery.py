# Battery voltage / percent curve and the charging flag.
import machine
import battery

for mv in (4300, 4200, 4150, 4100, 4000, 3950, 3900, 3800, 3700, 3650, 3600, 3500, 3400, 3300, 3000):
    print(mv, "mV ->", battery.percent_from_mv(mv), "%")

b = battery.Battery()
print("adc pin", b._adc.pin, "atten", b._adc.atten, "stat pin", b._stat)
for uv in (2100000, 1950000, 1800000, 1650000):
    machine.ADC.uv = uv
    print("uv", uv, "->", b.voltage_mv(), "mV", b.voltage(), "V", b.percent(), "%")
print("charging (STAT high)", b.is_charging())
machine.Pin.set_level(7, 0)
print("charging (STAT low)", b.is_charging())
print("module api", battery.voltage_mv(), battery.percent(), battery.is_charging())
