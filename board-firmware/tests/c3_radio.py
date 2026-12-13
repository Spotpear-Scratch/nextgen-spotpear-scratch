# board: SPOTPEARC3
# ESP-NOW radio: on/off/send/receive/channel/group and the bounded queue, with the fake espnow +
# network modules.
import espnow
import network
import spotpear as sp

sta = network.WLAN(network.STA_IF)
print("before radio_on: sta active", sta.active(), "receive ->", repr(sp.radio_receive()))
try:
    sp.radio_send("x")
except RuntimeError as e:
    print("RuntimeError:", e)

# ---- on: STA up, broadcast peer, irq hooked ---------------------------------------------------------
print("radio_on ->", sp.radio_on())
e = espnow.instances[-1]
print("sta active", sta.active(), "espnow active", e.active(), "peers", [p.hex() for p in e.peers], "irq", e._irq is not None)
print("radio_on again ->", sp.radio_on(), "instances", len(espnow.instances), "peers", len(e.peers))

# ---- send: group byte + payload, str and bytes, truncation --------------------------------------------
print("send str ->", sp.radio_send("hello"), e.sent[-1])
print("send bytes ->", sp.radio_send(b"\x01\x02"), e.sent[-1][1])
print("send number ->", sp.radio_send(42), e.sent[-1][1])
long = "x" * 300
print("send long ->", sp.radio_send(long), "len", len(e.sent[-1][1]), "max", sp.RADIO_MAX_LEN)
e.send_result = False
print("send failed ->", sp.radio_send("nope"))
e.send_result = True

# ---- receive: irq path, polling path, group filtering, order ---------------------------------------------
e.inject(b"\x00first")
e.inject(b"\x00second", fire_irq=False)
e.inject(b"\x07other group")
e.inject(b"\x00\xff\xfe bad utf8")
e.inject(b"")
print("receive", repr(sp.radio_receive()), repr(sp.radio_receive()), repr(sp.radio_receive()), "dropped", sp.radio_dropped())

# ---- queue overflow: RADIO_QUEUE_LEN kept, oldest dropped, counted --------------------------------------
for i in range(sp.RADIO_QUEUE_LEN + 4):
    e.inject(b"\x00m%d" % i)
got = []
while True:
    m = sp.radio_receive()
    if m == "":
        break
    got.append(m)
print("overflow kept", len(got), got[0], got[-1], "dropped", sp.radio_dropped())

# ---- channel ---------------------------------------------------------------------------------------
print("set_channel ->", sp.radio_set_channel(6), "sta channel", sta.channel, sta.log[-1])
for bad in (0, 14, "x"):
    try:
        sp.radio_set_channel(bad)
    except ValueError as err:
        print("ValueError:", err)
sta.connect("ssid", "key")
try:
    sp.radio_set_channel(11)
except RuntimeError as err:
    print("RuntimeError:", err)
sta.disconnect()
print("channel after failed change", sta.channel)

# ---- group ---------------------------------------------------------------------------------------
print("config group ->", sp.radio_config(group=7))
sp.radio_send("hi 7")
print("sent with group", e.sent[-1][1])
e.inject(b"\x00for group 0")
e.inject(b"\x07for group 7")
print("receive", repr(sp.radio_receive()), repr(sp.radio_receive()))
for bad in (-1, 256):
    try:
        sp.radio_config(group=bad)
    except ValueError as err:
        print("ValueError:", err)
print("config default ->", sp.radio_config())

# ---- off: espnow down, STA back off (radio_on started it), queue cleared -------------------------------
e.inject(b"\x00pending")
print("radio_off ->", sp.radio_off(), "espnow active", e.active(), "sta active", sta.active(), "receive", repr(sp.radio_receive()))
try:
    sp.radio_send("x")
except RuntimeError as err:
    print("RuntimeError:", err)

# ---- radio_on(channel=...) and a STA the user already activated stays up ----------------------------------
sta.active(True)
print("radio_on(3) ->", sp.radio_on(3), "channel", sta.channel, "new espnow", espnow.instances[-1] is not e)
sp.radio_off()
print("sta still active", sta.active())
