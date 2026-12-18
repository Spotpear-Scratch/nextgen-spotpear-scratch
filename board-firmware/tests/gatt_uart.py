# board: SPOTPEARS3LCD128BOX
# spotpear_gatt against the fake bluetooth.BLE: the BLE REPL (ble_serial) and CODAL's Bluetooth UART service sharing
# one GATT table, the UART's buffers, delimiters and events, indications of 20 bytes, advertising, security and the
# REPL stopping while an extension still uses Bluetooth.
import bluetooth
import ble_serial as bs
import spotpear_gatt as g

events = []
g._event_hook = lambda ident, value: events.append((ident, value))

ble = bluetooth.BLE()
s = bs.BLESerial(ble=ble, board="LCD128BOX", board_id=0, fw=(0, 1, 0), rx_ring=256, tx_ring=256)
s.start(dupterm=False)
print("serial", s.h_txd, "adverts", len(ble.adverts), "running", g.running(), g.uart_status(0))
print("before start", g.uart_status(2), g.uart_send(b"x"), g.uart_read(), g.uart_read(10, b";"))

g.uart_start()
g.uart_start()  # a second start changes nothing
print("registrations", ble.registrations, "services", [svc[0].value[:8] for svc in ble.services])
uart = ble.services[1][1]
print("uart chars", [(c[0].value[:8], c[1]) for c in uart])
u = g._uart
print("serial moved", s.h_txd, "uart handles", u.tx_h, u.rx_h, "rx append", ble.append[u.rx_h])
print("advert kept", len(ble.adverts), ble.adverts[-1][1][5:].decode())
print("security", g.security(), "rx flags by mode", [hex(g._rx_flags(m)) for m in (1, 2, 3)])
try:
    g.set_security(3)
except RuntimeError as e:
    print("RuntimeError", e)

ble.connect(5)
print("connected", g.connected(), g.uart_status(1), events)
events.clear()

# the central writes: delimiters, bytes buffered, reads with and without delimiters
g.uart_event(b";!", 0)
ble.write(u.rx_h, b"hello;wor")
print("rx", g.uart_status(2), events)
events.clear()
print("until", g.uart_read(61, b";"), "left", g.uart_status(2), "none", g.uart_read(61, b"!"))
g.uart_event(None, 3)
ble.write(u.rx_h, b"ld!")
print("events", events)
events.clear()
print("until", g.uart_read(61, b"!"), "read", g.uart_read(), "empty", g.uart_read())
ble.write(u.rx_h, b"x" * 20)
ble.write(u.rx_h, b"y" * 20)
ble.write(u.rx_h, b"z" * 20)
ble.write(u.rx_h, b"w" * 5)
print("full", g.uart_status(2), events, "first", g.uart_read(3), "rest", len(g.uart_read()))
events.clear()

# sending: 20-byte indications, one on the air until confirmed, 60 bytes queued at most
print("send", g.uart_send(b"a" * 50), "queued", g.uart_status(3), "indicated", [len(d) for d in ble.indicated(u.tx_h)])
print("more", g.uart_send(b"b" * 30), "queued", g.uart_status(3))
ble.indicate_done(u.tx_h)
ble.indicate_done(u.tx_h)
print("after 2 done", [len(d) for d in ble.indicated(u.tx_h)], "queued", g.uart_status(3))
ble.indicate_done(u.tx_h)
ble.indicate_done(u.tx_h)
print("all", b"".join(ble.indicated(u.tx_h)) == b"a" * 50 + b"b" * 10, "queued", g.uart_status(3))
ble.indicate_done(u.tx_h)

# the REPL's service keeps working beside it
ble.write(s.h_txd, b"1+1\r\n")
print("serial got", s.read())

# no new service while a central is connected; the others keep theirs
try:
    g.add(((bluetooth.UUID("1234"), ((bluetooth.UUID("5678"), 2),)),))
except OSError as e:
    print("busy", e.args[0], "registrations", ble.registrations, "owners", len(g._owners))

n = len(ble.adverts)
ble.disconnect()
print("disconnected", g.connected(), events, "adverts", len(ble.adverts) - n, "send", g.uart_send(b"q"))
try:
    g.uart_write(b"q")
except OSError as e:
    print("uart_write", e.args[0])
events.clear()

# the REPL stops: the UART service stays and is advertised on its own
s.stop()
print("after serial stop", ble.active(), "owners", len(g._owners), "services", [svc[0].value[:8] for svc in ble.services])
print("advert", ble.adverts[-1][1][5:].decode(), ble.adverts[-1][2].hex())
ble.connect(6)
ble.write(g._uart.rx_h, b"ok\n")
print("still serves", g.uart_read(61, b"\n"))
ble.disconnect()

# passkey pairing prints and passes the key; bonding keys stay in RAM
g._uart = None
g.set_security(3)
print("security", g.security())
try:
    g.set_security(4)
except ValueError as e:
    print("ValueError", e)
r = ble.handler(30, (1, b"key", b"secret"))
print("set secret", r, ble.handler(29, (1, 0, b"key")), ble.handler(29, (1, 0, None)), ble.handler(29, (1, 1, None)))
import random
random.seed(1)
ble.handler(31, (6, 3, 0))
print("passkey", len(g.passkey()), ble.passkeys[-1][0], ble.passkeys[-1][1], ble.passkeys[-1][2] == int(g.passkey()))
