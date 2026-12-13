# board: SPOTPEARC3
# set_speaker_mute() on the C3 (no amplifier line): the engines hold the sound output at volume 0 while muted.
import spotpear as sp
import spotpear_engines as eng

print("API_VERSION", sp.API_VERSION, "hook", eng.MUTE_HOOK, "muted", eng.muted())
sp.set_volume(80)
print("mute(1) ->", sp.set_speaker_mute(1), eng.muted(), "effective", eng.volume(), "set", eng._volume)
print("mute(0) ->", sp.set_speaker_mute(0), eng.muted(), "effective", eng.volume())
