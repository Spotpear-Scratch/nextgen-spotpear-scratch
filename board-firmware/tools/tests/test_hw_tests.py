"""board-firmware/hw-tests: the parsers, the checks, a session against a fake board, sizes.py and the
committed test modules. No board and no mpremote needed."""
import hashlib
import json
import os
import sys
import types

import pytest

HW = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "hw-tests")
if HW not in sys.path:
    sys.path.insert(0, HW)

import hwtest  # noqa: E402
import sizes  # noqa: E402

# Outputs of the 2026-12-17 runs (C3 MiniTV and S3 LCD BOX), as mpremote printed them.
C3_BENCH = """uname v1.29.0-dirty on 2026-12-17
full redraw, 24 widgets: 103.3 ms
full redraw, arc: 33.4 ms
python loop 100k: 2244 ms
heap free 74112
sounds []
DONE
"""

BOX_BENCH_SOUND = """uname v1.29.0-dirty on 2026-12-17
full redraw, 24 widgets: 59.9 ms
full redraw, arc: 41.4 ms
python loop 100k: 2353 ms
heap free 8085408
sounds ['Meow.wav']
sound played in 937 ms
DONE
"""

BOX_SPLIT = """uname v1.29.0-dirty on 2026-12-17
24 widgets: total 63.0 ms | flush 29.0 ms in 10 flushes | without flush 27.7 ms
arc: total 41.4 ms | flush 28.7 ms in 10 flushes | without flush 8.8 ms
panel.flush 240x24 swap: 2.70 ms
panel.flush 240x24 noswap: 2.49 ms
psram memcpy 32 KB: 1.748 ms
python loop 100k: 1523 ms
heap free 7983856 idf internal free 134919
DONE
"""

# The first C3 split script ran out of contiguous heap before its end.
C3_SPLIT_OLD = """uname v1.29.0-504.g483a622c44.dirty on 2026-12-17
24 widgets: total 106.0 ms | blit 13.3 ms in 4 flushes | without blit 89.9 ms
arc: total 30.7 ms | blit 12.8 ms in 4 flushes | without blit 16.4 ms
spi.write 8 KB: 1.80 ms
blit 1 KB: 1.532 ms
set_window: 0.941 ms
spi.write 1 B: 0.043 ms
pin write: 0.0065 ms
rgb565 swap 8 KB: 0.125 ms
memcpy 8 KB: 0.045 ms
Traceback (most recent call last):
  File "<stdin>", line 92, in <module>
MemoryError: memory allocation failed, allocating 8192 bytes
"""


# ---- parse_results -------------------------------------------------------------------------


def test_parse_results_reads_python_literals():
    text = (
        "initialising module self=3fcad8d0\r\n"
        "RESULT machine 'Spotpear C3-1.44 MiniTV (version c65a092c3f) with ESP32C3 (SpotPear ESP ABI 1)'\n"
        "RESULT count 190\n"
        "RESULT running ['factory', 65536, 3145728]\n"
        "RESULT pin_refusal \"RuntimeError: the micro:bit's pin P0: not on this board\"\n"
        "RESULT sen55_temperature nan\n"
        "RESULT\n"
        "DONE\n"
    )
    r = hwtest.parse_results(text)
    assert r["machine"].endswith("(SpotPear ESP ABI 1)")
    assert r["count"] == 190
    assert r["running"] == ["factory", 65536, 3145728]
    assert r["pin_refusal"] == "RuntimeError: the micro:bit's pin P0: not on this board"
    assert r["sen55_temperature"] == "nan"  # not a literal: kept as text
    assert len(r) == 5


# ---- parse_bench ---------------------------------------------------------------------------


def test_parse_bench_reads_the_bench_output():
    m, info = hwtest.parse_bench(C3_BENCH)
    assert m == {"redraw_24_widgets_ms": 103.3, "redraw_arc_ms": 33.4, "python_loop_100k_ms": 2244.0, "heap_free": 74112}
    assert info == {"uname": "v1.29.0-dirty on 2026-12-17", "done": True, "errors": []}


def test_parse_bench_reads_the_sound_time():
    m, info = hwtest.parse_bench(BOX_BENCH_SOUND)
    assert m["sound_ms"] == 937
    assert info["done"]


def test_parse_bench_reads_the_split_lines():
    m, info = hwtest.parse_bench(BOX_SPLIT)
    assert m["24_widgets_total_ms"] == 63.0
    assert m["24_widgets_flush_ms"] == 29.0
    assert m["24_widgets_flushes"] == 10
    assert m["24_widgets_without_flush_ms"] == 27.7
    assert m["arc_without_flush_ms"] == 8.8
    assert m["panel_flush_240x24_swap_ms"] == 2.70
    assert m["psram_memcpy_32_kb_ms"] == 1.748
    assert m["heap_free"] == 7983856
    assert m["idf_internal_free"] == 134919
    assert info["done"] and not info["errors"]


def test_parse_bench_reports_an_unfinished_run():
    m, info = hwtest.parse_bench(C3_SPLIT_OLD)
    assert m["24_widgets_blit_ms"] == 13.3
    assert m["pin_write_ms"] == 0.0065
    assert m["memcpy_8_kb_ms"] == 0.045
    assert not info["done"]
    assert info["errors"][0].startswith("Traceback")
    assert any(e.startswith("MemoryError") for e in info["errors"])


@pytest.mark.parametrize(
    "line, want",
    [
        ("heap after boot 105744", {"heap_after_boot": 105744}),
        (
            "heap after boot: gc free 103216 idf free 91512 largest 49152",
            {"heap_after_boot": 103216, "idf_free_after_boot": 91512, "idf_largest_after_boot": 49152},
        ),
        (
            "heap after boot: gc free 8152672 idf free 8333959 largest 8126464 internal free 132855",
            {"heap_after_boot": 8152672, "idf_free_after_boot": 8333959, "idf_largest_after_boot": 8126464,
             "idf_internal_free_after_boot": 132855},
        ),
    ],
)
def test_parse_bench_reads_every_heap_after_boot_format(line, want):
    assert hwtest.parse_bench(line + "\nDONE\n")[0] == want


def test_slug():
    assert hwtest.slug("panel.flush 240x24 swap") == "panel_flush_240x24_swap"
    assert hwtest.slug("alloc+memset 8 KB") == "alloc_memset_8_kb"


# ---- the file listing ----------------------------------------------------------------------

LISTING = """machine Spotpear C3-1.44 MiniTV (version c65a092c3f) with ESP32C3 (SpotPear ESP ABI 1)
dir /assets
file /assets/sprites/Sprite1/index.json 126 c2c8bc70b500
file /boot.py 139 16f5b4bcb120
file /main.py 359 f1e2a8e5d988
END
"""


def test_parse_fsstate():
    machine, entries, complete = hwtest.parse_fsstate(LISTING.replace("\n", "\r\n"))
    assert machine.startswith("Spotpear C3-1.44 MiniTV")
    assert complete
    assert entries["/assets"] == ("dir", None, None)
    assert entries["/main.py"] == ("file", 359, "f1e2a8e5d988")
    assert len(entries) == 4


def test_parse_fsstate_incomplete_listing():
    assert hwtest.parse_fsstate(LISTING.replace("END\n", ""))[2] is False


def test_parse_fsstate_path_with_a_space():
    _, entries, _ = hwtest.parse_fsstate("file /my file.py 12 abc\nEND\n")
    assert entries == {"/my file.py": ("file", 12, "abc")}


def test_diff_fsstate():
    _, before, _ = hwtest.parse_fsstate(LISTING)
    assert hwtest.diff_fsstate(before, dict(before)) == []
    after = dict(before)
    after["/main.py"] = ("file", 359, "000000000000")
    del after["/boot.py"]
    after["/hwtest"] = ("dir", None, None)
    assert hwtest.diff_fsstate(before, after) == ["removed /boot.py", "added /hwtest", "changed /main.py"]


# ---- reference comparison and identity -----------------------------------------------------


def test_compare_reference_reports_without_a_tolerance():
    assert hwtest.compare_reference("redraw_arc_ms", 33.0, None) == ("MEAS", "")
    status, text = hwtest.compare_reference("redraw_arc_ms", 33.0, 30.0)
    assert status == "MEAS" and "+10.0%" in text


def test_compare_reference_times_fail_only_when_slower():
    assert hwtest.compare_reference("redraw_arc_ms", 33.0, 30.0, tolerance=5)[0] == "FAIL"
    assert hwtest.compare_reference("redraw_arc_ms", 31.0, 30.0, tolerance=5)[0] == "PASS"
    assert hwtest.compare_reference("redraw_arc_ms", 20.0, 30.0, tolerance=5)[0] == "PASS"  # faster is fine


def test_compare_reference_memory_fails_only_when_less():
    assert hwtest.compare_reference("heap_free", 90000, 100000, tolerance=5)[0] == "FAIL"
    assert hwtest.compare_reference("heap_after_boot", 120000, 100000, tolerance=5)[0] == "PASS"
    assert hwtest.compare_reference("idf_internal_free", 98000, 100000, tolerance=5)[0] == "PASS"


def test_check_identity():
    c3 = "Spotpear C3-1.44 MiniTV (version c65a092c3f) with ESP32C3 (SpotPear ESP ABI 1)"
    assert hwtest.check_identity("c3", c3) is None
    assert "not a S3 LCD BOX" in hwtest.check_identity("box", c3)
    assert hwtest.check_identity("c3", None) == "no answer from the board"
    assert hwtest.check_identity("microbit", "micro:bit with nRF52833 (SpotPear ABI 1)") is None


def test_port_users(tmp_path):
    port = tmp_path / "ttyACM9"
    port.write_text("")
    proc = tmp_path / "proc"
    (proc / "4242" / "fd").mkdir(parents=True)
    (proc / "4242" / "cmdline").write_bytes(b"python\0-m\0mpremote\0")
    os.symlink(str(port), str(proc / "4242" / "fd" / "3"))
    (proc / "4243" / "fd").mkdir(parents=True)
    os.symlink(str(tmp_path / "other"), str(proc / "4243" / "fd" / "3"))
    (proc / "self").mkdir()
    assert hwtest.port_users(str(port), proc=str(proc)) == [(4242, "python -m mpremote")]


def test_reference_json_matches_the_parsers():
    ref = hwtest.load_reference()
    for board in ("c3", "box"):
        assert set(ref[board]) == {"heapboot", "bench", "split"}
        for label, values in ref[board].items():
            for key, value in values.items():
                assert isinstance(value, (int, float)) and value > 0, (board, label, key)
                assert key.endswith("_ms") or hwtest.HIGHER_IS_BETTER.search(key), (board, label, key)


# ---- the committed test modules and device scripts -----------------------------------------


def test_natmods_match_their_checksums():
    sums = hwtest.read_sums()
    for rel, digest in sums.items():
        with open(os.path.join(hwtest.NATMODS, rel), "rb") as f:
            assert hashlib.sha256(f.read()).hexdigest() == digest, rel
    for prof in hwtest.BOARDS.values():
        if prof["kind"] != "esp32":
            continue
        for names in hwtest.UPLOADS.values():
            for n in names:
                assert "%s/%s" % (prof["arch"], n) in sums


def test_device_scripts_compile():
    for name in sorted(os.listdir(hwtest.DEVICE)):
        if name.endswith(".py"):
            with open(os.path.join(hwtest.DEVICE, name)) as f:
                compile(f.read(), name, "exec")


def test_suites_refuse_a_board_without_them():
    with pytest.raises(SystemExit) as e:
        hwtest.main(["--port", "/dev/null", "microbit", "natmod"])
    assert e.value.code == 2
    with pytest.raises(SystemExit):
        hwtest.main(["--port", "/dev/null", "c3", "flash"])


# ---- a session against a fake board --------------------------------------------------------

C3_MACHINE = "Spotpear C3-1.44 MiniTV (version c65a092c3f) with ESP32C3 (SpotPear ESP ABI 1)"
C3_LISTING = "machine %s\nfile /boot.py 139 16f5\nfile /main.py 359 f1e2\nEND\n" % C3_MACHINE


class FakeBoard:
    """Answers like a C3 with the ABI 1 firmware; records what was asked of it."""

    def __init__(self, machine=C3_MACHINE, listings=None, info_raises=None):
        self.port = "/dev/ttyFAKE"
        self.machine = machine
        self.listings = list(listings or [C3_LISTING, C3_LISTING])
        self.info_raises = info_raises
        self.calls = []

    def wait_ready(self):
        self.calls.append("wait_ready")
        return self.machine

    def run_script(self, name, args=None, timeout=120):
        self.calls.append(name)
        if name == "fsstate.py":
            return 0, self.listings.pop(0)
        if name == "info.py":
            if self.info_raises:
                raise self.info_raises
            info = {"board": "spotpear-c3-minitv-144", "machine": self.machine, "micropython": "1.29.0",
                    "features": ["display-128x128"], "version": "c65a092c3f", "api": "1.9.0", "built": "2026-12-17"}
            lines = [("machine", self.machine), ("release", "1.29.0"), ("info", json.dumps(info)),
                     ("running", ["factory", 65536, 3145728]),
                     ("timer_periodic_repr", "Timer(-1, mode=PERIODIC, period=50)"), ("timer_periodic_fired", 6),
                     ("timer_one_shot_repr", "Timer(-1, mode=ONE_SHOT, period=50)"), ("timer_one_shot_fired", 1)]
            return 0, "".join("RESULT %s %r\n" % kv for kv in lines) + "DONE\n"
        raise AssertionError(name)

    def exec(self, code, timeout=30):
        self.calls.append("exec")
        return 0, "gone True\n"

    def mpremote(self, args, timeout=60):
        self.calls.append(" ".join(args[:2]))
        return 0, ""


def session(board, dev, **opts):
    o = types.SimpleNamespace(verbose=False, python="python3", log_dir=None, tolerance=None, sound=False,
                              no_reset=False, settle=0)
    o.__dict__.update(opts)
    s = hwtest.Session(board, "/dev/ttyFAKE", o)
    s.dev = dev
    return s


def test_session_info_passes_and_resets_at_the_end(capsys):
    dev = FakeBoard()
    assert session("c3", dev).run(["info"]) == 0
    out = capsys.readouterr().out
    assert "PASS files_unchanged: 2 files" in out
    assert "FAIL" not in out
    assert dev.calls[-1] == "exec import machine; machine.reset()"
    assert "fs mkdir" not in dev.calls  # info uploads nothing


def test_session_refuses_another_board_before_doing_anything():
    dev = FakeBoard()
    with pytest.raises(hwtest.BoardError, match="not a S3 LCD BOX"):
        session("box", dev).run(["info"])
    assert dev.calls == ["wait_ready"]


def test_session_refuses_a_leftover_upload_folder():
    dev = FakeBoard(listings=[C3_LISTING.replace("END", "dir /hwtest\nEND")])
    with pytest.raises(hwtest.BoardError, match="already on the board"):
        session("c3", dev).run(["info"])
    assert "fs mkdir" not in dev.calls


def test_session_fails_when_a_file_changed(capsys):
    dev = FakeBoard(listings=[C3_LISTING, C3_LISTING.replace("359 f1e2", "360 abcd")])
    assert session("c3", dev, no_reset=True).run(["info"]) == 1
    out = capsys.readouterr().out
    assert "FAIL files_unchanged: changed /main.py" in out
    assert "exec import machine; machine.reset()" not in dev.calls  # --no-reset


def test_session_still_checks_the_files_when_a_suite_breaks(capsys):
    dev = FakeBoard(info_raises=KeyError("boom"))
    assert session("c3", dev).run(["info"]) == 1
    out = capsys.readouterr().out
    assert "FAIL info.ran: hwtest.py: KeyError" in out
    assert "PASS files_unchanged" in out


# ---- sizes.py --------------------------------------------------------------------------------


def test_parse_size():
    assert sizes.parse_size("0x300000") == 3 * 1024 * 1024
    assert sizes.parse_size("3M") == 3 * 1024 * 1024
    assert sizes.parse_size("4096K") == 4 * 1024 * 1024
    assert sizes.parse_size(" 65536 ") == 65536


def test_app_slot_of_each_board():
    want = {"SPOTPEARC3": ("factory", 0x300000), "SPOTPEARS3LCD128BOX": ("ota_0", 0x400000),
            "SPOTPEARS3AMOLED143": ("ota_0", 0x300000)}
    for board, slot in want.items():
        with open(os.path.join(sizes.BOARDS_DIR, board, "partitions.csv")) as f:
            assert sizes.app_slot(sizes.parse_partitions(f.read())) == slot


def test_report(tmp_path):
    (tmp_path / "B").mkdir()
    (tmp_path / "B" / "partitions.csv").write_text("# Name, Type, SubType, Offset, Size\n"
                                                   "nvs, data, nvs, 0x9000, 0x6000,\n"
                                                   "factory, app, factory, 0x10000, 0x1000,\n")
    image = tmp_path / "micropython.bin"
    image.write_bytes(b"\0" * 0xC00)
    ok, line = sizes.report("B", str(image), 1024, boards_dir=str(tmp_path))
    assert ok and line.startswith("PASS B: image 3,072 bytes, factory slot 4,096 bytes, 1,024 bytes free")
    ok, line = sizes.report("B", str(image), 1025, boards_dir=str(tmp_path))
    assert not ok and line.startswith("FAIL")


def test_clean_checks_the_board_first():
    dev = FakeBoard()
    with pytest.raises(hwtest.BoardError, match="not a S3 LCD BOX"):
        session("box", dev).clean()
    assert dev.calls == ["wait_ready"]
    assert session("c3", FakeBoard()).clean() == 0
