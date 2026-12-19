# Guided check of the Pybit robot car on a micro:bit V2, with the pack's pybit.py on the board.
# A person follows the steps: the display shows the step's number, button A runs it, button B skips it, and a
# step left alone for 10 minutes is skipped. Results are printed on the serial console.
#
#   MODE = "line"    the three line sensors: white paper, a black line under the middle one, lifted
#   MODE = "sonar"   the sonar with a hand at 10, 20 and 30 cm, then nothing in front
#   MODE = "motors"  each wheel at 40% for 1.5 s, with the micro:bit's microphone and accelerometer as the
#                    witness. HOLD THE ROBOT IN THE AIR: the wheels turn.
#   MODE = "all"     the three in that order (the default)
#   MODE = "info"    only the Pybit's version and battery voltage (no steps, nothing moves)
#
# Run from the host (openblocks/packages/spotpear-boards/README.md, "The Pybit pack"):
#   mpremote connect /dev/ttyACM1 resume exec "MODE = 'sonar'" run pybit_check.py
from microbit import display, button_a, button_b, microphone, accelerometer, Image
import utime
import pybit

try:
    MODE  # noqa: F821 (set by the host before the script runs)
except NameError:
    MODE = "all"

STEP_TIMEOUT_MS = 10 * 60 * 1000
SPEED = 40  # percent
RUN_MS = 1500


def wait_button(step):
    """Show the step; True when A is pressed, False on B or after STEP_TIMEOUT_MS."""
    display.show(str(step))
    button_a.was_pressed()
    button_b.was_pressed()
    start = utime.ticks_ms()
    while utime.ticks_diff(utime.ticks_ms(), start) < STEP_TIMEOUT_MS:
        if button_a.was_pressed():
            display.show(Image.YES)
            utime.sleep_ms(600)
            return True
        if button_b.was_pressed():
            print("step", step, "skipped")
            return False
        utime.sleep_ms(20)
    print("step", step, "timed out")
    return False


def line_check():
    for step, what in ((1, "white paper under all three"), (2, "a black line under the middle one"),
                       (3, "lifted, nothing under")):
        if wait_button(step):
            print("line", step, what, "tracking", [pybit.tracking() for _ in range(10)])


def sonar_check():
    for step, what in ((4, "hand at 10 cm"), (5, "hand at 20 cm"), (6, "hand at 30 cm"), (7, "nothing in front")):
        if wait_button(step):
            readings = [pybit.sonar("cm") for _ in range(9)]
            middle = sorted(readings)[4]
            print("sonar", step, what, "cm", readings, "median", middle)
            display.scroll(str(middle) + "cm", delay=90)


def listen(ms):
    """The loudest and mean sound level, and how much the acceleration wobbles (sum of |change| per sample)."""
    microphone.sound_level()
    n = loud = total = wobble = 0
    last = accelerometer.get_values()
    start = utime.ticks_ms()
    while utime.ticks_diff(utime.ticks_ms(), start) < ms:
        level = microphone.sound_level()
        loud = max(loud, level)
        total += level
        now = accelerometer.get_values()
        wobble += abs(now[0] - last[0]) + abs(now[1] - last[1]) + abs(now[2] - last[2])
        last = now
        n += 1
        utime.sleep_ms(10)
    return {"loud": loud, "mean": total // n, "wobble": wobble // n}


def stop_wheels():
    pybit.wheel_stop("left")
    pybit.wheel_stop("right")


def motor_check():
    # The robot must be held in the air.
    if not wait_button("M"):
        return
    try:
        utime.sleep_ms(1500)
        print("motors idle", listen(1500))
        for which in ("left", "right"):
            # The display faces the robot's front (the sonar side): the robot's left is the display's right.
            display.show(Image.ARROW_E if which == "left" else Image.ARROW_W)
            pybit.wheel(which, "forward", SPEED)
            print("motors", which, "wheel at", SPEED, listen(RUN_MS), "battery mV", pybit.battery_voltage())
            stop_wheels()
            display.clear()
            print("motors after", which, listen(1000))
    finally:
        stop_wheels()


print("mode", MODE, "version", pybit.version(), "battery mV", pybit.battery_voltage())
if MODE not in ("line", "sonar", "motors", "all", "info"):
    print("unknown MODE", MODE, "(line, sonar, motors, all or info)")
if MODE in ("line", "all"):
    line_check()
if MODE in ("sonar", "all"):
    sonar_check()
if MODE in ("motors", "all"):
    try:
        motor_check()
    finally:
        stop_wheels()
display.show(Image.HAPPY)
print("done")
