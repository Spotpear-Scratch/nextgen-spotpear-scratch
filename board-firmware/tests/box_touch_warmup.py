# board: SPOTPEARS3LCD128BOX
# A touch pin's first read on the S3: a new touch channel can answer a stale value before its first measurement
# (60074 on the BOX's GPIO 3, untouched 13920), which made the first pin_touched() say "touched". The board waits
# for the measurement the first time a pin is read as a touch pad.
import machine
import spotpear as sp

machine.TouchPad.warmup = 60074
machine.TouchPad.values[3] = 13920
print("first pin_touched(2), untouched ->", sp.pin_touched(2))
print("again ->", sp.pin_touched(2))
machine.TouchPad.values[3] = 50000
print("touched ->", sp.pin_touched(2))
