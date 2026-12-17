"""tools/site_firmware.py: the site carries each board's current image and the 5 before it, from the releases."""
import hashlib
import json

import site_firmware


def boards_dir(tmp_path, current="ccc0000003"):
    data = b"APP!" * 8
    board = tmp_path / "boards" / "spotpear-c3-minitv-144"
    board.mkdir(parents=True)
    (board / "manifest.json").write_text(json.dumps({"id": "spotpear-c3-minitv-144", "firmware": {
        "version": current, "release": f"fw-spotpear-c3-minitv-144-1.9.0-{current}",
        "images": [{"name": "app", "addr": "0x10000", "url": f"firmware/{current}/micropython.bin",
                    "sha256": hashlib.sha256(data).hexdigest()}]}}))
    (tmp_path / "boards" / "common").mkdir()
    (tmp_path / "boards" / "common" / "blocks.json").write_text("{}")  # a shared block set: no manifest
    return tmp_path / "boards", data


class FakeGh:
    """Answers `gh release list` from `tags` (newest first) and `gh release download` by writing the image."""

    def __init__(self, tags, data):
        self.tags, self.data, self.calls = tags, data, []

    def __call__(self, argv, **kwargs):
        self.calls.append(argv)

        class R:
            returncode = 0
            stdout = ""
        if argv[:3] == ["gh", "release", "list"]:
            R.stdout = json.dumps([{"tagName": t, "createdAt": f"2026-12-{20 - i:02d}T00:00:00Z"}
                                   for i, t in enumerate(self.tags)])
        elif argv[:3] == ["gh", "release", "download"]:
            out = argv[argv.index("--dir") + 1]
            import os
            os.makedirs(out, exist_ok=True)
            with open(os.path.join(out, "micropython.bin"), "wb") as f:
                f.write(self.data)
        return R()


def test_current_and_five_previous_per_board(tmp_path, monkeypatch):
    boards, data = boards_dir(tmp_path)
    tags = [f"fw-spotpear-c3-minitv-144-1.9.0-ccc000000{n}" for n in range(9, 0, -1)]  # 9 releases, newest first
    tags.insert(0, "fw-spotpear-s3-lcd-128-box-1.9.0-zzz")  # another board's release is ignored
    gh = FakeGh(tags, data)
    monkeypatch.setattr(site_firmware.subprocess, "run", gh)
    site = tmp_path / "site"
    assert site_firmware.main(["--boards-dir", str(boards), "--site-dir", str(site), "--repo", "O/r"]) == 0
    downloaded = [c[3] for c in gh.calls if c[:3] == ["gh", "release", "download"]]
    # the current release (ccc0000003) and the 5 newest others of this board
    assert downloaded[0] == "fw-spotpear-c3-minitv-144-1.9.0-ccc0000003"
    assert sorted(downloaded[1:]) == sorted(f"fw-spotpear-c3-minitv-144-1.9.0-ccc000000{n}" for n in (9, 8, 7, 6, 5))
    assert (site / "spotpear-c3-minitv-144" / "firmware" / "ccc0000003" / "micropython.bin").read_bytes() == data


def test_a_manifest_naming_a_missing_release_fails(tmp_path, monkeypatch, capsys):
    boards, data = boards_dir(tmp_path)
    monkeypatch.setattr(site_firmware.subprocess, "run", FakeGh(["fw-spotpear-c3-minitv-144-1.9.0-old"], data))
    assert site_firmware.main(["--boards-dir", str(boards), "--site-dir", str(tmp_path / "s"), "--repo", "O/r"]) == 1
    assert "names release fw-spotpear-c3-minitv-144-1.9.0-ccc0000003, which does not exist" in capsys.readouterr().err


def test_a_current_image_that_does_not_match_fails(tmp_path, monkeypatch, capsys):
    boards, _ = boards_dir(tmp_path)
    monkeypatch.setattr(site_firmware.subprocess, "run",
                        FakeGh(["fw-spotpear-c3-minitv-144-1.9.0-ccc0000003"], b"something else"))
    assert site_firmware.main(["--boards-dir", str(boards), "--site-dir", str(tmp_path / "s"), "--repo", "O/r"]) == 1
    assert "does not match the manifest" in capsys.readouterr().err


def test_a_board_sharing_another_boards_image_is_checked_not_downloaded(tmp_path, monkeypatch, capsys):
    # example-blink flashes the C3's image: its manifest names the C3's release and `../spotpear-c3-minitv-144/...`
    # urls. It sorts before the C3, so its files are only there once every board has been downloaded.
    boards, data = boards_dir(tmp_path)
    blink = boards / "example-blink"
    blink.mkdir()
    c3 = json.loads((boards / "spotpear-c3-minitv-144" / "manifest.json").read_text())
    shared = dict(c3["firmware"], images=[dict(i, url=f"../spotpear-c3-minitv-144/{i['url']}")
                                         for i in c3["firmware"]["images"]])
    (blink / "manifest.json").write_text(json.dumps({"id": "example-blink", "firmware": shared}))
    gh = FakeGh(["fw-spotpear-c3-minitv-144-1.9.0-ccc0000003"], data)
    monkeypatch.setattr(site_firmware.subprocess, "run", gh)
    site = tmp_path / "site"
    assert site_firmware.main(["--boards-dir", str(boards), "--site-dir", str(site), "--repo", "O/r"]) == 0, \
        capsys.readouterr().err
    downloads = [c for c in gh.calls if c[:3] == ["gh", "release", "download"]]
    assert len(downloads) == 1 and "spotpear-c3-minitv-144" in downloads[0][downloads[0].index("--dir") + 1]
    assert not (site / "example-blink").exists()

    # the shared image is still checked against example-blink's own manifest
    shared["images"][0]["sha256"] = "0" * 64
    (blink / "manifest.json").write_text(json.dumps({"id": "example-blink", "firmware": shared}))
    assert site_firmware.main(["--boards-dir", str(boards), "--site-dir", str(tmp_path / "s2"), "--repo", "O/r"]) == 1
    assert "example-blink: ../spotpear-c3-minitv-144/firmware/ccc0000003/micropython.bin does not match" \
        in capsys.readouterr().err


def test_a_micro_bit_release_brings_its_hex_files_and_the_universal_one_is_checked(tmp_path, monkeypatch, capsys):
    # the micro:bit's images are .hex files, and its manifest names a universal hex next to them
    hexes = {"v1.hex": b":one", "v2.hex": b":two", "universal.hex": b":both"}
    board = tmp_path / "boards" / "bbc-microbit"
    board.mkdir(parents=True)
    entry = lambda name: {"url": f"firmware/1.1.1_2.1.2/{name}", "sha256": hashlib.sha256(hexes[name]).hexdigest()}
    (board / "manifest.json").write_text(json.dumps({"id": "bbc-microbit", "firmware": {
        "version": "1.1.1_2.1.2", "flasher": "daplink", "release": "fw-bbc-microbit-1.1.1_2.1.2",
        "images": [dict(entry("v1.hex"), name="v1"), dict(entry("v2.hex"), name="v2")],
        "universal": entry("universal.hex")}}))

    class Gh(FakeGh):
        """Downloads the release's hex files, when the patterns ask for them."""

        def __init__(self, tags, files):
            super().__init__(tags, b"")
            self.files = files

        def __call__(self, argv, **kwargs):
            result = super().__call__(argv, **kwargs)
            if argv[:3] == ["gh", "release", "download"] and "*.hex" in argv:
                import os
                for name, data in self.files.items():
                    with open(os.path.join(argv[argv.index("--dir") + 1], name), "wb") as f:
                        f.write(data)
            return result

    monkeypatch.setattr(site_firmware.subprocess, "run", Gh(["fw-bbc-microbit-1.1.1_2.1.2"], dict(hexes)))
    site = tmp_path / "site"
    argv = ["--boards-dir", str(tmp_path / "boards"), "--site-dir", str(site), "--repo", "O/r"]
    assert site_firmware.main(argv) == 0, capsys.readouterr().err
    assert (site / "bbc-microbit" / "firmware" / "1.1.1_2.1.2" / "v2.hex").read_bytes() == b":two"

    monkeypatch.setattr(site_firmware.subprocess, "run",
                        Gh(["fw-bbc-microbit-1.1.1_2.1.2"], dict(hexes, **{"universal.hex": b":other"})))
    assert site_firmware.main(argv) == 1
    assert "universal.hex does not match the manifest" in capsys.readouterr().err


def test_the_micro_bits_spotpear_firmware_and_its_header_bundle_come_from_their_release(tmp_path, monkeypatch, capsys):
    # firmware.alternatives: the SpotPear micro:bit firmware (V2) next to the official one, in a release of its own
    files = {"v2.hex": b":two", "spotpear.hex": b":abi",
             "spotpear-microbit-abi1.headers.tar.gz": b"bundle"}
    board = tmp_path / "boards" / "bbc-microbit"
    board.mkdir(parents=True)
    entry = lambda version, name: {"url": f"firmware/{version}/{name}",
                                   "sha256": hashlib.sha256(files[name]).hexdigest()}
    (board / "manifest.json").write_text(json.dumps({"id": "bbc-microbit", "firmware": {
        "version": "2.1.2", "flasher": "daplink", "release": "fw-bbc-microbit-2.1.2",
        "images": [dict(entry("2.1.2", "v2.hex"), name="v2")],
        "alternatives": [{"id": "spotpear", "name": "SpotPear micro:bit firmware", "version": "abi1",
                          "release": "fw-bbc-microbit-abi1", "abi": 1, "requires": ["v2"],
                          "images": [dict(entry("abi1", "spotpear.hex"), name="v2")]}]}}))

    class Gh(FakeGh):
        """Writes each release's files into the folder asked for; records the patterns."""

        def __call__(self, argv, **kwargs):
            result = FakeGh.__call__(self, argv, **kwargs)
            if argv[:3] == ["gh", "release", "download"]:
                import os
                out = argv[argv.index("--dir") + 1]
                names = ["spotpear.hex", "spotpear-microbit-abi1.headers.tar.gz"] if argv[3].endswith("abi1") \
                    else ["v2.hex"]
                for name in names:
                    with open(os.path.join(out, name), "wb") as f:
                        f.write(files[name])
            return result

    gh = Gh(["fw-bbc-microbit-abi1", "fw-bbc-microbit-2.1.2"], b"")
    monkeypatch.setattr(site_firmware.subprocess, "run", gh)
    site = tmp_path / "site"
    argv = ["--boards-dir", str(tmp_path / "boards"), "--site-dir", str(site), "--repo", "O/r", "--keep", "1"]
    assert site_firmware.main(argv) == 0, capsys.readouterr().err
    folder = site / "bbc-microbit" / "firmware" / "abi1"
    assert (folder / "spotpear.hex").read_bytes() == b":abi"
    assert (folder / "spotpear-microbit-abi1.headers.tar.gz").read_bytes() == b"bundle"
    downloads = [c for c in gh.calls if c[:3] == ["gh", "release", "download"]]
    assert all("*.headers.tar.gz" in c for c in downloads)

    # the alternative's image is checked like the others
    files["spotpear.hex"] = b":other"
    assert site_firmware.main(argv) == 1
    assert "spotpear.hex does not match the manifest" in capsys.readouterr().err


def test_an_alternative_naming_a_missing_release_fails(tmp_path, monkeypatch, capsys):
    boards, data = boards_dir(tmp_path)
    path = boards / "spotpear-c3-minitv-144" / "manifest.json"
    manifest = json.loads(path.read_text())
    manifest["firmware"]["alternatives"] = [{"id": "x", "release": "fw-spotpear-c3-minitv-144-nope", "images": []}]
    path.write_text(json.dumps(manifest))
    monkeypatch.setattr(site_firmware.subprocess, "run", FakeGh(["fw-spotpear-c3-minitv-144-1.9.0-ccc0000003"], data))
    argv = ["--boards-dir", str(boards), "--site-dir", str(tmp_path / "site"), "--repo", "O/r"]
    assert site_firmware.main(argv) == 1
    assert "fw-spotpear-c3-minitv-144-nope, which does not exist" in capsys.readouterr().err
