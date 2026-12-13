# Fake of cmodules/spotpear_pdm: a DMA ring of RING_BYTES with write() taking what fits, an irq
# handler the test fires with drain(), and the C tone generator reduced to a log.
BUF_BYTES = 512
RING_BYTES = BUF_BYTES * 8

state = {"active": False, "dout": None, "rate": None, "clk": -1, "port": 0, "queued": 0,
         "handler": None, "tone": None, "volume": 100}
log = []
written = bytearray()


def _reset_log():
    global written
    del log[:]
    written = bytearray()


def start(dout, rate, clk=-1, port=0):
    if rate < 8000 or rate > 48000:
        raise ValueError("rate must be 8000..48000 Hz")
    stop()
    state.update(active=True, dout=dout, rate=rate, clk=clk, port=port, queued=0)
    log.append(("start", dout, rate, clk))


def write(buf, timeout_ms=0):
    if not state["active"]:
        raise OSError("pdm not started")
    room = RING_BYTES - state["queued"]
    n = min(len(buf), room)
    if n:
        written.extend(bytes(buf[:n]))  # the module-level bytearray _reset_log() replaces
        state["queued"] += n
    return n


def irq(handler):
    if handler is not None and not callable(handler):
        raise TypeError("handler must be callable or None")
    state["handler"] = handler


def tone_start(freq):
    if not state["active"]:
        raise OSError("pdm not started")
    state["tone"] = int(freq) if freq > 0 else None
    log.append(("tone_start", int(freq)))


def tone_stop():
    state["tone"] = None
    log.append(("tone_stop",))


def set_volume(percent):
    state["volume"] = max(0, min(100, int(percent)))
    return state["volume"]


def queued():
    return state["queued"] if state["active"] else 0


def stop():
    if state["active"]:
        log.append(("stop",))
    state.update(active=False, queued=0, tone=None, handler=None)


def active():
    return state["active"]


# ---- test helpers --------------------------------------------------------------------------------

def drain(nbytes=BUF_BYTES):
    """The DMA sent nbytes: free them and run the handler as the C dispatch would."""
    if not state["active"]:
        return
    state["queued"] = max(0, state["queued"] - nbytes)
    if state["handler"] is not None:
        state["handler"](None)


def drain_all():
    """Keep draining until the handler stops refilling the ring."""
    for _ in range(10000):
        before = len(written)
        drain(RING_BYTES)
        if len(written) == before and state["queued"] == 0:
            return
    raise RuntimeError("drain_all: the handler never stopped feeding")
