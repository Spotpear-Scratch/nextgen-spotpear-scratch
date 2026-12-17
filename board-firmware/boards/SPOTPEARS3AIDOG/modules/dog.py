# dog.py - the AI Dog's four leg servos: angles, poses and simple gaits. WORK IN PROGRESS: written before the dog
# arrived (README.ESP32-S3-AI-Dog.md); nothing here has moved a real leg yet.
#
# Each leg is one hip servo on a 50 Hz PWM (machine.PWM), powered straight from the battery (4.2 V). The servos are
# taken to be 180-degree position servos (the XiaoZhi dog designs use those): a pulse of SERVO_MIN_US..SERVO_MAX_US
# sets 0..180 degrees. A 360-degree continuous servo would turn instead of holding an angle (TO VERIFY).
#
# Angles in this module and in the blocks are the leg's, not the servo's: 90 is the leg straight down, more swings
# the foot forward (towards the head), less backward, on all four legs. The right-hand servos are mounted mirrored,
# so MIRROR flips them; TRIM corrects each servo's mounting by a few degrees.
#
# A leg's servo is switched on by its first move and stays powered (holding its angle) until relax() or a soft
# reset (MicroPython stops every PWM then). Nothing moves at import or at boot.
import machine
import time

# ---- configuration (TO VERIFY on the real dog) -------------------------------------------------------------------
# Leg number -> GPIO: 1 front left, 2 front right, 3 back left, 4 back right (from the pin list).
LEG_PINS = {1: 17, 2: 13, 3: 18, 4: 14}
LEG_NAMES = {1: "front left", 2: "front right", 3: "back left", 4: "back right"}
SERVO_FREQ = 50  # Hz, standard hobby servos
SERVO_MIN_US = 500  # TO VERIFY on the real dog: pulse for 0 degrees (SG90-type servos take 500..2500 us)
SERVO_MAX_US = 2500  # TO VERIFY on the real dog: pulse for 180 degrees
MIRROR = {1: False, 2: True, 3: False, 4: True}  # TO VERIFY on the real dog: which servos turn the other way
TRIM = {1: 0, 2: 0, 3: 0, 4: 0}  # TO VERIFY on the real dog: degrees added to each leg after assembly
ANGLE_MIN = 0  # the leg's range in degrees; narrow it if a leg hits the body (TO VERIFY on the real dog)
ANGLE_MAX = 180
STEP_MS = 20  # one interpolation step of a smooth move (one servo period)

# Poses: leg -> angle. TO VERIFY on the real dog: the angles are a first guess from the leg geometry.
POSES = {
    "stand": {1: 90, 2: 90, 3: 90, 4: 90},
    "sit": {1: 90, 2: 90, 3: 150, 4: 150},  # back feet forward under the body: the rear goes down
    "lie": {1: 170, 2: 170, 3: 10, 4: 10},  # front feet forward, back feet back: the belly on the floor
    "bow": {1: 160, 2: 160, 3: 90, 4: 90},  # front feet forward: the chest goes down, a play bow
}
# Gait: one step is two phases of the diagonal pairs (a trot). Leg -> sign of its swing in the first phase.
GAIT_AMPLITUDE = 25  # degrees either side of straight down (TO VERIFY on the real dog)
TROT = {1: 1, 2: -1, 3: -1, 4: 1}
# Which way each leg swings for a direction: forward as the trot, backward reversed, turning with one side reversed
# (TO VERIFY on the real dog: which side to reverse for a left turn).
DIRECTIONS = {
    "forward": {1: 1, 2: 1, 3: 1, 4: 1},
    "backward": {1: -1, 2: -1, 3: -1, 4: -1},
    "left": {1: -1, 2: 1, 3: -1, 4: 1},
    "right": {1: 1, 2: -1, 3: 1, 4: -1},
}

_pwm = {}  # leg -> machine.PWM while the servo is powered
_angle = {1: 90, 2: 90, 3: 90, 4: 90}  # last angle asked for, per leg
_sleep_ms = time.sleep_ms  # tests replace it


def _leg(leg):
    leg = int(leg)
    if leg not in LEG_PINS:
        raise ValueError("leg must be 1 (front left), 2 (front right), 3 (back left) or 4 (back right), got %d" % leg)
    return leg


def _clamp(angle):
    return max(ANGLE_MIN, min(ANGLE_MAX, int(round(angle))))


def pulse_us(leg, angle):
    """The pulse width that puts a leg at an angle: trim, mirror, then 0..180 -> SERVO_MIN_US..SERVO_MAX_US."""
    leg = _leg(leg)
    a = _clamp(angle) + TRIM[leg]
    if MIRROR[leg]:
        a = 180 - a
    a = max(0, min(180, a))
    return SERVO_MIN_US + (SERVO_MAX_US - SERVO_MIN_US) * a // 180


def _write(leg, angle):
    duty = pulse_us(leg, angle) * 65535 * SERVO_FREQ // 1_000_000
    p = _pwm.get(leg)
    if p is None:
        p = machine.PWM(machine.Pin(LEG_PINS[leg]), freq=SERVO_FREQ, duty_u16=duty)
        _pwm[leg] = p
    else:
        p.duty_u16(duty)
    _angle[leg] = _clamp(angle)


def set_angle(leg, angle):
    """Put one leg at an angle (0..180, 90 = straight down) at once."""
    leg = _leg(leg)
    _write(leg, angle)
    return _angle[leg]


def angle(leg):
    """The angle last asked of a leg (90 before any move)."""
    return _angle[_leg(leg)]


def move(targets, ms=300):
    """Move several legs together to {leg: angle} over ms milliseconds, in STEP_MS steps (blocking)."""
    targets = {_leg(k): _clamp(v) for k, v in targets.items()}
    start = {leg: _angle[leg] for leg in targets}
    steps = max(1, int(ms) // STEP_MS)
    for i in range(1, steps + 1):
        for leg, end in targets.items():
            a = start[leg] + (end - start[leg]) * i // steps
            if leg not in _pwm or a != _angle[leg] or i == steps:
                _write(leg, a)
        if i < steps:
            _sleep_ms(STEP_MS)


def pose(name, ms=400):
    """One of POSES by name ("stand", "sit", "lie", "bow"), reached smoothly."""
    key = str(name).strip().lower()
    if key == "lie down":
        key = "lie"
    if key not in POSES:
        raise ValueError("pose must be one of %s, got %r" % (", ".join(sorted(POSES)), name))
    move(POSES[key], ms)
    return key


def phase_ms(speed):
    """Duration of one gait phase for a speed 1..100 (100 = fastest)."""
    speed = max(1, min(100, int(speed)))
    return 600 - 5 * speed


def walk(direction="forward", steps=1, speed=50):
    """Trot `steps` steps "forward", "backward", "left" or "right" (blocking), then stand."""
    key = str(direction).strip().lower()
    if key not in DIRECTIONS:
        raise ValueError("direction must be forward, backward, left or right, got %r" % direction)
    sign = DIRECTIONS[key]
    ms = phase_ms(speed)
    for _ in range(max(0, int(steps))):
        for phase in (1, -1):
            move({leg: 90 + phase * TROT[leg] * sign[leg] * GAIT_AMPLITUDE for leg in LEG_PINS}, ms)
    move(POSES["stand"], ms)
    return int(steps)


def wave(times=3, leg=2):
    """Sit and wave a front leg (2 = front right) `times` times, then sit."""
    leg = _leg(leg)
    pose("sit")
    for _ in range(max(0, int(times))):
        move({leg: 170}, 200)
        move({leg: 130}, 200)
    move({leg: POSES["sit"][leg]}, 200)


def relax(leg=0):
    """Stop the pulses of one leg (1..4) or of all (0): the servo goes limp and draws no holding current."""
    legs = list(_pwm) if int(leg) == 0 else [_leg(leg)]
    for n in legs:
        p = _pwm.pop(n, None)
        if p is not None:
            p.deinit()


def powered():
    """The legs whose servo is being driven, in order."""
    return sorted(_pwm)
