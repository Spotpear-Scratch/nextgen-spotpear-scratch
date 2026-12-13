# Fake `time`: the real clock without the sleeps, so driver reset/init delays cost nothing.
from utime import *


def sleep(s):
    pass


on_sleep = []  # callbacks(ms) a test registers to simulate what happens while a program sleeps


def sleep_ms(ms):
    for cb in on_sleep:
        cb(ms)


def sleep_us(us):
    pass
