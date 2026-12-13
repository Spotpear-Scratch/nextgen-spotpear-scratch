# board: SPOTPEARS3LCD128BOX
# set_speaker_mute() on the S3 LCD 1.28 BOX: the engines hold the output at volume 0 while muted (the set volume
# kept), the sampled gain follows, and the amplifier (GPIO46) switches with the mute state.
import machine
import spotpear as sp
import spotpear_engines as eng

print("API_VERSION", sp.API_VERSION, "muted at start", eng.muted(), "volume", eng.volume())
sp.set_volume(70)
print("set_volume(70) ->", eng.volume(), "codec volume", sp._volume)
print("mute(1) ->", sp.set_speaker_mute(1), "muted", eng.muted(), "effective volume", eng.volume(), "set", eng._volume,
      "codec volume", sp._volume, "pa pin", machine.Pin.levels.get(46))
print("mute(0) ->", sp.set_speaker_mute(0), "muted", eng.muted(), "effective volume", eng.volume(), "codec volume", sp._volume,
      "pa pin", machine.Pin.levels.get(46))
sp.set_speaker_mute(1)
sp.set_volume(30)
print("set_volume while muted -> effective", eng.volume(), "set", eng._volume, "codec", sp._volume)
print("unmute ->", sp.set_speaker_mute(0), "effective", eng.volume(), "codec", sp._volume)
