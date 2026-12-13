# board: SPOTPEARS3LCD128BOX
# Tones on the ES8311 codec (bench 2026-12-13; the user chose "both"): a softened square wave at full scale (a pure
# sine at 12000 was barely audible below ~500 Hz on the board's small speaker) and a tone_start() that returns at once
# (the codec output had none, so tone_start() played a blocking 10 s tone and the button's Meow came 10 s late).
# The tone is fed by a 20 ms soft timer, never by I2S's background (irq) mode: in MicroPython 1.24 irq(None) deletes
# the background task even inside i2s_channel_write, its lock stays taken and the next deinit hangs the board for good
# (seen on the BOX: a click's tone_stop() hung it).
import machine
import spotpear as sp

buf = sp.tone_samples(262)
peak = max(abs(v) for v in buf)
near = sum(1 for v in buf if abs(v) > peak * 9 // 10)
steps = max(abs(buf[2 * (i + 1)] - buf[2 * i]) for i in range(len(buf) // 2 - 1))
print("full scale", peak >= 28000, "| mostly at the rails (square)", near * 10 >= len(buf) * 7,
      "| ramped edges (softened)", steps < peak)

sp.set_sound_output("codec:1")
timers = len(machine.Timer.instances)
sp.tone_start(440)
i2s = machine.I2S.instances[-1]
t = machine.Timer.instances[-1]
print("tone_start: primed", len(i2s.written) >= 1, "| no I2S background mode", i2s.handler is None,
      "| a 20 ms feed timer", len(machine.Timer.instances) > timers and t.mode == machine.Timer.PERIODIC and t.period == 20)
n = len(i2s.written)
t.callback(t)  # a tick: the next slice of the tone, continuing where the last one stopped
frames = sum(len(b) for b in i2s.written[n:]) // 4
print("a tick writes about a tick's worth", 16000 * 20 // 1000 <= frames <= 16000 * 40 // 1000, "| whole frames",
      all(len(b) % 4 == 0 for b in i2s.written))
sp.tone_stop()
print("tone_stop: feed stopped", t.callback is None, "| output released", not i2s.alive)
sp.play_tone(880, 200)  # the blocking tone still plays its 200 ms worth
p = machine.I2S.instances[-1]
print("play_tone 200 ms writes", sum(len(b) for b in p.written) // 4 >= 16000 * 200 // 1000, "frames or more")
