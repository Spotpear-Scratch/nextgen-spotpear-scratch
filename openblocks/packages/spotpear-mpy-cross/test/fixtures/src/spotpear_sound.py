# spotpear_sound: plays a project's sound files through the sound output (docs/design-engines-and-
# packs.md decisions 11, 13, 14, 16, 17). Sounds live at /assets/sounds/<sprite>/<name>.wav as mono
# IMA ADPCM (format 0x11, 256-byte blocks) or 16-bit PCM; the editor writes them like costumes.
# Playback is pumped from the output's "need more" callback (the PDM module schedules it from its
# DMA "sent" interrupt; an output without on_need() gets a 20 ms soft timer): each pump reads the
# next block, decodes it in C (spotpear_adpcm, the volume applied as a gain) and writes what the
# ring takes, keeping the rest for the next call. One voice: a new sound or a tone replaces what
# plays. sound_play(name, wait=True) returns when the ring has drained.
import time

import spotpear_engines

try:
    import spotpear_adpcm
except ImportError:  # a host without the C module: PCM files still play, ADPCM ones cannot
    spotpear_adpcm = None

SOUND_DIR = "/assets/sounds"
INDEX_FILE = "index.json"
PCM_CHUNK = 2048
TIMER_PERIOD_MS = 20
WAVE_PCM = 1
WAVE_IMA_ADPCM = 0x11

_cur = None  # the playing sound: a dict, or None
_pcm = bytearray(1024)  # decoded block (505 samples) or a PCM chunk; grown when a file needs more
_index = None  # name -> file from SOUND_DIR/index.json, read once (an upload restarts the board)


def safe_name(name):
    """The file stem the editor writes for a Scratch name (device-link safeName): ASCII letters, digits,
    _ and - kept, anything else _, at most 32 characters, never empty."""
    out = "".join(c if ("a" <= c <= "z" or "A" <= c <= "Z" or "0" <= c <= "9" or c in "_-") else "_"
                  for c in str(name)[:32])
    return out or "_"


def _read_index():
    global _index
    if _index is None:
        _index = {}
        try:
            import json

            with open(SOUND_DIR + "/" + INDEX_FILE) as f:
                for entry in json.load(f).get("sounds", []):
                    if isinstance(entry, dict) and "name" in entry and "file" in entry:
                        _index[entry["name"]] = entry["file"]
        except (OSError, ValueError):
            pass
    return _index


def sound_path(name):
    """The file of a sound the editor uploaded: by its Scratch name through index.json, else
    <SOUND_DIR>/<safe name>.wav (a path with "/" or ".wav" is taken as given, under SOUND_DIR)."""
    name = str(name).strip()
    if "/" in name or name.lower().endswith(".wav"):
        name = name.strip("/")
        return SOUND_DIR + "/" + (name if name.lower().endswith(".wav") else name + ".wav")
    file = _read_index().get(name)
    return SOUND_DIR + "/" + (file if file else safe_name(name) + ".wav")


def wav_open(path):
    """Open a WAV: (file, fmt_tag, rate, block_align, data_end); the file is at the first sample."""
    import struct

    f = open(path, "rb")
    try:
        riff = f.read(12)
        if len(riff) < 12 or riff[0:4] != b"RIFF" or riff[8:12] != b"WAVE":
            raise ValueError("%s is not a WAV file" % path)
        fmt_tag = rate = block_align = channels = bits = None
        while True:
            hdr = f.read(8)
            if len(hdr) < 8:
                raise ValueError("%s has no data chunk" % path)
            cid, size = struct.unpack("<4sI", hdr)
            if cid == b"fmt ":
                fmt = f.read(size)
                fmt_tag, channels, rate, _, block_align, bits = struct.unpack("<HHIIHH", fmt[:16])
            elif cid == b"data":
                if fmt_tag is None:
                    raise ValueError("%s: data before fmt" % path)
                if channels != 1:
                    raise ValueError("%s: %d channels; the boards play mono" % (path, channels))
                if fmt_tag == WAVE_PCM and bits != 16:
                    raise ValueError("%s: %d-bit PCM; the boards play 16-bit" % (path, bits))
                if fmt_tag not in (WAVE_PCM, WAVE_IMA_ADPCM):
                    raise ValueError("%s: WAV format 0x%x; the boards play PCM or IMA ADPCM" % (path, fmt_tag))
                if fmt_tag == WAVE_IMA_ADPCM and spotpear_adpcm is None:
                    raise RuntimeError("this image has no ADPCM decoder")
                return f, fmt_tag, rate, block_align, f.tell() + size
            else:
                f.seek(size + (size & 1), 1)
    except Exception:
        f.close()
        raise


def sound_play(name, wait=False):
    """Play /assets/sounds/<name>.wav on the sound output; wait=True blocks until it has drained."""
    global _cur, _pcm
    out = spotpear_engines.sampled_output()
    if out is None:
        current = spotpear_engines.sound_output_name()
        raise RuntimeError("%s plays notes only: add a PDM output block for sounds" % current if current
                           else "no sound output: add a PDM output block")
    sound_stop()
    if hasattr(out, "tone_stop"):
        out.tone_stop()
    path = sound_path(name)
    try:
        f, fmt_tag, rate, block_align, end = wav_open(path)
    except OSError:
        raise RuntimeError("sound %r is not on the board (%s): is it in the project, and does a block play it?"
                           % (name, path))
    need = spotpear_adpcm.samples_per_block(block_align) * 2 if fmt_tag == WAVE_IMA_ADPCM else PCM_CHUNK
    if len(_pcm) < need:
        _pcm = bytearray(need)
    out.start(rate, 1)
    st = {"f": f, "fmt": fmt_tag, "block": block_align, "end": end, "out": out, "pending": None,
          "done": False, "timer": None}
    _cur = st
    if hasattr(out, "on_need"):
        out.on_need(_pump)
    else:
        import machine

        st["timer"] = machine.Timer(-1)
        st["timer"].init(mode=machine.Timer.PERIODIC, period=TIMER_PERIOD_MS, callback=_pump)
    _pump()
    if wait:
        while _cur is st and sound_playing():
            _pump()
            time.sleep_ms(5)


def _read_chunk(st):
    """The next decoded chunk as a memoryview of _pcm, or None at the end of the file (or once it is closed)."""
    f = st.get("f")
    if f is None:
        return None
    left = st["end"] - f.tell()
    if left <= 0:
        return None
    gain = spotpear_engines.volume()
    if st["fmt"] == WAVE_IMA_ADPCM:
        raw = f.read(min(st["block"], left))
        if len(raw) < 4:
            return None
        n = spotpear_adpcm.decode_block(raw, _pcm, gain)
        return memoryview(_pcm)[: n * 2]
    n = f.readinto(memoryview(_pcm)[: min(PCM_CHUNK, left)])
    if not n:
        return None
    n &= ~1
    view = memoryview(_pcm)[:n]
    if gain != 100 and spotpear_adpcm is not None:
        spotpear_adpcm.scale(view, gain)
    return view


_pumping = False


def _pump(_=None):
    """Feed the output until its ring is full or the file ends (the callback and the wait loop).

    Not re-entrant: the timer (an output without on_need) or the output's callback runs _pump between two
    bytecodes of a _pump already in progress on the main thread; a nested call that drained and closed the
    file left the outer one asking for the handle (KeyError: f, the 1.28 BOX playing "Meow", session 14).
    The nested call returns at once; the outer loop picks up whatever is left."""
    global _pumping
    if _pumping:
        return
    st = _cur
    if st is None:
        return
    _pumping = True
    try:
        _pump_loop(st)
    finally:
        _pumping = False


def _pump_loop(st):
    out = st["out"]
    while True:
        pending = st["pending"]
        if pending is not None:
            n = out.write(pending)
            if n < len(pending):
                st["pending"] = pending[n:]
                return
            st["pending"] = None
        if st["done"]:
            return
        chunk = _read_chunk(st)
        if chunk is None:
            st["done"] = True
            _close(st)
            return
        st["pending"] = chunk


def _close(st):
    f = st.pop("f", None)
    if f is not None:
        f.close()
    timer = st.pop("timer", None)
    if timer is not None:
        timer.deinit()


def sound_playing():
    """True while a sound is queued or still draining from the output."""
    st = _cur
    if st is None:
        return False
    if not st["done"] or st["pending"] is not None:
        return True
    queued = getattr(st["out"], "queued", None)
    return bool(queued()) if queued is not None else False


def sound_stop():
    """Stop the playing sound now (the output drops what it had queued)."""
    global _cur
    st = _cur
    if st is None:
        return
    _cur = None
    _close(st)
    out = st["out"]
    if hasattr(out, "on_need"):
        out.on_need(None)
    if hasattr(out, "stop"):
        out.stop()


spotpear_engines._sampled_stop = sound_stop
