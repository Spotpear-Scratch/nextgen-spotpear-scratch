# Direct mode GATT server against the fake bluetooth.BLE: service layout, INFO, credits,
# TXD/RXD flow, CTRL_LINES edges, LINE_CODING handling, disconnect.
import bluetooth
import machine
import ble_serial as bs

def run_scheduled():
    for _ in range(5):
        pass

ble = bluetooth.BLE()
resets = []
s = bs.BLESerial(ble=ble, board="AMOLED143", board_id=0, fw=(0, 1, 0), rx_ring=256, tx_ring=256,
                 on_dtr=lambda: resets.append("soft"), on_rts=lambda: resets.append("hard"))
s.start(dupterm=False)
print("name", s.name, "active", ble.active(), "gap_name", ble.cfg.get("gap_name"), "mtu", ble.cfg.get("mtu"))
svc = ble.services[0]
print("service", svc[0], [(c[0].value[4:8], c[1]) for c in svc[1]])
print("handles", sorted(s.handles.items()))
print("txd append", ble.append[s.h_txd], "line status", ble.values[s.h_line_status].hex(),
      "line coding", ble.values[s.h_line_coding].hex(), "ctrl", ble.values[s.h_ctrl].hex())
print("info", bs.decode_info(ble.values[s.h_info]))
print("advert", ble.adverts[-1][0], ble.adverts[-1][1].hex(), ble.adverts[-1][2][:2].hex(), ble.adverts[-1][3])

# connect: credits reset, initial grant = free rx ring
ble.connect(7)
print("conn", s.conn, "grant notify", ble.notified(s.h_credits), "grant", s._grant)
ble.mtu(247)
print("mtu -> max_payload", s.max_payload, bs.decode_info(ble.values[s.h_info])["max_payload"])

# host -> target: TXD writes land in the stream, dupterm reads them, credits replenish at 25%
ble.write(s.h_txd, b"print(1)\r\n")
print("any", s.any(), "poll", s.ioctl(3, 0))
buf = bytearray(4)
print("readinto", s.readinto(buf), bytes(buf), "read", s.read(), "readinto empty", s.readinto(buf), "poll", s.ioctl(3, 0))
ble.write(s.h_txd, b"x" * 60)
s.read()
print("replenish after 25%", ble.notified(s.h_credits), "grant", s._grant)

# target -> host: unthrottled until the host writes CREDITS, chunked by max_payload
n = s.write(b"a" * 500)
print("write", n, "notifies", [len(d) for d in ble.notified(s.h_rxd)], "pending", len(s._tx))
ble.notifies.clear()
ble.write(s.h_credits, bs.encode_credits(100))
print("throttled", s._throttled, "credits left", s._host_credits, "notified", [len(d) for d in ble.notified(s.h_rxd)])
s.write(b"b" * 150)
print("pending", len(s._tx), "notified", [len(d) for d in ble.notified(s.h_rxd)])
ble.write(s.h_credits, bs.encode_credits(1000))
print("after grant pending", len(s._tx), "notified", [len(d) for d in ble.notified(s.h_rxd)], "credits", s._host_credits)
ble.write(s.h_credits, bs.encode_credits(0))
print("zero resets credits", s._host_credits)

# overflow: target->host ring full -> RX_OVERFLOW sticky shown once
ble.notifies.clear()
s.write(b"c" * 300)
print("overflow status", [d.hex() for d in ble.notified(s.h_status)], "status now", s.status, "kept", len(s._tx))
s._tx = bytearray()

# CTRL_LINES: rising edges only
ble.write(s.h_ctrl, bytes([bs.CTRL_DTR]))
run_scheduled()
ble.write(s.h_ctrl, bytes([bs.CTRL_DTR]))  # still high: no new edge
run_scheduled()
ble.write(s.h_ctrl, bytes([0]))
ble.write(s.h_ctrl, bytes([bs.CTRL_RTS | bs.CTRL_BREAK | bs.CTRL_POWER]))
run_scheduled()
print("resets", resets, "ctrl", ble.values[s.h_ctrl].hex())

# LINE_CODING: valid stored, invalid restored + ERROR status
ble.notifies.clear()
ble.write(s.h_line_coding, bs.encode_line_coding(9600, 0, 2, 7))
print("line coding", s.line_coding, ble.values[s.h_line_coding].hex())
ble.write(s.h_line_coding, bs.encode_line_coding(10, 0, 0, 8))
print("bad line coding", s.line_coding, ble.values[s.h_line_coding].hex(), [d.hex() for d in ble.notified(s.h_status)])
ble.write(s.h_line_coding, b"\x01\x02")
print("short line coding", ble.values[s.h_line_coding].hex())

# host writes more than granted / than fits: TX_OVERFLOW, data truncated to the ring
ble.notifies.clear()
s._grant = 4
ble.write(s.h_txd, b"z" * 300)
print("tx overflow", [d.hex() for d in ble.notified(s.h_status)], "kept", s.any())

# disconnect: lines released, advertising again
ble.disconnect()
print("disconnected", s.conn, s.ctrl, "adverts", len(ble.adverts))
print("write while disconnected", s.write(b"q"), len(s._tx))
s.stop()
print("stopped", ble.active(), s.started)

# module-level start/stop with the default timer path
ble2 = bluetooth.BLE()
m = bs.start(board="AMOLED143", ble=ble2, dupterm=False)
print("module start", m.name, bs.serial() is m, bs.start(ble=ble2, dupterm=False) is m)
bs.stop()
print("module stop", bs.serial(), ble2.active())
