# board: SPOTPEARS3LCD128BOX
# The BOX header pads: P14, P9 (also the power hold), TX / RX (P5), P13 (BOOT), P11 / P10 (UART0);
# P9 is the only ADC / touch-capable pad; UART #1 is the only engine besides PWM.
import machine
import spotpear as sp

print("API_VERSION", sp.API_VERSION, "PIN_MAP", sp.PIN_MAP, "adc", sp.ADC_PINS, "PIN_NAMES", sp.PIN_NAMES)
print("pin_gpio", sp.pin_gpio("P14"), sp.pin_gpio(1), sp.pin_gpio("TX"), "pin_name", sp.pin_name(3))
sp.set_pin(1, 1)
print("set_pin(1, 1) ->", machine.Pin.levels[41], machine.Pin.created[-1])
sp.set_pwm(1, 512)
print("set_pwm(1, 512) ->", machine.PWM.instances[-1].pin, machine.PWM.instances[-1].duty_u16())
machine.Pin.set_level(0, 0)
print("read_pin(5) BOOT low ->", sp.read_pin(5))
machine.ADC.values[3] = 32768
print("read_analog(2) ->", sp.read_analog(2))
try:
    sp.read_analog(1)
    print("read_analog(1) unexpectedly worked")
except RuntimeError as e:
    print("read_analog(1) RuntimeError:", str(e)[:60])
machine.TouchPad.values[3] = 50000
print("pin_touched(2) ->", sp.pin_touched(2))
print("engines", sp.engines())
# no hardware I2C / SPI engine, but the soft ones on two pads work (the same as on the C3)
sp.enable_spi(1, 1, 3)
print("enable_spi(1, P14, TX) ->", sp.engines(), "MOSI out", sp.spi(1).mosi.mode == machine.Pin.OUT)
sp.disable("spi", 1)
sp.enable_i2c(2, "P14", "TX")
print("enable_i2c(2, P14, TX) ->", sp.engines(), type(sp.i2c(2)).__name__)
sp.disable("i2c", 2)
print("after disable", sp.engines())
u = sp.enable_uart(1, "TX", "RX", 9600)
print("enable_uart(1, TX, RX) ->", machine.UART.instances[-1].id, machine.UART.instances[-1].tx, machine.UART.instances[-1].rx_pin, machine.UART.instances[-1].baudrate)
