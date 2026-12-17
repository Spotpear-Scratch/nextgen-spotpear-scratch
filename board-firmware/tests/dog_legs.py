# board: SPOTPEARS3AIDOG
# dog.py through spotpear: the four leg servos on 50 Hz PWM, the leg angle -> pulse width (mirror, trim, range),
# smooth moves, poses, the trot and letting go. Importing moves nothing.
import machine
import dog
import spotpear as sp

sleeps = []
dog._sleep_ms = sleeps.append
print("pins", sorted(dog.LEG_PINS.items()), "nothing powered at import", dog.powered(), len(machine.PWM.instances))

print("pulses leg 1:", [dog.pulse_us(1, a) for a in (0, 45, 90, 135, 180)])
print("pulses leg 2 (mirrored):", [dog.pulse_us(2, a) for a in (0, 90, 180)])
print("clamped", dog.pulse_us(1, -20), dog.pulse_us(1, 999))

print("set_leg", sp.set_leg(1, 45), sp.leg_angle(1), "powered", dog.powered())
p = machine.PWM.instances[-1]
print("pwm", p.pin, p.freq(), p.duty_u16(), "= 1000 us of 20 ms", p.duty_u16() == 1000 * 65535 // 20000)

print("trim", sp.set_leg_trim(1, 5), dog.pulse_us(1, 90), sp.set_leg_trim(1, 99))
sp.set_leg_trim(1, 0)

del sleeps[:]
sp.move_leg(3, 150, 200)
print("move_leg 200 ms:", len(sleeps), "sleeps of", sleeps[0], "ms, angle", sp.leg_angle(3))

print("pose", sp.dog_pose("sit"), [sp.leg_angle(n) for n in (1, 2, 3, 4)])
print("pose", sp.dog_pose("lie down"), [sp.leg_angle(n) for n in (1, 2, 3, 4)])
print("pose", sp.dog_pose("Stand"), [sp.leg_angle(n) for n in (1, 2, 3, 4)], "powered", dog.powered())
try:
    sp.dog_pose("jump")
except ValueError as e:
    print("ValueError", e)

seen = []
_move = dog.move
def spy(targets, ms=300):
    seen.append((sorted(targets.items()), ms))
    _move(targets, ms)
dog.move = spy
sp.dog_walk("forward", 2, 100)
print("walk forward 2 at 100:", len(seen), "moves", seen[0], seen[1], "last", seen[-1])
del seen[:]
sp.dog_walk("left", 1, 1)
print("turn left 1 at 1:", seen[0])
dog.move = _move
for bad in (("up", 1), ("forward", "x")):
    try:
        sp.dog_walk(*bad)
    except ValueError as e:
        print("ValueError", e)
try:
    sp.set_leg(5, 90)
except ValueError as e:
    print("ValueError", e)

sp.relax_legs(2)
print("relax 2", dog.powered())
sp.relax_legs()
print("relax all", dog.powered(), all(not q.alive for q in machine.PWM.instances))
sp.dog_wave(1)
print("wave", dog.powered(), sp.leg_angle(2))
