# board: SPOTPEARS3LCD128BOX
# The radio as MakeCode extensions reach it (board-firmware/compat, spotpear_compat_radio.h): the firmware's
# _radio_hook raises CODAL's datagram event for each queued message, _radio_take() gives the oldest as (bytes, rssi),
# messages that are not text stay queued for the extension and radio_receive() skips them.
import espnow
import spotpear as sp

print("take while off ->", sp._radio_take())
sp.radio_on()
e = espnow.instances[-1]
e.peers_table = {espnow.PEER_MAC: [-55, 0]}

events = []
sp._radio_hook = lambda: events.append(1)
e.inject(b"\x00text")
e.inject(b"\x00\xff\xfe binary")
e.inject(b"\x07other group")
print("events", len(events))
print("take ->", sp._radio_take())
print("take ->", sp._radio_take())
print("take ->", sp._radio_take())

# Python reads text and skips what is not
e.inject(b"\x00\x80 not text")
e.inject(b"\x00after")
print("receive ->", repr(sp.radio_receive()), "dropped", sp.radio_dropped())

# Without the hook (no extension), undecodable messages are dropped at once
sp._radio_hook = None
d = sp.radio_dropped()
e.inject(b"\x00\xff")
print("dropped +", sp.radio_dropped() - d, "take ->", sp._radio_take())
sp.radio_off()
