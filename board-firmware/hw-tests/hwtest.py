#!/usr/bin/env python3
"""Hardware tests for the SpotPear boards, run on a real board through mpremote.

Run it through run.sh, which takes the board lock first. Directly (only inside with-lock.sh):

    hwtest.py --port /dev/ttyACM0 c3 info abi natmod bench

Each suite prints PASS / FAIL / SKIP lines for its checks and MEAS lines for its measurements, and
the session ends with a SUMMARY line. Exit codes: 0 every check passed, 1 a check failed, 2 the
session could not run (wrong board on the port, no answer, mpremote missing, bad arguments).

What a session does to the board, and nothing more:
  - lists every file with its sha256 at the start and at the end, and fails if anything changed;
  - stops the running program (mpremote interrupts it) and runs the suites' scripts from RAM;
  - abi and natmod: uploads the test modules to /hwtest and removes that folder at the end;
  - bench: hard-resets the board (machine.reset()) before each script, which runs boot.py and
    main.py as at power-on;
  - ESP32 boards: a hard reset at the end, so the board runs its own program again (--no-reset
    leaves it at the REPL). The micro:bit is never reset.
It never flashes, never writes main.py, boot.py or the assets, and never drives a motor.

Only the standard library is imported here, so the parsers can be tested anywhere (tests in
board-firmware/tools/tests); mpremote runs as a subprocess of --python.
"""

import argparse
import ast
import hashlib
import json
import os
import re
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
DEVICE = os.path.join(HERE, "device")
NATMODS = os.path.join(HERE, "natmods")
REFERENCE = os.path.join(HERE, "reference.json")
UPLOAD_DIR = "/hwtest"

# The ABI 1 table had 190 entries when the test modules were built; it is append-only, so a newer
# ABI 1 firmware may have more, never fewer.
ABI = 1
ABI_MIN_COUNT = 190
ABI_MARKER = "(SpotPear ESP ABI %d)" % ABI

BOARDS = {
    "c3": {
        "name": "C3 MiniTV",
        "kind": "esp32",
        "match": "C3-1.44 MiniTV",
        "board_id": "spotpear-c3-minitv-144",
        "arch": "rv32imc",
        "display": "display-128x128",
        "pin": 1,  # header pin for the IR (P9) and ds18b20 (P1) probes: nothing may be connected
        "sen55_i2c": None,  # the C3 has a default I2C (IO6/IO7)
        "split": "c3_split.py",
    },
    "box": {
        "name": "S3 LCD BOX",
        "kind": "esp32",
        "match": "S3-1.28 LCD BOX",
        "board_id": "spotpear-s3-lcd-128-box",
        "arch": "xtensawin",
        "display": "display-240x240",
        "pin": 1,
        "sen55_i2c": [1, 3, 4],  # no default I2C: spotpear_engines.enable_i2c(1, 3, 4) first
        "split": "box_split.py",
    },
    "amoled": {
        "name": "S3 AMOLED",
        "kind": "esp32",
        "match": "S3-1.43 AMOLED",
        "board_id": "spotpear-s3-amoled-143",
        "arch": "xtensawin",
        "display": "display-466x466",
        "pin": None,  # no header pins (PIN_MAP is empty): the IR and ds18b20 probes are skipped
        "sen55_i2c": None,
        "split": None,
    },
    "microbit": {
        "name": "micro:bit V2",
        "kind": "microbit",
        "match": "micro:bit",
    },
}

SUITES = {"esp32": ("info", "abi", "natmod", "bench"), "microbit": ("info",)}

# Modules uploaded for each suite (natmods/<arch>/<name>).
UPLOADS = {
    "abi": ("strprobe.mpy", "shimprobe.mpy"),
    "natmod": ("pybit_infrared.mpy", "ds18b20.mpy", "sen55.mpy", "features1.mpy"),
}

# Measurements where a bigger value is better (free memory); every other one is a time.
HIGHER_IS_BETTER = re.compile(r"(heap|free|largest)")


# ---- parsing (no board needed) ---------------------------------------------------------------


def parse_results(text):
    """The RESULT lines of a device script: {key: value}.

    A line is ``RESULT <key> <repr(value)>``; the value is read back with ast.literal_eval, or kept
    as the raw text when it is not a Python literal (e.g. ``nan``).
    """
    out = {}
    for line in text.splitlines():
        line = line.strip()
        if not line.startswith("RESULT "):
            continue
        parts = line.split(" ", 2)
        if len(parts) < 3:
            continue
        key, raw = parts[1], parts[2]
        try:
            out[key] = ast.literal_eval(raw)
        except (ValueError, SyntaxError):
            out[key] = raw
    return out


def slug(name):
    """'panel.flush 240x24 swap' -> 'panel_flush_240x24_swap'."""
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


_SPLIT = re.compile(
    r"^(?P<scene>24 widgets|arc): total (?P<total>[\d.]+) ms \| (?P<what>blit|flush) (?P<part>[\d.]+) ms "
    r"in (?P<n>\d+) flushes \| without (?:blit|flush) (?P<without>[\d.]+) ms$"
)
_TIMED = re.compile(r"^(?P<name>[^:]+): (?P<value>[\d.]+) ms$")
_HEAP_BOOT = re.compile(
    r"^heap after boot:? (?:gc free )?(?P<gc>\d+)(?: idf free (?P<idf>\d+) largest (?P<largest>\d+))?"
    r"(?: internal free (?P<internal>\d+))?"
)
_HEAP_FREE = re.compile(r"^heap free (?P<gc>\d+)(?: idf internal free (?P<internal>\d+))?")
_SOUND = re.compile(r"^sound played in (?P<ms>\d+) ms")


def parse_bench(text):
    """Measurements from the output of bench.py, c3_split.py, box_split.py or heapboot.py.

    Reads the formats of the 2026-12-17 runs too. Returns (measurements, info) where measurements
    maps a key to a number (ms or bytes) and info has 'uname', 'done' and 'errors' (lines with a
    traceback or an exception name).
    """
    m = {}
    info = {"uname": None, "done": False, "errors": []}
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line == "DONE":
            info["done"] = True
            continue
        if line.startswith("uname "):
            info["uname"] = line[6:]
            continue
        if line.startswith("Traceback") or re.match(r"^[A-Za-z]*Error\b", line):
            info["errors"].append(line)
            continue
        g = _SPLIT.match(line)
        if g:
            s = slug(g["scene"])
            m[s + "_total_ms"] = float(g["total"])
            m["%s_%s_ms" % (s, g["what"])] = float(g["part"])
            m[s + "_flushes"] = int(g["n"])
            m["%s_without_%s_ms" % (s, g["what"])] = float(g["without"])
            continue
        g = _HEAP_BOOT.match(line)
        if g:
            m["heap_after_boot"] = int(g["gc"])
            if g["idf"]:
                m["idf_free_after_boot"] = int(g["idf"])
                m["idf_largest_after_boot"] = int(g["largest"])
            if g["internal"]:
                m["idf_internal_free_after_boot"] = int(g["internal"])
            continue
        g = _HEAP_FREE.match(line)
        if g:
            m["heap_free"] = int(g["gc"])
            if g["internal"]:
                m["idf_internal_free"] = int(g["internal"])
            continue
        g = _SOUND.match(line)
        if g:
            m["sound_ms"] = int(g["ms"])
            continue
        g = _TIMED.match(line)
        if g:
            name = g["name"]
            if name.startswith("full redraw, "):
                name = "redraw " + name[len("full redraw, "):]
            m[slug(name) + "_ms"] = float(g["value"])
    return m, info


def parse_fsstate(text):
    """The listing of fsstate.py / mb_fsstate.py: (machine, {path: (kind, size, sha256)}, complete)."""
    machine = None
    entries = {}
    complete = False
    for raw in text.splitlines():
        line = raw.strip()
        if line.startswith("machine "):
            machine = line[8:]
        elif line.startswith("dir "):
            entries[line[4:]] = ("dir", None, None)
        elif line.startswith("file "):
            parts = line[5:].rsplit(" ", 2)
            if len(parts) == 3:
                entries[parts[0]] = ("file", int(parts[1]), parts[2])
        elif line == "END":
            complete = True
    return machine, entries, complete


def diff_fsstate(before, after):
    """Lines describing what changed between two parse_fsstate() entry maps (empty if nothing)."""
    out = []
    for p in sorted(set(before) | set(after)):
        if p not in after:
            out.append("removed " + p)
        elif p not in before:
            out.append("added " + p)
        elif before[p] != after[p]:
            out.append("changed " + p)
    return out


def compare_reference(key, value, ref, tolerance=None):
    """(status, text) for one measurement against its reference.

    status is 'MEAS' (no reference or no tolerance given), 'PASS' or 'FAIL' (outside the tolerance,
    in percent, in the bad direction only: slower, or less free memory).
    """
    if ref is None or not ref:
        return "MEAS", ""
    delta = (value - ref) * 100.0 / ref
    text = "ref %s, %+.1f%%" % (_fmt(ref), delta)
    if tolerance is None:
        return "MEAS", text
    worse = -delta if HIGHER_IS_BETTER.search(key) else delta
    return ("FAIL" if worse > tolerance else "PASS"), text + ", tolerance %g%%" % tolerance


def _fmt(v):
    return ("%.6g" % v) if isinstance(v, float) else str(v)


def load_reference(path=REFERENCE):
    try:
        with open(path) as f:
            return json.load(f)
    except FileNotFoundError:
        return {}


def check_identity(board, machine):
    """Error text if os.uname().machine is not the board the session was started for, else None."""
    prof = BOARDS[board]
    if machine is None:
        return "no answer from the board"
    if prof["match"] not in machine:
        return "the board on this port says %r, not a %s" % (machine, prof["name"])
    return None


def port_users(port, proc="/proc"):
    """[(pid, command)] of the other processes that have the port open (Linux; [] elsewhere).

    The lock only keeps out those who take it: a browser tab or a forgotten mpremote holding the
    port would garble the session, so it does not start.
    """
    users = []
    real = os.path.realpath(port)
    try:
        pids = [p for p in os.listdir(proc) if p.isdigit() and int(p) != os.getpid()]
    except OSError:
        return users
    for pid in pids:
        fd_dir = os.path.join(proc, pid, "fd")
        try:
            fds = os.listdir(fd_dir)
        except OSError:
            continue
        for fd in fds:
            try:
                if os.readlink(os.path.join(fd_dir, fd)) == real:
                    with open(os.path.join(proc, pid, "cmdline"), "rb") as f:
                        cmd = f.read().replace(b"\0", b" ").decode("utf-8", "replace").strip()
                    users.append((int(pid), cmd[:120]))
                    break
            except OSError:
                continue
    return users


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        h.update(f.read())
    return h.hexdigest()


def read_sums(path=os.path.join(NATMODS, "SHA256SUMS")):
    """{relative path: sha256} from natmods/SHA256SUMS."""
    out = {}
    with open(path) as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#"):
                digest, name = line.split(None, 1)
                out[name.lstrip("*")] = digest
    return out


# ---- the session -----------------------------------------------------------------------------


class Report:
    def __init__(self, verbose=False):
        self.counts = {"PASS": 0, "FAIL": 0, "SKIP": 0}
        self.verbose = verbose

    def line(self, status, name, text=""):
        if status in self.counts:
            self.counts[status] += 1
        text = "" if text is None else str(text)
        print("%s %s%s" % (status, name, (": " + text) if text else ""), flush=True)

    def check(self, name, ok, text=""):
        self.line("PASS" if ok else "FAIL", name, text)
        return ok

    def note(self, text):
        print("-- " + text, flush=True)

    def raw(self, text):
        if self.verbose:
            for line in text.splitlines():
                print("   | " + line.rstrip())


class BoardError(Exception):
    pass


class Board:
    """mpremote on one port. Every call resumes the session (no soft reset on connect)."""

    def __init__(self, port, python, log_dir=None, report=None):
        self.port = port
        self.python = python
        self.log_dir = log_dir
        self.report = report
        self.step = 0

    def mpremote(self, args, timeout=60):
        cmd = [self.python, "-I", "-m", "mpremote", "connect", self.port, "resume"] + args
        try:
            p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, errors="replace")
            out, code = p.stdout + p.stderr, p.returncode
        except subprocess.TimeoutExpired as e:
            out = (e.stdout or b"").decode("utf-8", "replace") if isinstance(e.stdout, bytes) else (e.stdout or "")
            out += "\n[hwtest: mpremote timed out after %d s]" % timeout
            code = 124
        out = out.replace("\r", "")
        self.step += 1
        if self.log_dir:
            label = args[0] if args[0] != "exec" else "exec"
            with open(os.path.join(self.log_dir, "%02d-%s.txt" % (self.step, label)), "w") as f:
                f.write(out)
        return code, out

    def run_script(self, name, args=None, timeout=120):
        """Run device/<name> from RAM, with ARGS = args defined first."""
        with open(os.path.join(DEVICE, name)) as f:
            code = f.read()
        if args is not None:
            code = "ARGS = %r\n%s" % (args, code)
        rc, out = self.mpremote(["exec", code], timeout=timeout)
        if self.report:
            self.report.raw(out)
        return rc, out

    def exec(self, code, timeout=30):
        return self.mpremote(["exec", code], timeout=timeout)

    def wait_ready(self, attempts=8, pause=2.0):
        """Until the board answers at the REPL; its os.uname().machine."""
        last = ""
        for _ in range(attempts):
            if os.path.exists(self.port):
                rc, out = self.exec("import os; print('machine', os.uname().machine)", timeout=20)
                for line in out.splitlines():
                    if line.startswith("machine "):
                        return line[8:].strip()
                last = out.strip()[-200:]
            time.sleep(pause)
        raise BoardError("no answer from %s (%s)" % (self.port, last or "port missing"))

    def hard_reset(self, settle=8.0):
        """machine.reset(), then wait for the board (boot.py and main.py run as at power-on)."""
        self.mpremote(["exec", "import machine; machine.reset()"], timeout=15)
        time.sleep(settle)
        return self.wait_ready()


class Session:
    def __init__(self, board, port, opts):
        self.board = board
        self.prof = BOARDS[board]
        self.opts = opts
        self.report = Report(opts.verbose)
        self.dev = Board(port, opts.python, opts.log_dir, self.report)
        self.reference = load_reference().get(board, {})
        self.uploaded = False

    # -- before / after ----------------------------------------------------------------------

    def snapshot(self):
        name = "mb_fsstate.py" if self.prof["kind"] == "microbit" else "fsstate.py"
        rc, out = self.dev.run_script(name, timeout=240)
        machine, entries, complete = parse_fsstate(out)
        if not complete:
            raise BoardError("could not list the board's files: %s" % out.strip()[-300:])
        return entries

    # -- uploads -------------------------------------------------------------------------------

    def upload(self, suites):
        names = []
        for s in suites:
            names += [n for n in UPLOADS.get(s, ()) if n not in names]
        if not names:
            return True
        sums = read_sums()
        arch = self.prof["arch"]
        local = []
        for n in names:
            rel = "%s/%s" % (arch, n)
            path = os.path.join(NATMODS, rel)
            if sha256_file(path) != sums.get(rel):
                self.report.check("upload " + rel, False, "sha256 differs from natmods/SHA256SUMS")
                return False
            local.append(path)
        self.uploaded = True  # from here on the folder may exist: always clean up
        rc, out = self.dev.mpremote(["fs", "mkdir", ":" + UPLOAD_DIR, "+", "fs", "cp"] + local + [":%s/" % UPLOAD_DIR],
                                    timeout=120)
        # Read back what arrived: the sha256 of each file, read in small pieces (the heap of a C3 that was
        # running its program may have no 11 KB block left for a whole module).
        code = (
            "import os, hashlib, binascii\n"
            "b = bytearray(512)\n"
            "for n in sorted(os.listdir(%r)):\n"
            "    h = hashlib.sha256(); f = open(%r + '/' + n, 'rb')\n"
            "    while True:\n"
            "        k = f.readinto(b)\n"
            "        if not k: break\n"
            "        h.update(memoryview(b)[:k])\n"
            "    f.close()\n"
            "    print('up', n, binascii.hexlify(h.digest()).decode())\n" % (UPLOAD_DIR, UPLOAD_DIR)
        )
        rc, out = self.dev.exec(code)
        got = dict(line.split()[1:3] for line in out.splitlines() if line.startswith("up ") and len(line.split()) == 3)
        ok = all(got.get(n) == sums["%s/%s" % (arch, n)] for n in names)
        self.report.check("upload", ok, "%d modules to %s, read back by sha256" % (len(names), UPLOAD_DIR)
                          if ok else "read back %r" % sorted(got))
        return ok

    def cleanup(self):
        if not self.uploaded:
            return True
        code = (
            "import os\n"
            "try:\n"
            "    for n in os.listdir(%r): os.remove(%r + '/' + n)\n"
            "    os.rmdir(%r)\n"
            "except OSError:\n"
            "    pass\n"
            "print('gone', %r[1:] not in os.listdir('/'))\n" % (UPLOAD_DIR, UPLOAD_DIR, UPLOAD_DIR, UPLOAD_DIR)
        )
        for _ in range(3):
            rc, out = self.dev.exec(code)
            if "gone True" in out:
                return self.report.check("cleanup", True, "%s removed" % UPLOAD_DIR)
            try:
                self.dev.wait_ready()
            except BoardError:
                pass
        return self.report.check("cleanup", False, "could not remove %s: %s" % (UPLOAD_DIR, out.strip()[-200:]))

    # -- suites --------------------------------------------------------------------------------

    def suite_info(self):
        r = self.report
        if self.prof["kind"] == "microbit":
            rc, out = self.dev.run_script("mb_info.py", timeout=30)
            res = parse_results(out)
            machine = res.get("machine", "")
            r.check("info.machine", "micro:bit" in machine, machine)
            r.check("info.v2", "nRF52833" in machine, "nRF52833 (a V2)" if "nRF52833" in machine else machine)
            abi = re.search(r"\(SpotPear ABI (\d+)\)", machine)
            r.line("MEAS", "info.spotpear_abi", abi.group(1) if abi else "none (not the SpotPear firmware)")
            r.line("MEAS", "info.release", res.get("release"))
            r.line("MEAS", "info.gc_free", "%s bytes" % res.get("gc_free"))
            r.check("info.done", "DONE" in out, "" if "DONE" in out else out.strip()[-200:])
            return
        rc, out = self.dev.run_script("info.py", timeout=60)
        res = parse_results(out)
        machine = res.get("machine", "")
        r.check("info.machine", self.prof["match"] in machine, machine)
        try:
            info = json.loads(res["info"]) if isinstance(res.get("info"), str) else res.get("info")
        except ValueError:
            info = None
        if not isinstance(info, dict):
            r.check("info.board_info", False, res.get("info_error", "spotpear_board.info() gave %r" % res.get("info")))
            info = {}
        else:
            r.check("info.board_id", info.get("board") == self.prof["board_id"], info.get("board"))
            r.check("info.board_info_machine", info.get("machine") == machine, "spotpear_board.info()['machine']")
            r.check("info.micropython", info.get("micropython") == res.get("release"),
                    "%s (os.uname().release %s)" % (info.get("micropython"), res.get("release")))
            feats = info.get("features") or []
            r.check("info.display_feature", self.prof["display"] in feats, self.prof["display"])
            r.line("MEAS", "info.version", info.get("version"))
            r.line("MEAS", "info.api", info.get("api"))
            r.line("MEAS", "info.built", info.get("built"))
        r.line("MEAS", "info.uname_version", res.get("version"))
        r.line("MEAS", "info.abi_marker", "yes" if ABI_MARKER in machine else "no")
        running = res.get("running")
        if isinstance(running, list) and len(running) == 3:
            r.line("MEAS", "info.running_slot", "%s at 0x%x, 0x%x bytes" % (running[0], running[1], running[2]))
        else:
            r.check("info.running_slot", False, res.get("running_error", "no answer"))
        p_repr, o_repr = res.get("timer_periodic_repr", ""), res.get("timer_one_shot_repr", "")
        r.check("info.timer_periodic_repr", "mode=PERIODIC" in p_repr, p_repr)
        r.check("info.timer_one_shot_repr", "mode=ONE_SHOT" in o_repr, o_repr)
        fired = res.get("timer_periodic_fired")
        r.check("info.timer_periodic_fires", isinstance(fired, int) and fired >= 4, "%s calls in 330 ms at 50 ms" % fired)
        fired = res.get("timer_one_shot_fired")
        r.check("info.timer_one_shot_fires_once", fired == 1, "fired %s time(s)" % fired)
        for k in ("gc_free", "idf_internal_free", "idf_internal_largest"):
            if k in res:
                r.line("MEAS", "info." + k, "%s bytes" % res[k])
        r.check("info.done", "DONE" in out, "" if "DONE" in out else out.strip()[-300:])

    def suite_abi(self):
        r = self.report
        rc, out = self.dev.run_script("abi.py", {"dir": UPLOAD_DIR}, timeout=60)
        res = parse_results(out)
        machine = res.get("machine", "")
        r.check("abi.marker", machine.endswith(ABI_MARKER), machine)
        if "spotpear_abi_error" in res:
            r.check("abi.spotpear_abi", False, res["spotpear_abi_error"])
        else:
            r.check("abi.abi", res.get("abi") == ABI, "spotpear_abi.ABI %s" % res.get("abi"))
            count = res.get("count")
            r.check("abi.table_count", isinstance(count, int) and count >= ABI_MIN_COUNT,
                    "%s entries (ABI 1 had %d when the test modules were built)" % (count, ABI_MIN_COUNT))
            r.check("abi.arch", res.get("arch") == self.prof["arch"], "%s" % res.get("arch"))
        if "strprobe_error" in res:
            r.check("abi.strprobe", False, res["strprobe_error"])
        else:
            r.check("abi.strprobe_spans", res.get("strprobe_spans") == 351, "strspn/strcspn/strpbrk gave %s, expected 351"
                    % res.get("strprobe_spans"))
            r.check("abi.strprobe_tokens", res.get("strprobe_tokens") == 4, "strtok counted %s, expected 4"
                    % res.get("strprobe_tokens"))
        if "shimprobe_error" in res:
            r.check("abi.shimprobe", False, res["shimprobe_error"])
        else:
            r.check("abi.probe_conv", res.get("probe_conv") == 40959, "conv(0xFFFF) %s, expected 40959" % res.get("probe_conv"))
            r.check("abi.probe_fmul", res.get("probe_fmul") == 10, "fmul(16) %s, expected 10" % res.get("probe_fmul"))
            r.check("abi.probe_neg", res.get("probe_neg") == -1000, "neg(16) %s, expected -1000" % res.get("probe_neg"))
            r.line("MEAS", "abi.probe_pin_offsets", res.get("probe_pin_offsets"))
            r.line("MEAS", "abi.probe_gpname", res.get("probe_gpname"))
        r.check("abi.done", "DONE" in out, "" if "DONE" in out else out.strip()[-300:])

    def natmod_checks(self, res, out, prefix):
        r = self.report
        pin = self.prof["pin"]
        if pin is None:
            r.line("SKIP", prefix + ".pins", "the %s has no header pins for the IR and ds18b20 probes" % self.prof["name"])
        else:
            if "pybit_error" in res or "ir_code_error" in res:
                r.check(prefix + ".ir_code", False, res.get("pybit_error") or res.get("ir_code_error"))
            else:
                r.check(prefix + ".ir_code", res.get("ir_code") == 0, "%s after %s ms (expected 0 after ~100 ms)"
                        % (res.get("ir_code"), res.get("ir_code_ms")))
                r.check(prefix + ".read_pulse_in", res.get("read_pulse_in") == -1, "%s after %s ms (expected -1)"
                        % (res.get("read_pulse_in"), res.get("read_pulse_in_ms")))
            refusal = res.get("pin_refusal", res.get("ds18b20_error", ""))
            r.check(prefix + ".pin_refusal", refusal.startswith("RuntimeError") and "P0" in refusal, refusal)
            if "ds18b20_error" in res:
                r.check(prefix + ".ds18b20", False, res["ds18b20_error"])
            else:
                r.check(prefix + ".ds18b20", res.get("ds18b20") == 40959, "%s in %s ms (no sensor: 40959)"
                        % (res.get("ds18b20"), res.get("ds18b20_ms")))
        if "sen55_error" in res:
            r.check(prefix + ".sen55", False, res["sen55_error"])
        else:
            t = res.get("sen55_temperature", res.get("sen55_temperature_error"))
            e = res.get("sen55_temperature_last_error", "")
            ok = t == "nan" and "Device Status Error" in e
            if self.prof["sen55_i2c"] is None and self.board == "amoled":
                r.line("MEAS", prefix + ".sen55", "%s (%s)" % (t, e))
            else:
                r.check(prefix + ".sen55", ok, "temperature %s, last_error %r (no sensor: nan, Device Status Error)" % (t, e))
        if "features1_error" in res:
            r.check(prefix + ".features1", False, res["features1_error"])
        else:
            ok = res.get("features1_fibonacci") == 6765 and res.get("features1_add") == 3
            r.check(prefix + ".features1", ok, "fibonacci(20) %s, add(1, 2) %s" % (res.get("features1_fibonacci"),
                                                                              res.get("features1_add")))
        if "heap_used" in res:
            used = res["heap_used"]
            # Negative when more was free afterwards: the collection before the imports did not free everything
            # (conservative stack scan), or ESP32 MicroPython added IDF memory to its heap meanwhile.
            r.line("MEAS", prefix + ".heap_used", "%s bytes (of %s free before)" % (used, res.get("gc_free_before"))
                   if used >= 0 else "not measurable: %d bytes more were free afterwards" % -used)
        r.check(prefix + ".done", "DONE" in out, "" if "DONE" in out else out.strip()[-300:])

    def suite_natmod(self):
        args = {"dir": UPLOAD_DIR, "pin": self.prof["pin"], "sen55_i2c": self.prof["sen55_i2c"]}
        rc, out = self.dev.run_script("natmod.py", args, timeout=90)
        self.natmod_checks(parse_results(out), out, "natmod")
        # Again after a soft reset (what every upload from the editor does): the firmware's soft-reset
        # hook must have stopped the runtime's timers and freed what the modules allocated.
        self.dev.mpremote(["soft-reset"], timeout=30)
        self.dev.wait_ready()
        rc, out = self.dev.run_script("natmod.py", args, timeout=90)
        self.natmod_checks(parse_results(out), out, "natmod_after_soft_reset")

    def bench_script(self, label, name, args=None, timeout=200):
        r = self.report
        self.dev.hard_reset(self.opts.settle)
        rc, out = self.dev.run_script(name, args, timeout=timeout)
        m, info = parse_bench(out)
        ok = info["done"] and not info["errors"]
        r.check("bench.%s.ran" % label, ok, info["uname"] or "" if ok else "; ".join(info["errors"])
                or out.strip()[-300:])
        ref = self.reference.get(label, {})
        for k, v in m.items():
            status, text = compare_reference(k, v, ref.get(k), self.opts.tolerance)
            unit = " ms" if k.endswith("_ms") else ("" if k.endswith("flushes") else " bytes")
            r.line(status, "bench.%s.%s" % (label, k), "%s%s%s" % (_fmt(v), unit, ("  (%s)" % text) if text else ""))
        return m

    def suite_bench(self):
        self.bench_script("heapboot", "heapboot.py", timeout=30)
        self.bench_script("bench", "bench.py", {"sound": self.opts.sound})
        if self.prof["split"]:
            self.bench_script("split", self.prof["split"])
        else:
            self.report.line("SKIP", "bench.split", "no split script for the %s" % self.prof["name"])

    # -- run -----------------------------------------------------------------------------------

    def run(self, suites):
        r = self.report
        dev = self.dev
        machine = dev.wait_ready()
        problem = check_identity(self.board, machine)
        if problem:
            raise BoardError(problem + "; nothing was done")
        print("== %s on %s: %s" % (self.prof["name"], dev.port, machine), flush=True)
        before = self.snapshot()
        if UPLOAD_DIR in before:
            raise BoardError("%s is already on the board (left by an interrupted run?); nothing was done. Remove it "
                             "with: run.sh %s clean" % (UPLOAD_DIR, self.board))
        r.note("files before: %d files, %d folders" % (sum(1 for e in before.values() if e[0] == "file"),
                                                      sum(1 for e in before.values() if e[0] == "dir")))
        try:
            if self.upload(suites):
                for s in suites:
                    r.note("suite " + s)
                    try:
                        getattr(self, "suite_" + s)()
                    except BoardError as e:
                        r.check(s + ".ran", False, str(e))
                    except Exception as e:  # a bug here must not skip the cleanup and the file check
                        r.check(s + ".ran", False, "hwtest.py: %s: %s" % (type(e).__name__, e))
        finally:
            try:
                dev.wait_ready()
            except BoardError:
                pass
            self.cleanup()
        after = self.snapshot()
        changes = diff_fsstate(before, after)
        what = "names and sizes" if self.prof["kind"] == "microbit" else "paths, sizes and sha256"
        r.check("files_unchanged", not changes, "%d files, same %s" % (
                sum(1 for e in after.values() if e[0] == "file"), what) if not changes else "; ".join(changes))
        if self.prof["kind"] == "esp32" and not self.opts.no_reset:
            dev.mpremote(["exec", "import machine; machine.reset()"], timeout=15)
            r.note("hard reset: the board runs its own program again")
        c = r.counts
        print("== SUMMARY %s: %d passed, %d failed, %d skipped" % (self.board, c["PASS"], c["FAIL"], c["SKIP"]),
              flush=True)
        return 1 if c["FAIL"] else 0

    def clean(self):
        """Remove /hwtest only (left by an interrupted run). Never touches anything else."""
        problem = check_identity(self.board, self.dev.wait_ready())
        if problem:
            raise BoardError(problem + "; nothing was done")
        self.uploaded = True
        ok = self.cleanup()
        if not self.opts.no_reset:
            self.dev.mpremote(["exec", "import machine; machine.reset()"], timeout=15)
        return 0 if ok else 1


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", required=True, help="the board's serial port, e.g. /dev/ttyACM0")
    ap.add_argument("--python", default=os.environ.get("HWT_PYTHON", sys.executable),
                    help="Python with mpremote installed (default: $HWT_PYTHON or this Python)")
    ap.add_argument("--tolerance", type=float, default=None,
                    help="fail a benchmark that is this many percent worse than reference.json (default: report only)")
    ap.add_argument("--sound", action="store_true", help="bench: also play a sound (boards with a speaker)")
    ap.add_argument("--no-reset", action="store_true", help="leave an ESP32 board at the REPL at the end")
    ap.add_argument("--settle", type=float, default=8.0, help="seconds to wait after a hard reset (default 8)")
    ap.add_argument("--log-dir", help="save every mpremote output here")
    ap.add_argument("-v", "--verbose", action="store_true", help="echo the board's output")
    ap.add_argument("board", choices=sorted(BOARDS))
    ap.add_argument("suites", nargs="+", help="info, abi, natmod, bench (micro:bit: info only), all, or clean")
    o = ap.parse_args(argv)
    kind = BOARDS[o.board]["kind"]
    suites = []
    for s in o.suites:
        for x in (SUITES[kind] if s == "all" else (s,)):
            if x not in suites:
                suites.append(x)
    if suites == ["clean"]:
        if kind != "esp32":
            ap.error("clean is for the ESP32 boards")
    else:
        bad = [s for s in suites if s not in SUITES[kind]]
        if bad:
            ap.error("%s: no suite %s here (choose from %s)" % (o.board, ", ".join(bad), ", ".join(SUITES[kind])))
    if o.log_dir:
        os.makedirs(o.log_dir, exist_ok=True)
    rc = subprocess.run([o.python, "-I", "-c", "import mpremote"], capture_output=True).returncode
    if rc:
        print("hwtest: %s cannot import mpremote (pip install -r requirements.txt)" % o.python, file=sys.stderr)
        return 2
    users = port_users(o.port)
    if users:
        print("hwtest: %s is open in another program, nothing was done: %s" % (
            o.port, "; ".join("pid %d %s" % u for u in users)), file=sys.stderr)
        return 2
    s = Session(o.board, o.port, o)
    try:
        return s.clean() if suites == ["clean"] else s.run(suites)
    except BoardError as e:
        print("hwtest: %s" % e, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
