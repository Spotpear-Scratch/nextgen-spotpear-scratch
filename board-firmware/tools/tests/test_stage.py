"""tools/stage.py: images, firmware.json, api.json copy, manifest fields, previous images aside."""
import hashlib
import json
import os
import sys

import pytest

import stage


def make_build(tmp_path, version, ota=False):
    b = tmp_path / "build"
    (b / "bootloader").mkdir(parents=True, exist_ok=True)
    (b / "partition_table").mkdir(exist_ok=True)
    (b / "bootloader" / "bootloader.bin").write_bytes(b"BOOT" * 4)
    (b / "partition_table" / "partition-table.bin").write_bytes(b"PART" * 8)
    (b / "micropython.bin").write_bytes(b"\x00" * 16 + b"Spotpear X (version %s) with ESP32" % version.encode() + b"\x00" * 16
                                        + b"v1.24.1-12.gabc on 2026-09-10\x00")
    files = {"0x0": "bootloader/bootloader.bin", "0x8000": "partition_table/partition-table.bin",
             "0x10000": "micropython.bin"}
    if ota:
        (b / "ota_data_initial.bin").write_bytes(b"\xff" * 8)
        files["0xd000"] = "ota_data_initial.bin"
    (b / "flasher_args.json").write_text(json.dumps({
        "flash_files": files,
        "flash_settings": {"flash_mode": "dio", "flash_size": "16MB", "flash_freq": "80m"},
        "extra_esptool_args": {"chip": "esp32c3"}}))
    return b


def make_api(tmp_path, version="1.0.0"):
    p = tmp_path / "gen-api.json"
    p.write_text(json.dumps({"apiVersion": version, "board": "spotpear-c3-minitv-144", "generatedFrom": "SPOTPEARC3",
                             "modules": {"spotpear": {"functions": {}, "classes": {}, "constants": []}}}))
    return p


def make_manifest(tmp_path):
    p = tmp_path / "board" / "manifest.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps({"manifestVersion": 1, "id": "spotpear-c3-minitv-144", "name": "C3",
                             "firmware": {"version": "51c793e3bd", "chip": "esp32c3", "flashSize": "16MB",
                                          "flashFreq": "40m",
                                          "images": [{"name": "bootloader", "addr": "0x0", "url": "firmware/bootloader.bin"}]},
                             "python": {"module": "spotpear"}}, indent=2))
    return p


def run_stage(tmp_path, build, version="abc1234567", manifest=None, api=None, previous=None, extra=()):
    argv = ["stage.py", "--board", "SPOTPEARC3", "--build-dir", str(build), "--dest", str(tmp_path / "board" / "firmware"),
            "--url-prefix", "firmware", "--version", version]
    if manifest:
        argv += ["--manifest", str(manifest)]
    if api:
        argv += ["--api", str(api), "--api-dest", str(tmp_path / "board" / "api.json")]
    if previous:
        argv += ["--previous-dir", str(previous)]
    argv += list(extra)
    old = sys.argv
    sys.argv = argv
    try:
        return stage.main()
    finally:
        sys.argv = old


def test_dump_pretty_matches_prettier():
    doc = {"tags": ["microPython"], "connection": {"pnpIds": ["USB\\VID_303A&PID_1001"], "probe": {"bannerPrefix": "Spot"}},
           "images": [{"name": "app", "addr": "0x10000"}], "empty": [], "none": {},
           "features": ["display-466x466", "touch", "buttons-1", "led", "audio-out", "audio-in", "battery", "wifi",
                        "ble", "timers-5"]}
    text = stage.dump_pretty(doc)
    assert '  "tags": ["microPython"],' in text
    assert '    "pnpIds": ["USB\\\\VID_303A&PID_1001"],' in text
    assert '  "images": [\n    {\n      "name": "app",\n      "addr": "0x10000"\n    }\n  ],' in text
    assert '  "empty": [],\n  "none": {},' in text
    assert '  "features": [\n    "display-466x466",' in text  # 127 chars inline: over prettier's width
    assert json.loads(text) == doc


def test_embedded_version(tmp_path):
    b = make_build(tmp_path, "abc1234567")
    assert stage.embedded_version(str(b / "micropython.bin")) == "abc1234567"
    assert stage.embedded_version(str(b / "bootloader" / "bootloader.bin")) is None
    assert stage.embedded_build_date(str(b / "micropython.bin")) == "2026-09-10"
    assert stage.embedded_build_date(str(b / "bootloader" / "bootloader.bin")) is None



def test_embedded_build_date_of_an_untagged_build(tmp_path):
    """MicroPython built from a commit after the last tag names the commit, not a vX.Y.Z, in its banner."""
    image = tmp_path / "micropython.bin"
    image.write_bytes(b"\x00" * 64 + b"MicroPython 483a622c44-dirty on 2026-12-18\x00")
    assert stage.embedded_build_date(str(image)) == "2026-12-18"

def test_stage_images_manifest_and_api(tmp_path, capsys):
    b = make_build(tmp_path, "abc1234567", ota=True)
    manifest = make_manifest(tmp_path)
    api = make_api(tmp_path, "1.0.0")
    assert run_stage(tmp_path, b, manifest=manifest, api=api, previous=tmp_path / "staged") == 0
    dest = tmp_path / "board" / "firmware"
    # one folder per version: firmware/<version>/ (docs/design-repo-migration.md decision 6)
    assert os.listdir(dest) == ["abc1234567"]
    assert sorted(os.listdir(dest / "abc1234567")) == ["bootloader.bin", "firmware.json", "micropython.bin",
                                                       "ota_data_initial.bin", "partition-table.bin"]
    fw = json.loads((dest / "abc1234567" / "firmware.json").read_text())
    assert fw["version"] == "abc1234567" and fw["apiVersion"] == "1.0.0" and fw["chip"] == "esp32c3"
    assert [i["addr"] for i in fw["images"]] == [0, 0x8000, 0xd000, 0x10000]
    assert fw["images"][0]["size"] == 16
    assert fw["images"][0]["sha256"] == hashlib.sha256(b"BOOT" * 4).hexdigest()
    assert fw["images"][0]["url"] == "firmware/abc1234567/bootloader.bin"
    m = json.loads(manifest.read_text())
    assert m["firmware"]["version"] == "abc1234567"
    assert m["firmware"]["apiVersion"] == "1.0.0"
    assert m["firmware"]["flashMode"] == "dio" and m["firmware"]["flashFreq"] == "80m" and m["firmware"]["flashSize"] == "16MB"
    sha = lambda data: hashlib.sha256(data).hexdigest()  # noqa: E731
    built = (b / "micropython.bin").read_bytes()
    assert m["firmware"]["images"] == [
        {"name": "bootloader", "addr": "0x0", "url": "firmware/abc1234567/bootloader.bin", "size": 16,
         "sha256": sha(b"BOOT" * 4)},
        {"name": "partitionTable", "addr": "0x8000", "url": "firmware/abc1234567/partition-table.bin", "size": 32,
         "sha256": sha(b"PART" * 8)},
        {"name": "otaData", "addr": "0xd000", "url": "firmware/abc1234567/ota_data_initial.bin", "size": 8,
         "sha256": sha(b"\xff" * 8)},
        {"name": "app", "addr": "0x10000", "url": "firmware/abc1234567/micropython.bin", "size": len(built),
         "sha256": sha(built)}]
    # the GitHub release the images are published under (decision 4): board, API, version
    assert m["firmware"]["release"] == "fw-spotpear-c3-minitv-144-1.0.0-abc1234567"
    assert m["python"] == {"module": "spotpear"} and m["name"] == "C3"  # untouched keys
    assert json.loads((tmp_path / "board" / "api.json").read_text())["apiVersion"] == "1.0.0"
    assert not (tmp_path / "staged").exists()  # nothing to move aside on a first stage
    out = capsys.readouterr().out
    assert "firmware.apiVersion = 1.0.0" in out


def test_previous_images_moved_outside_the_package(tmp_path):
    b = make_build(tmp_path, "new0000001")
    manifest = make_manifest(tmp_path)
    dest = tmp_path / "board" / "firmware"
    dest.mkdir(parents=True)
    # the flat layout of before (firmware/*.bin) and an older version folder
    (dest / "micropython.bin").write_bytes(b"old (version old0000001) image")
    (dest / "bootloader.bin").write_bytes(b"old boot")
    (dest / "old0000002").mkdir()
    (dest / "old0000002" / "micropython.bin").write_bytes(b"(version old0000002)")
    (tmp_path / "board" / "api.json").write_text('{"apiVersion": "0.9.0"}')
    previous = tmp_path / "staged"
    assert run_stage(tmp_path, b, manifest=manifest, api=make_api(tmp_path), previous=previous) == 0
    keep = previous / "previous-old0000001"
    assert sorted(os.listdir(keep)) == ["api.json", "bootloader.bin", "manifest.json", "micropython.bin"]
    assert (keep / "micropython.bin").read_bytes().startswith(b"old")
    assert json.loads((keep / "manifest.json").read_text())["firmware"]["version"] == "51c793e3bd"
    assert (previous / "previous-old0000002" / "micropython.bin").exists()
    assert os.listdir(dest) == ["new0000001"]
    assert not any(n.startswith("previous") for n in os.listdir(tmp_path / "board"))
    assert stage.embedded_version(str(dest / "new0000001" / "micropython.bin")) == "new0000001"
    # staging the same version again moves nothing
    assert run_stage(tmp_path, b, manifest=manifest, api=make_api(tmp_path), previous=previous) == 0
    assert sorted(os.listdir(previous)) == ["previous-old0000001", "previous-old0000002"]


def test_default_previous_dir_is_board_firmware_staged(tmp_path, monkeypatch):
    b = make_build(tmp_path, "new0000001")
    dest = tmp_path / "board" / "firmware"
    dest.mkdir(parents=True)
    (dest / "micropython.bin").write_bytes(b"(version old0000001)")
    fake_here = tmp_path / "bf" / "tools"
    fake_here.mkdir(parents=True)
    monkeypatch.setattr(stage, "HERE", str(fake_here))
    assert run_stage(tmp_path, b) == 0
    assert (tmp_path / "bf" / ".staged" / "SPOTPEARC3" / "previous-old0000001" / "micropython.bin").exists()


def test_errors(tmp_path, capsys):
    b = make_build(tmp_path, "abc1234567")
    (b / "micropython.bin").write_bytes(b"no version string here")
    assert run_stage(tmp_path, b) == 1
    b = make_build(tmp_path, "abc1234567")
    assert run_stage(tmp_path, b, extra=["--api", str(make_api(tmp_path))]) == 2
    # HEAD moved since the build: staged with the embedded version, warning printed
    assert run_stage(tmp_path, b, version="fff0000000") == 0
    err = capsys.readouterr().err
    assert "built as version abc1234567, HEAD is now fff0000000" in err
    fw = json.loads((tmp_path / "board" / "firmware" / "abc1234567" / "firmware.json").read_text())
    assert fw["version"] == "abc1234567" and "apiVersion" not in fw


def test_api_newer_than_image_warns(tmp_path, capsys):
    b = make_build(tmp_path, "abc1234567")
    api = make_api(tmp_path)
    os.utime(str(b / "micropython.bin"), (1_000_000, 1_000_000))
    assert run_stage(tmp_path, b, api=api) == 0
    assert "newer than" in capsys.readouterr().err


def test_manifests_sharing_the_images_follow(tmp_path):
    """A board that reuses another's images (example-blink -> the C3) gets the new paths, sizes and sums."""
    b = make_build(tmp_path, "abc1234567")
    manifest = make_manifest(tmp_path)
    shared = tmp_path / "blink" / "manifest.json"
    shared.parent.mkdir()
    shared.write_text(json.dumps({"id": "example-blink", "firmware": {"version": "old", "images": [
        {"name": "app", "addr": "0x10000", "url": "../board/firmware/micropython.bin"}]}}))
    assert run_stage(tmp_path, b, manifest=manifest, api=make_api(tmp_path),
                     extra=["--shared-by", str(shared)]) == 0
    fw = json.loads(shared.read_text())["firmware"]
    main = json.loads(manifest.read_text())["firmware"]
    assert fw["version"] == "abc1234567" and fw["release"] == main["release"]
    assert [i["url"] for i in fw["images"]] == ["../board/" + i["url"] for i in main["images"]]
    assert [i["sha256"] for i in fw["images"]] == [i["sha256"] for i in main["images"]]



def make_bundle(path, mtime=0, gzip_mtime=0):
    """A header bundle the way make-esp.ts writes one: tar entries of mtime 0, gzip header without time or name."""
    import gzip
    import io
    import tarfile
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w", format=tarfile.USTAR_FORMAT) as tar:
        data = b"#define X 1\n"
        info = tarfile.TarInfo("fw/py/x.h")
        info.size, info.mtime = len(data), mtime
        tar.addfile(info, io.BytesIO(data))
    with open(path, "wb") as f:
        with gzip.GzipFile(filename="", fileobj=f, mode="wb", mtime=gzip_mtime) as gz:
            gz.write(raw.getvalue())
    return path


def test_header_bundle_staged_next_to_the_images(tmp_path, capsys):
    b = make_build(tmp_path, "abc1234567")
    bundle = make_bundle(tmp_path / "spotpear-esp32c3-abi1.headers.tar.gz")
    manifest = make_manifest(tmp_path)
    assert run_stage(tmp_path, b, manifest=manifest, previous=tmp_path / "staged",
                     extra=["--headers", str(bundle)]) == 0
    folder = tmp_path / "board" / "firmware" / "abc1234567"
    assert (folder / "spotpear-esp32c3-abi1.headers.tar.gz").read_bytes() == bundle.read_bytes()
    fw = json.loads((folder / "firmware.json").read_text())
    assert fw["headers"] == {"file": "spotpear-esp32c3-abi1.headers.tar.gz", "size": bundle.stat().st_size,
                             "sha256": hashlib.sha256(bundle.read_bytes()).hexdigest()}
    # the manifest's images stay the flashable ones
    assert [i["name"] for i in json.loads(manifest.read_text())["firmware"]["images"]] == [
        "bootloader", "partitionTable", "app"]
    assert "spotpear-esp32c3-abi1.headers.tar.gz" in capsys.readouterr().out


def test_without_headers_firmware_json_names_none(tmp_path):
    b = make_build(tmp_path, "abc1234567")
    assert run_stage(tmp_path, b, previous=tmp_path / "staged") == 0
    fw = json.loads((tmp_path / "board" / "firmware" / "abc1234567" / "firmware.json").read_text())
    assert "headers" not in fw


@pytest.mark.parametrize("mtime, gzip_mtime, said", [(1797487200, 0, "fw/py/x.h: 1797487200"),
                                                      (0, 1797487200, "gzip header: 1797487200")])
def test_a_header_bundle_with_file_times_is_refused(tmp_path, capsys, mtime, gzip_mtime, said):
    b = make_build(tmp_path, "abc1234567")
    bundle = make_bundle(tmp_path / "spotpear-esp32c3-abi1.headers.tar.gz", mtime, gzip_mtime)
    assert run_stage(tmp_path, b, previous=tmp_path / "staged", extra=["--headers", str(bundle)]) == 1
    err = capsys.readouterr().err
    assert "carries file times" in err and said in err
    assert not (tmp_path / "board" / "firmware").exists()  # refused before anything is copied


def test_a_missing_or_broken_header_bundle_is_refused(tmp_path, capsys):
    b = make_build(tmp_path, "abc1234567")
    assert run_stage(tmp_path, b, extra=["--headers", str(tmp_path / "none.tar.gz")]) == 1
    assert "run make headers-SPOTPEARC3 first" in capsys.readouterr().err
    (tmp_path / "bad.tar.gz").write_bytes(b"not gzip")
    assert run_stage(tmp_path, b, extra=["--headers", str(tmp_path / "bad.tar.gz")]) == 1
    assert "not a .tar.gz" in capsys.readouterr().err
